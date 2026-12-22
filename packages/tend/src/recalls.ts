import { randomBytes, randomUUID } from "node:crypto";
import type postgres from "postgres";
import type { z } from "zod";
import { RecallBoard, type RecallCommand } from "../../contracts/src/index.ts";
import { InstallAnswer, type InstallReport } from "../../contracts/src/receipt.ts";

type Scope = { tenant: string; project: string };
export type RecallRequest = Omit<Extract<z.infer<typeof RecallCommand>, { op: "recall" }>, "op">;

export async function recallSchema(db: postgres.Sql) {
  await db.begin(async (sql) => {
    await sql`select pg_advisory_xact_lock(67504130)`;
    // Applying it again raises an "already exists, skipping" notice per statement, which the client would print.
    await sql`set local client_min_messages = warning`;
    await sql`create table if not exists recall_installations(key text primary key,tenant uuid not null,project uuid not null,commit text,installed_at timestamptz,reported_at timestamptz,foreign key(tenant,project) references projects(tenant_id,id) on delete cascade)`;
    await sql`create index if not exists recall_installations_commit on recall_installations(tenant,project,commit)`;
    await sql`create table if not exists recalls(id uuid primary key,tenant uuid not null,project uuid not null,commit text not null,fixed_by text not null,reason text not null,condition text not null,actor text not null,at timestamptz not null default now(),unique(tenant,project,commit),foreign key(tenant,project) references projects(tenant_id,id) on delete cascade)`;
    await sql`create table if not exists recall_calls(recall uuid not null references recalls on delete cascade,installation text not null references recall_installations on delete cascade,asked_at timestamptz,state text not null default 'called' check(state in ('called','repaired','refused')),reason text,answered_at timestamptz,primary key(recall,installation))`;
  });
}

/** Adds one installed copy and answers the key of its report address. Until it reports, its commit is unknown. */
export async function addInstallation(sql: postgres.Sql, scope: Scope) {
  const key = randomBytes(24).toString("base64url");
  await sql`insert into recall_installations(key,tenant,project) values(${key},${scope.tenant},${scope.project})`;
  return key;
}

/**
 * Calls every copy whose receipt names the commit. Each hears of it when it next reports. Undefined when the commit is
 * already recalled, or when the repair is itself a recalled commit.
 */
export async function startRecall(sql: postgres.TransactionSql, scope: Scope, actor: string, asked: RecallRequest) {
  // A report holds this row for share, so a copy is either in the recall's list or sees the recall in its answer.
  await sql`select 1 from projects where tenant_id=${scope.tenant} and id=${scope.project} for no key update`;
  const [barred] = await sql`select 1 from recalls where tenant=${scope.tenant} and project=${scope.project} and commit in (${asked.commit},${asked.fixedBy})`;
  if (barred || asked.commit === asked.fixedBy) return undefined;
  const id = randomUUID();
  await sql`insert into recalls(id,tenant,project,commit,fixed_by,reason,condition,actor) values(${id},${scope.tenant},${scope.project},${asked.commit},${asked.fixedBy},${asked.reason},${asked.condition},${actor})`;
  await sql`insert into recall_calls(recall,installation) select ${id}::uuid,key from recall_installations where tenant=${scope.tenant} and project=${scope.project} and commit=${asked.commit}`;
  return id;
}

/**
 * Records one copy's receipt and answers with the recall of the commit it runs, if there is one. "unknown" means no
 * copy has this key; "not-called" means it refused a recall that does not concern it.
 */
export async function checkIn(db: postgres.Sql, key: string, report: InstallReport): Promise<InstallAnswer | "unknown" | "not-called"> {
  return db.begin(async (sql): Promise<InstallAnswer | "unknown" | "not-called"> => {
    const [copy] = await sql`select tenant,project from recall_installations where key=${key}`;
    if (!copy) return "unknown";
    await sql`select 1 from projects where tenant_id=${copy.tenant} and id=${copy.project} for share`;
    const [recall] = await sql`select id,commit,fixed_by,reason,condition,at from recalls where tenant=${copy.tenant} and project=${copy.project} and commit=${report.receipt.commit}`;
    if (report.refuse && report.refuse.recall !== recall?.id) return "not-called";
    await sql`update recall_installations set commit=${report.receipt.commit},installed_at=${report.receipt.installedAt},reported_at=now() where key=${key}`;
    await sql`update recall_calls c set state='repaired',reason=null,answered_at=now() from recalls r where r.id=c.recall and c.installation=${key} and r.fixed_by=${report.receipt.commit} and c.state<>'repaired'`;
    if (!recall) return { recall: null };
    // A repaired copy that went back to the recalled commit is open again; a refusal stands until the copy is repaired.
    await sql`insert into recall_calls(recall,installation,asked_at) values(${recall.id},${key},now()) on conflict(recall,installation) do update set
      asked_at=coalesce(recall_calls.asked_at,now()),
      answered_at=case when recall_calls.state='repaired' then null else recall_calls.answered_at end,
      state=case when recall_calls.state='repaired' then 'called' else recall_calls.state end`;
    if (report.refuse)
      await sql`update recall_calls set state='refused',reason=${report.refuse.reason},answered_at=now() where recall=${recall.id} and installation=${key}`;
    return InstallAnswer.parse({
      recall: { version: 1, id: recall.id, commit: recall.commit, fixedBy: recall.fixed_by, reason: recall.reason, condition: recall.condition, at: recall.at.toISOString() },
    });
  });
}

export async function recallBoard(sql: postgres.Sql | postgres.TransactionSql, scope: Scope) {
  const [copies] = await sql`select count(*)::int as issued,count(commit)::int as reporting from recall_installations where tenant=${scope.tenant} and project=${scope.project}`;
  const rows = await sql`select r.id,r.commit,r.fixed_by,r.reason,r.condition,r.at,
      count(c.installation)::int as called,count(c.asked_at)::int as asked,
      (count(*) filter(where c.state='repaired'))::int as repaired,
      (count(*) filter(where c.state='refused'))::int as refused,
      (count(*) filter(where c.state='called'))::int as silent,
      coalesce(json_agg(c.reason order by c.answered_at) filter(where c.state='refused'),'[]'::json) as refusals
    from recalls r left join recall_calls c on c.recall=r.id where r.tenant=${scope.tenant} and r.project=${scope.project} group by r.id order by r.at desc`;
  return RecallBoard.parse({
    installations: { ...copies, unknown: copies!.issued - copies!.reporting },
    recalls: rows.map(({ fixed_by, at, ...r }) => ({ ...r, fixedBy: fixed_by, at: at.toISOString() })),
  });
}
