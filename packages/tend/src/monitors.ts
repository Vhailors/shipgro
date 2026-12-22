import type postgres from "postgres";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { MonitorCheck, type FailureReport } from "../../contracts/src/index.ts";

// A scheduled check records what the worker read of one release, or what a person answered about it. It never promotes,
// rolls back or deploys.
export const monitorPlan = z.object({
  release: z.string().regex(/^[a-f0-9]{40}$/),
  check: MonitorCheck,
  priority: z.number().int().min(0).max(10).default(0),
  cpu: z.number().int().min(1).max(32).default(1),
  ramMiB: z.number().int().min(32).max(65536).default(64),
  gpu: z.string().max(64).default(""),
  intervalSeconds: z.number().int().min(60).max(604800).default(3600),
});
export type MonitorPlan = z.infer<typeof monitorPlan>;
export type Scope = { tenant: string; project: string };

const migration = new URL("../../db/migrations/002_runner_monitors.sql", import.meta.url);
const applied = new WeakMap<postgres.Sql, Promise<unknown>>();
export async function monitorSchema(db: postgres.Sql) {
  let ready = applied.get(db);
  if (!ready) {
    ready = readFile(migration, "utf8").then((text) => db.unsafe(text));
    applied.set(db, ready);
    ready.catch(() => applied.delete(db));
  }
  await ready;
}

/** The first run of a nightly check: the next 02:00 UTC, when a project's own traffic is usually lowest. */
export function nextNight(now = new Date()) {
  const night = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 2));
  if (night <= now) night.setUTCDate(night.getUTCDate() + 1);
  return night;
}

export async function scheduleMonitor(db: postgres.Sql | postgres.TransactionSql, scope: Scope, plan: MonitorPlan, first?: Date) {
  const id = randomUUID();
  await db`insert into runner_monitors(id,tenant_id,project_id,plan,due) values(${id},${scope.tenant},${scope.project},${db.json(plan)},${first ?? new Date()})`;
  return id;
}
/**
 * Schedules a nightly check for each failure that a live change's report predicted and no sandbox could test. A report is
 * watched once: releasing its change again adds no second check and brings back none that was cancelled. The caller holds
 * the project's Tend row, which keeps two releases from both finding the report unwatched.
 */
export async function scheduleSignals(sql: postgres.TransactionSql, scope: Scope, release: string, change: string, run: string, report: FailureReport) {
  const [watched] = await sql`select 1 from runner_monitors where tenant_id=${scope.tenant} and project_id=${scope.project} and plan#>>'{check,run}'=${run} limit 1`;
  if (watched) return;
  for (const { state, failure, trigger, signal } of report.scenarios)
    if (state === "untested")
      await scheduleMonitor(sql, scope, monitorPlan.parse({ release, check: { kind: "signal", change, run, failure, trigger, signal }, intervalSeconds: 86400 }), nextNight());
}
/**
 * Records whether a person saw a check's stop signal. Not seen asks again the next night; seen ends the asking and leaves
 * the check listed until someone cancels it. Answers the plan, or undefined when no check of this project still asks. The
 * caller holds the project's Tend row, so of two answers at once the second finds the first.
 */
export async function answerSignal(sql: postgres.TransactionSql, scope: Scope, id: string, seen: boolean, by: string) {
  const [row] = await sql`select plan from runner_monitors m where id=${id} and tenant_id=${scope.tenant} and project_id=${scope.project} and not cancelled and plan#>>'{check,kind}'='signal'
    and not exists(select 1 from runner_check_results r where r.monitor=m.id and r.result->>'seen'='true') for update`;
  if (!row) return undefined;
  const plan = monitorPlan.parse(row.plan);
  await sql`insert into runner_check_results(id,tenant_id,project_id,monitor,release,result) values(${randomUUID()},${scope.tenant},${scope.project},${id},${plan.release},${sql.json({ kind: "signal", seen, by })})`;
  await sql`update runner_monitors set due=${nextNight()} where id=${id}`;
  return plan;
}
/** Stops a monitor of this project; a run already leased finds it cancelled and records nothing. */
export async function cancelMonitor(db: postgres.Sql, scope: Scope, id: string) {
  return (await db`update runner_monitors set cancelled=true,lease=null,expires=null where id=${id} and tenant_id=${scope.tenant} and project_id=${scope.project} and not cancelled`).count;
}
export async function releaseResults(db: postgres.Sql, scope: Scope, release: string) {
  return db`select monitor,at,result from runner_check_results where tenant_id=${scope.tenant} and project_id=${scope.project} and release=${release} order by at desc limit 100`;
}
/** A project's running monitors, each with its next run and its last five results, newest first. */
export async function listMonitors(db: postgres.Sql, scope: Scope) {
  const rows = await db`select m.id,m.plan,m.due,coalesce((select json_agg(json_build_object('at',r.at,'result',r.result) order by r.at desc)
      from (select at,result from runner_check_results where tenant_id=m.tenant_id and project_id=m.project_id and monitor=m.id order by at desc limit 5) r),'[]') as results
    from runner_monitors m where m.tenant_id=${scope.tenant} and m.project_id=${scope.project} and not m.cancelled order by m.due,m.id`;
  return rows.map((row) => {
    const plan = monitorPlan.parse(row.plan);
    return {
      id: row.id as string,
      release: plan.release,
      check: plan.check,
      intervalSeconds: plan.intervalSeconds,
      next: new Date(row.due).toISOString(),
      results: (row.results as { at: string; result: Record<string, unknown> }[]).map((r) => ({ at: new Date(r.at).toISOString(), result: r.result })),
    };
  });
}
