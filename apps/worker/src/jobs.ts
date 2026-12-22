import postgres from "postgres";
import { Event, Id } from "@loop/contracts";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:http";
import {
  digest,
  expireObservation,
  liveRelease,
  recordProbe,
  templates,
  type Release,
  type Tend,
  type Template,
} from "../../../packages/tend/src/decisions.ts";
import { liveNet, probeLive, type LiveNet } from "../../../packages/tend/src/live.ts";
import { cancelMonitor, monitorPlan, monitorSchema, releaseResults, scheduleMonitor, scheduleSignals } from "../../../packages/tend/src/monitors.ts";
import { approvedReport } from "../../../packages/engine/src/store.ts";
import {
  growSchema,
  mastodon,
  save,
  type Campaign,
  type PublishingDestination, DestinationFailure } from "../../../packages/grow/src/campaigns.ts";
import { expirePlaces, openPlaces, placeSchema } from "../../../packages/grow/src/places.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { hostname, freemem, availableParallelism } from "node:os";
import { randomUUID } from "node:crypto";
import { captureException } from "@sentry/node";

if (import.meta.main && process.argv[2] === 'status') {
  const tenant=z.string().uuid().parse(process.argv[3]), project=z.string().uuid().parse(process.argv[4]);
  const sql=postgres(process.env.DATABASE_URL!);
  try {
    const [usage]=await sql`select change_limit,(select count(*)::int from changes where tenant_id=${tenant} and project_id=${project}) as used from projects where tenant_id=${tenant} and id=${project}`;
    if (!usage) throw Error('Unknown project');
    const [queue]=await sql`select coalesce(extract(epoch from now()-min(run_at) filter(where status='ready' and run_at<=now())),0)::int as lag_seconds,count(*) filter(where status='leased' and lease_until<=now())::int as expired_leases,count(*) filter(where status='dead')::int as dead_jobs from jobs join timeline using(id) where tenant_id=${tenant} and project_id=${project}`;
    const [modules]=await sql`select to_regclass('grow_campaigns') is not null as grow,to_regclass('tend_projects') is not null as tend`;
    const [publishing]=modules.grow?await sql`select count(*) filter(where data->>'state'='blocked')::int as blocked_publishes,count(*) filter(where data->>'state'='reconciliation')::int as uncertain_publishes from grow_campaigns where tenant=${tenant} and project=${project}`:[{}];
    const [approval]=modules.tend?await sql`select greatest(0,extract(epoch from now()-(snapshot->'timeline'->-1->>'at')::timestamptz))::int as approval_age_seconds from tend_projects where tenant=${tenant} and project=${project} and snapshot->'approval' is not null`:[null];
    console.log(JSON.stringify({tenant,project,...usage,...queue,blocked_publishes:null,uncertain_publishes:null,...publishing,approval_age_seconds:approval?.approval_age_seconds??null}));
  } finally {await sql.end();} process.exit(0);
}

// The command line names the project a monitor belongs to: schedule, cancel and results act only inside it.
export async function machineMonitor(db:postgres.Sql, args:string[]) {
  await monitorSchema(db);
  const [op,...rest]=args;
  if(op!=='work'){
    const [tenant,project,arg]=rest, scope={tenant:Id.parse(tenant),project:Id.parse(project)};
    if(op==='schedule')return scheduleMonitor(db,scope,monitorPlan.parse(JSON.parse(arg!)));
    if(op==='cancel')return cancelMonitor(db,scope,Id.parse(arg));
    if(op==='results')return releaseResults(db,scope,monitorPlan.shape.release.parse(arg));
    throw Error('Use schedule, cancel or results with a tenant and project, or work');
  }
  const machine=hostname(), caps=z.coerce.number().int().min(1).max(64).parse(process.env.RUNNER_MAX_SESSIONS??1), gpu=process.env.RUNNER_GPU_LABEL??'';
  for(;;){
    const job=await db.begin(async sql=>{
      await sql`select pg_advisory_xact_lock(hashtextextended(${machine},1))`;
      const [used]=await sql`select count(*)::int as slots,coalesce(sum((plan->>'cpu')::int),0)::int as cpu,coalesce(sum((plan->>'ramMiB')::int),0)::int as ram from runner_monitors where machine=${machine} and expires>now() and not cancelled`;
      if(used.slots>=caps)return null;
      const [j]=await sql`with candidate as (select id from runner_monitors where not cancelled and plan#>>'{check,kind}'<>'signal' and due<=now() and (expires is null or expires<=now()) and (plan->>'cpu')::int<=${availableParallelism()-used.cpu} and (plan->>'ramMiB')::int<=${Math.floor(freemem()/1048576)-used.ram} and (plan->>'gpu'='' or plan->>'gpu'=${gpu}) order by (plan->>'priority')::int desc,due,id for update skip locked limit 1) update runner_monitors m set machine=${machine},lease=gen_random_uuid(),expires=now()+interval '30 seconds' from candidate c where c.id=m.id returning m.*`;return j;
    });
    if(!job){await delay(1000);continue;}
    const plan=monitorPlan.parse(job.plan),check=plan.check;
    if(check.kind==='signal')throw Error('Only a person answers a stop signal');
    let result:Record<string,string|number|boolean>;
    try {const response=await fetch(check.kind==='preview'?(process.env.TEND_PREVIEW_ORIGIN??'http://127.0.0.1:8137')+'/preview/'+digest(check.template):'https://registry.npmjs.org/'+encodeURIComponent(check.name)+'/latest',{redirect:'error',signal:AbortSignal.timeout(5000)});
      if(check.kind==='preview')result={kind:check.kind,status:response.status,healthy:response.ok && (await response.text())===templates[check.template]};
      else {if(!response.ok)throw Error();const v=z.object({name:z.literal(check.name),version:z.string().max(64)}).parse(await response.json());result={kind:check.kind,name:v.name,installed:check.installed,latest:v.version,differs:v.version!==check.installed};}
    }catch{result={kind:check.kind,available:false};}
    await db.begin(async sql=>{const [claimed]=await sql`update runner_monitors set lease=null,expires=null,due=now()+${plan.intervalSeconds}*interval '1 second' where id=${job.id} and lease=${job.lease} and expires>now() and not cancelled returning id`;if(claimed)await sql`insert into runner_check_results(id,tenant_id,project_id,monitor,release,result) values(${job.lease},${job.tenant_id},${job.project_id},${job.id},${plan.release},${sql.json(result)})`;});
  }
}
if(import.meta.main && process.argv[2]==='monitor'){const db=postgres(process.env.DATABASE_URL!);try{console.log(await machineMonitor(db,process.argv.slice(3)));}finally{await db.end();}process.exit(0);}


const videoBrief = z.object({campaign:z.string().uuid(), version:z.number().int().positive(), brief:z.string().trim().min(1).max(500), scenes:z.array(z.object({title:z.string().trim().min(1).max(80),caption:z.string().trim().min(1).max(160)})).min(1).max(8)});
export async function renderStoryboard(input:unknown, root:string) {
  const board = videoBrief.parse(input);
  const dir = await mkdtemp(join(root, 'storyboard-'));
  const run = promisify(execFile);
  const stamp = (s:number) => `00:00:${String(s).padStart(2,'0')},000`;
  await writeFile(join(dir,'brief.json'),JSON.stringify(board),{mode:0o600});
  await writeFile(join(dir,'titles.srt'),board.scenes.map((s,i)=>`${i+1}\n${stamp(i*3)} --> ${stamp((i+1)*3)}\n${s.title.replace(/[\r\n<>{}\\]/g,' ')}\n`).join('\n'),{mode:0o600});
  await writeFile(join(dir,'captions.srt'),board.scenes.map((s,i)=>`${i+1}\n${stamp(i*3)} --> ${stamp((i+1)*3)}\n${s.caption.replace(/[\r\n<>]/g,' ')}\n`).join('\n'),{mode:0o600});
  const titleFilter = "subtitles=titles.srt:force_style='Alignment=10,Fontsize=24'";
  await run('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',`color=c=0x171326:s=1280x720:r=24:d=${board.scenes.length*3}`,'-i','captions.srt','-vf',titleFilter,'-map','0:v','-map','1:s','-threads','2','-c:v','libx264','-pix_fmt','yuv420p','-c:s','mov_text','-disposition:s:0','default','review.mp4'],{cwd:dir,timeout:60000,maxBuffer:16384});
  return {campaign:board.campaign,version:board.version,path:join(dir,'review.mp4'),state:'awaiting-human-review'};
}
if(import.meta.main && process.argv[2]==='render-storyboard') {
  const source=await readFile(process.argv[3],'utf8');
  if(source.length>16384) throw Error('Oversized storyboard');
  console.log(JSON.stringify(await renderStoryboard(JSON.parse(source),process.argv[4] ?? process.cwd())));process.exit(0);
}


if (import.meta.main && process.env.GROW_WORKER_ONLY === "1") {
  const growthDb = postgres(process.env.DATABASE_URL!);
  try {
    await growthWorker(growthDb);
  } finally {
    await growthDb.end();
  }
  process.exit(0);
}
export async function publishDue(
  db: postgres.Sql,
  scope: {
    tenant: string;
    project: string;
    account: string;
    destination: string;
  },
  adapter: PublishingDestination,
) {
  const campaign = await db.begin(async (sql) => {
    const limit = Number(process.env.GROW_ACCOUNT_DAILY_QUOTA ?? 10);
    if (!Number.isSafeInteger(limit) || limit < 1) return null;
    await sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([scope.destination,scope.account])},0))`;
    const [usage] = await sql`select count(*)::int as used from grow_campaigns where data->>'destination'=${scope.destination} and data->>'account'=${scope.account} and data->>'state' in ('published','reconciliation') and coalesce((data->>'attemptedAt')::timestamptz,(data#>>'{receipt,at}')::timestamptz,now()) > now()-interval '24 hours'`;
    if (usage.used >= limit) return null;
    const [r] =
      await sql`select data from grow_campaigns where tenant=${scope.tenant} and project=${scope.project} and data->>'destination'=${scope.destination} and data->>'account'=${scope.account} and data->>'state'='scheduled' and (data#>>'{approval,when}')::timestamptz<=now() order by data#>>'{approval,when}' for update skip locked limit 1`;
    if (!r) return null;
    const c = r.data as Campaign;
    c.attemptedAt = new Date().toISOString();
    c.state = "reconciliation";
    await save(sql, c);
    return c;
  });
  if (!campaign) return false;
  try {
    const receipt = await adapter.send(campaign);
    await db.begin(async (sql) => {
      const [r] =
        await sql`select data from grow_campaigns where id=${campaign.id} for update`;
      const c = r.data as Campaign;
      if (c.state !== "reconciliation" || c.receipt)
        throw Error("Receipt already resolved");
      c.receipt = receipt;
      c.state = "published";
      await save(sql, c);
    });
  } catch (error) {
    if (error instanceof DestinationFailure) {
      await db.begin(async sql => {
        const [row] = await sql`select data from grow_campaigns where id=${campaign.id} and tenant=${scope.tenant} and project=${scope.project} for update`;
        const current = row?.data as Campaign | undefined;
        if (!current || current.receipt || current.state !== 'reconciliation') return;
        current.deliveryFailure = error.message;
        if (!error.ambiguous) current.state = 'blocked';
        await save(sql, current);
      });
    }
    return false;
  }
  return true;
}
async function growthWorker(db: postgres.Sql) {
  const e = process.env;
  const local = e.GROW_LOCAL_STUB_ORIGIN;
  const destination = local || e.GROW_MASTODON_ORIGIN;
  if (
    e.GROW_ENABLE_PRIVATE_PUBLICATION !== "yes" ||
    !e.GROW_TEST_ACCOUNT ||
    !e.GROW_TENANT ||
    !e.GROW_PROJECT ||
    (!local && !e.GROW_MASTODON_TOKEN) ||
    !destination
  )
    return;
  const scope = {
    tenant: e.GROW_TENANT,
    project: e.GROW_PROJECT,
    account: e.GROW_TEST_ACCOUNT,
    destination: new URL(destination).origin,
  };
  const adapter = mastodon(
    scope.destination,
    scope.account,
    local ? 'local-provider-stub' : e.GROW_MASTODON_TOKEN!,
    Boolean(local),
  );
  await growSchema(db);
  for (;;) {
    await publishDue(db, scope, adapter);
    await delay(1000);
  }
}

export function previewService() {
  return createServer((req, res) => {
    const template = (Object.keys(templates) as Template[]).find(
      (k) => req.url === "/preview/" + digest(k),
    );
    if (req.method !== "GET" || !template) {
      res.writeHead(404).end();
      return;
    }
    res
      .writeHead(template === "maintenance" ? 503 : 200, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      })
      .end(templates[template]);
  });
}
if (import.meta.main && process.env.TEND_PREVIEW_ONLY === "1") {
  await new Promise<void>((resolve) =>
    previewService().on("close", resolve).listen(8137, "127.0.0.1"),
  );
  process.exit(0);
}

// Probes each release under live observation once, or closes it without a probe once its window has ended. The probe runs outside any transaction so a slow site never
// holds the project's Tend row; the result applies only if the same observation is still open.
export async function observeLive(db: postgres.Sql, net: LiveNet) {
  const [ready] = await db`select to_regclass('tend_projects') is not null as ok`;
  if (!ready.ok) return 0;
  const due = await db`select tenant,project,snapshot#>>'{observing,id}' as id,snapshot#>>'{observing,url}' as url,snapshot#>>'{observing,until}' as until from tend_projects where snapshot->'observing' is not null limit 20`;
  for (const row of due) {
    const at = new Date().toISOString(), expired = Date.parse(at) >= Date.parse(row.until);
    const result = expired ? undefined : await probeLive(row.url, row.tenant, row.project, net, Date.parse(row.until));
    await db.begin(async (sql) => {
      const [current] = await sql`select snapshot from tend_projects where tenant=${row.tenant} and project=${row.project} for update`;
      const s = current?.snapshot as Tend | undefined;
      if (s && (result ? recordProbe(s, row.id, result) : expireObservation(s, row.id, at))) {
        await sql`update tend_projects set snapshot=${sql.json(JSON.parse(JSON.stringify(s)))} where tenant=${row.tenant} and project=${row.project}`;
        const scope = { tenant: row.tenant, project: row.project }, released = liveRelease(s);
        // The people a step stopped get back in with the observation that shows its fix live, never before it.
        if (released?.projectChange) await openPlaces(sql, scope, released.projectChange, s.observation!.at);
        // A report that cannot be read must not keep a healthy release from settling, which would end as an incident.
        if (released) await sql.savepoint((inner) => watchUntested(inner, scope, released)).catch(captureException);
      }
    });
  }
  return due.length;
}
/**
 * Puts what a live change's failure report could not test under Tend's scheduled checks. The pull request ShipGro opened
 * says which change and which diff the release holds; a release from another pull request has only the change its owner
 * linked.
 */
async function watchUntested(sql: postgres.TransactionSql, scope: { tenant: string; project: string }, release: Release) {
  const [ships] = await sql`select to_regclass('ship_pulls') is not null as ready`;
  const [pull] = ships!.ready ? await sql`select change,sha256 from ship_pulls where tenant=${scope.tenant} and project=${scope.project} and 'pulls/'||number=${release.change}` : [];
  const change: string | undefined = pull?.change ?? release.projectChange;
  if (!change) return;
  const approved = await approvedReport(sql, scope, change, pull?.sha256);
  if (approved) await scheduleSignals(sql, scope, release.sha, change, approved.run, approved.report);
}
async function liveObserver(db: postgres.Sql) {
  const net = liveNet(process.env);
  let ready = false;
  for (;;) {
    try {
      if (!ready) await Promise.all([placeSchema(db), monitorSchema(db)]);
      ready = true;
      await expirePlaces(db);
      await observeLive(db, net);
    } catch (error) {
      captureException(error);
    }
    await delay(1000);
  }
}

type Job = { id: string; lease: string };
export async function claim(db: postgres.Sql) {
  return db.begin(async (sql) => {
    await sql`update jobs set status='dead',lease=null,lease_until=null where status='leased' and lease_until<=now() and attempts>=5`;
    const [job] = await sql<
      Job[]
    >`with candidate as (select id from jobs where (status='ready' and run_at<=now()) or (status='leased' and lease_until<=now() and attempts<5) order by run_at,id for update skip locked limit 1) update jobs j set status='leased',attempts=attempts+1,lease=gen_random_uuid(),heartbeat=now(),lease_until=now()+interval '30 seconds' from candidate c where j.id=c.id returning j.id,j.lease`;
    return job;
  });
}
export async function heartbeat(db: postgres.Sql, job: Job) {
  return (
    (
      await db`update jobs set heartbeat=now(),lease_until=now()+interval '30 seconds' where id=${job.id} and lease=${job.lease} and status='leased' and lease_until>now()`
    ).count === 1
  );
}
export async function deliver(db: postgres.Sql, job: Job) {
  await db.begin(async (sql) => {
    const [r] =
      await sql`select t.event from jobs j join timeline t on j.id=t.id where j.id=${job.id} and lease=${job.lease} and status='leased' and lease_until>now() for update of j`;
    if (!r) throw Error("lease lost");
    const event = Event.parse(r.event);
    await sql`insert into receipts(event_id) values (${event.id}) on conflict do nothing`;
  });
}
export async function complete(db: postgres.Sql, job: Job) {
  return (
    (
      await db`update jobs set status='done',lease=null,lease_until=null where id=${job.id} and lease=${job.lease} and lease_until>now()`
    ).count === 1
  );
}
// Scheduled Tend checks run beside the job loop, so the worker the stack already starts records their results.
async function monitorWorker(db: postgres.Sql) {
  for (;;) {
    try {
      await machineMonitor(db, ["work"]);
    } catch (error) {
      captureException(error);
    }
    await delay(1000);
  }
}
if (import.meta.main) {
  const db = postgres(process.env.DATABASE_URL!);
  void liveObserver(db);
  void monitorWorker(db);
  for (;;) {
    const job = await claim(db);
    if (!job) {
      await delay(500);
      continue;
    }
    try {
      await deliver(db, job);
      await complete(db, job);
    } catch (error) {
      captureException(error);
      await db`update jobs set status=case when attempts>=5 then 'dead' else 'ready' end,run_at=now()+attempts*interval '5 seconds',lease=null,lease_until=null where id=${job.id} and lease=${job.lease}`;
    }
  }
}
