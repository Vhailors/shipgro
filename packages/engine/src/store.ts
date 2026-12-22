import type postgres from "postgres";
import type { EngineRun, RemovalCheck } from "../../contracts/src/index.ts";
import { failureReport } from "./report.ts";
import { cursorSchema, attemptSchema, parseWorkflow, type Attempt, type Cursor, type Workflow } from "./workflow.ts";

// Applied before the first engine read, and safe to apply again. immutable_record comes from 001_core.sql.
const schema = [
  `create table if not exists engine_runs(tenant_id uuid not null,project_id uuid not null,id uuid not null,change_id uuid not null,actor text not null,graph jsonb not null,cursor jsonb not null,sequence int not null,primary key(tenant_id,project_id,id),foreign key(tenant_id,project_id,change_id) references changes)`,
  // One unfinished run per change, so two runs never build the same change side by side.
  `create unique index if not exists engine_runs_active on engine_runs(tenant_id,project_id,change_id) where cursor->>'status' in ('queued','running','waiting')`,
  `create table if not exists engine_events(tenant_id uuid not null,project_id uuid not null,run_id uuid not null,sequence int not null,type text not null,data jsonb not null,occurred_at timestamptz not null default clock_timestamp(),primary key(tenant_id,project_id,run_id,sequence),foreign key(tenant_id,project_id,run_id) references engine_runs)`,
  `create or replace trigger engine_events_append_only before update or delete or truncate on engine_events for each statement execute function immutable_record()`,
  // Every test of the removal of a change on loan, one per run.
  `create table if not exists change_removals(tenant_id uuid not null,project_id uuid not null,run_id uuid not null,change_id uuid not null,feature text not null,head text,state text not null check(state in ('passed','failed','gone')),artifact uuid,sha256 text,added int not null,removed int not null,repairs int not null,reason text,at timestamptz not null default clock_timestamp(),primary key(tenant_id,project_id,run_id),foreign key(tenant_id,project_id,run_id) references engine_runs)`,
  `create or replace trigger change_removals_append_only before update or delete or truncate on change_removals for each statement execute function immutable_record()`,
];
export type Run = { id: string; change: string; actor: string; graph: Workflow; cursor: Cursor; sequence: number };
export type RunEvent = { sequence: number; type: string; data: Record<string, unknown>; at: string };
/** A run already started for this change and not finished. */
export class ActiveRun extends Error {}
/** Someone else moved the run since it was read. */
export class StaleRun extends Error {}

/** One project's engine runs, each a cursor row and an append-only timeline of events in Postgres. */
export class RunStore {
  private ready?: Promise<unknown>;
  private db: postgres.Sql;
  readonly tenant: string;
  readonly project: string;
  constructor(db: postgres.Sql, tenant: string, project: string) {
    this.db = db;
    this.tenant = tenant;
    this.project = project;
  }
  private schema() {
    return (this.ready ??= this.db
      .begin(async (sql) => {
        // Two processes creating the tables at once would race on the catalog; the lock orders them.
        await sql`select pg_advisory_xact_lock(hashtext('engine_schema'))`;
        for (const statement of schema) await sql.unsafe(statement);
      })
      .catch((e) => {
        this.ready = undefined;
        throw e;
      }));
  }
  async create(id: string, change: string, actor: string, graph: Workflow, cursor: Cursor, data: Record<string, unknown>) {
    await this.schema();
    const { tenant, project } = this;
    try {
      await this.db.begin(async (sql) => {
        await sql`insert into engine_runs values(${tenant},${project},${id},${change},${actor},${sql.json(graph as never)},${sql.json(cursor as never)},1)`;
        await sql`insert into engine_events(tenant_id,project_id,run_id,sequence,type,data) values(${tenant},${project},${id},1,'run.queued',${sql.json(data as never)})`;
      });
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new ActiveRun();
      throw e;
    }
  }
  async run(id: string): Promise<Run> {
    await this.schema();
    const [row] = await this.db`select id,change_id,actor,graph,cursor,sequence from engine_runs where tenant_id=${this.tenant} and project_id=${this.project} and id=${id}`;
    if (!row) throw Error("Unknown run");
    return { id: row.id, change: row.change_id, actor: row.actor, graph: parseWorkflow(row.graph), cursor: cursorSchema.parse(row.cursor), sequence: row.sequence };
  }
  /** Moves the cursor and appends its event in one write, refused when another write moved the run first. */
  async transition(id: string, sequence: number, cursor: Cursor, type: string, data: Record<string, unknown>, attempt?: Attempt) {
    const { tenant, project } = this;
    await this.db.begin(async (sql) => {
      const moved = await sql`update engine_runs set cursor=${sql.json(cursorSchema.parse(cursor) as never)},sequence=${sequence + 1}
        where tenant_id=${tenant} and project_id=${project} and id=${id} and sequence=${sequence} returning id`;
      if (!moved.length) throw new StaleRun();
      const body = attempt ? { ...data, attempt: attemptSchema.parse(attempt) } : data;
      await sql`insert into engine_events(tenant_id,project_id,run_id,sequence,type,data) values(${tenant},${project},${id},${sequence + 1},${type},${sql.json(body as never)})`;
    });
  }
  async events(id: string): Promise<RunEvent[]> {
    await this.schema();
    const rows = await this.db`select sequence,type,data,occurred_at from engine_events where tenant_id=${this.tenant} and project_id=${this.project} and run_id=${id} order by sequence`;
    return rows.map((r) => ({ sequence: r.sequence, type: r.type, data: r.data, at: new Date(r.occurred_at).toISOString() }));
  }
  /** The newest runs, each with its failure report where someone still has to act on it. */
  async list(): Promise<EngineRun[]> {
    await this.schema();
    const rows = await this.db`select id,change_id,cursor from engine_runs where tenant_id=${this.tenant} and project_id=${this.project} order by (select min(occurred_at) from engine_events e where e.tenant_id=engine_runs.tenant_id and e.project_id=engine_runs.project_id and e.run_id=engine_runs.id) desc limit 100`;
    const runs = rows.map((r) => ({ id: r.id as string, change: r.change_id as string, status: cursorSchema.parse(r.cursor).status }));
    const open = runs.filter((r, i) => r.status === "waiting" || (r.status === "failed" && runs.findIndex((o) => o.change === r.change) === i));
    if (!open.length) return runs;
    const events = await this.db`select run_id,type,data from engine_events where tenant_id=${this.tenant} and project_id=${this.project} and run_id in ${this.db(open.map((r) => r.id))} and type like 'report.%' order by sequence`;
    return runs.map((r) => ({ ...r, report: failureReport(events.filter((e) => e.run_id === r.id).map((e) => ({ type: e.type, data: e.data }))) }));
  }
  /** Records a run's one removal test; a repeat for the same run keeps the first. */
  async recordRemoval(change: string, r: Omit<RemovalCheck, "at">) {
    await this.schema();
    await this.db`insert into change_removals(tenant_id,project_id,run_id,change_id,feature,head,state,artifact,sha256,added,removed,repairs,reason)
      values(${this.tenant},${this.project},${r.run},${change},${r.feature},${r.head},${r.state},${r.artifact},${r.sha256},${r.added},${r.removed},${r.repairs},${r.reason}) on conflict do nothing`;
  }
  /** Removal tests by change, oldest first. */
  async removals(): Promise<Map<string, RemovalCheck[]>> {
    await this.schema();
    const rows = await this.db`select * from change_removals where tenant_id=${this.tenant} and project_id=${this.project} order by at`;
    const byChange = new Map<string, RemovalCheck[]>();
    for (const r of rows) {
      const { run_id: run, feature, head, state, artifact, sha256, added, removed, repairs, reason } = r;
      byChange.set(r.change_id, [...(byChange.get(r.change_id) ?? []), { run, feature, head, state, artifact, sha256, added, removed, repairs, reason, at: new Date(r.at).toISOString() }]);
    }
    return byChange;
  }
  async removalRunning() {
    await this.schema();
    const rows = await this.db`select 1 from engine_runs where tenant_id=${this.tenant} and project_id=${this.project} and graph->>'purpose'='removal' and cursor->>'status' in ('queued','running') limit 1`;
    return rows.length > 0;
  }
  async unfinished() {
    await this.schema();
    const rows = await this.db`select id from engine_runs where tenant_id=${this.tenant} and project_id=${this.project} and cursor->>'status' in ('queued','running')`;
    return rows.map((r) => r.id as string);
  }
}
/**
 * The failure report of the approved run that built a change, as its gate showed it. diff is the SHA-256 of the diff that
 * shipped, where it is known, so another run of the same change never answers for it. Undefined when there is none.
 */
export async function approvedReport(sql: postgres.TransactionSql, { tenant, project }: { tenant: string; project: string }, change: string, diff?: string) {
  const [engine] = await sql`select to_regclass('engine_runs') is not null as ready`;
  if (!engine!.ready) return undefined;
  // A rejected run ends failed and a removal run is marked by its purpose, so what is left passed its gate.
  const [run] = await sql`select id from engine_runs r where tenant_id=${tenant} and project_id=${project} and change_id=${change}
    and graph->>'purpose' is null and cursor->>'status'='succeeded' and ${diff ? sql`cursor#>>'{diff,sha256}'=${diff}` : sql`true`}
    order by (select min(occurred_at) from engine_events e where e.tenant_id=r.tenant_id and e.project_id=r.project_id and e.run_id=r.id) desc limit 1`;
  if (!run) return undefined;
  const events = await sql`select type,data from engine_events where tenant_id=${tenant} and project_id=${project} and run_id=${run.id} and type like 'report.%' order by sequence`;
  const report = failureReport(events.map((e) => ({ type: e.type, data: e.data })));
  return report && { run: run.id as string, report };
}
