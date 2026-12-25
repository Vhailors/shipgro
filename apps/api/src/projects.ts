import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  randomUUID,
  randomBytes,
  createHash,
  timingSafeEqual,
  createHmac,
} from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import {
  Command,
  Cursor,
  Event,
  Id,
  MAX_DIFF_BYTES,
  Role,
  RoomAction,
  RoomSnapshot,
  newRoom,
  Stage,
  TerminalOp,
  TerminalView, PhoneItem, PhoneCommand, RunnerRoster, ShipPull, RoleAgents, ROSTER_NAME, StepJob, StepResult, MonitorCommand, Loan, LoanedChange, HeldStep, PlaceCommand, RecallCommand, type RemovalCheck } from "@loop/contracts";
import { answerSignal, cancelMonitor, listMonitors, monitorPlan, monitorSchema, nextNight, scheduleMonitor } from "../../../packages/tend/src/monitors.ts";
import { RunEngine } from "../../../packages/engine/src/engine.ts";
import { ActiveRun, RunStore } from "../../../packages/engine/src/store.ts";
import { stageOf } from "../../../packages/engine/src/roles.ts";
import { ZodError, z } from "zod";
import { captureException } from "@sentry/node";
import {
  canonicalSource,
  installationToken,
  openDraftPull,
  pullProgress,
  reviewHead,
  shipBranch,
  sourceEvent,
  touchesWorkflows,
  verifyDelivery,
  type Pull,
  type ShipTarget,
} from "../../../packages/integrations/src/github.ts";
import { readFile } from "node:fs/promises";
import {
  initial,
  advise,
  approve,
  execute,
  observe,
  audit,
  setTarget,
  incidentBrief,
  liveChange,
  recordProposal,
  recordSignal,
  releaseCommits,
  type Tend,
  type Release,
} from "../../../packages/tend/src/decisions.ts";
import { checkTarget, liveNet } from "../../../packages/tend/src/live.ts";
import { addInstallation, checkIn, recallBoard, recallSchema, startRecall } from "../../../packages/tend/src/recalls.ts";
import { InstallReport } from "../../../packages/contracts/src/receipt.ts";
import {
  auditPage,
  growCommand,
  growSchema,
  httpsUrl,
  propose,
  releaseKey,
  revise,
  save,
  windowMs,
  type Campaign, localStubUrl } from "../../../packages/grow/src/campaigns.ts";
import {
  footer,
  publishReceipt,
  receiptHtml,
  receiptImage,
  receiptView,
  revokeReceipt,
  tokenPattern,
} from "../../../packages/grow/src/receipts.ts";
import { findPlace, holdPlace, letGo, listSteps, nameFix, openPlaces, placeHtml, placeSchema, returnUrl, saveStep, stepUrl, type Step } from "../../../packages/grow/src/places.ts";
import { stripVTControlCharacters } from "node:util";
let runnerRoster: RunnerRoster | null = null;

let growth: Promise<void> | undefined;
function growReady() {
  return (growth ??= growSchema(db).catch((e) => {
    growth = undefined;
    throw e;
  }));
}
const visitKey = randomBytes(32);
function visitSignature(id: string, event: string, until: string) {
  return createHmac("sha256", visitKey)
    .update([id, event, until].join("/"))
    .digest("hex");
}
async function campaignVisit(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const id = Id.parse(url.pathname.slice(7));
  await growReady();
  const [row] =
    await db`select data from grow_campaigns where id=${id} and data->>'state'='published'`;
  if (!row) throw new Failure(404);
  const c = row.data as Campaign;
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader(
    "content-security-policy",
    // Chromium checks the consent form's redirect against form-action as well as the POST.
    `default-src 'none'; form-action 'self' ${new URL(c.audit.url).origin}; frame-ancestors 'none'`,
  );
  const redirect = () => res.writeHead(303, { location: c.audit.url }).end();
  const within = () => {
    const age = Date.now() - Date.parse(c.receipt!.at);
    return age >= 0 && age < windowMs;
  };
  if (
    !within() ||
    req.headers.dnt === "1" ||
    req.headers["sec-gpc"] === "1" ||
    url.searchParams.has("skip")
  )
    return redirect();
  if (req.method === "GET") {
    const event = randomUUID(),
      until = String(Date.now() + 300000),
      sig = visitSignature(id, event, until);
    res
      .writeHead(200, {
        "content-type": "text/html;charset=utf-8",
        // A no-referrer document sends a null Origin on browser form navigation.
        "referrer-policy": "same-origin",
      })
      .end(
        `<title>Visit release</title><h1>Visit the released page</h1><a href="?skip">Continue without counting</a><form method="post" action="?event=${event}&amp;until=${until}&amp;sig=${sig}"><button>Count this visit and continue</button></form><p>Only a campaign total is kept, with anonymous replay protection. Attribution window: seven days from publication.</p>`,
      );
    return;
  }
  if (req.method !== "POST" || !linkOrigin || req.headers.origin !== linkOrigin)
    throw new Failure(403);
  const event = Id.parse(url.searchParams.get("event")),
    until = url.searchParams.get("until") ?? "";
  if (
    !/^\d{13}$/.test(until) ||
    Number(until) < Date.now() ||
    visitSignature(id, event, until) !== url.searchParams.get("sig")
  )
    throw new Failure(403);
  await db.begin(async (sql) => {
    const [current] =
      await sql`select data from grow_campaigns where id=${id} for update`;
    const state = current.data as Campaign;
    if (!within()) return;
    const ins =
      await sql`insert into grow_visits values(${id},${event}) on conflict do nothing`;
    if (!ins.count) return;
    state.visits = (state.visits ?? 0) + 1;
    if (state.visits >= 3)
      propose(
        state,
        "Review the released page after three consented campaign visits; this association is not causal.",
      );
    await save(sql, state);
  });
  return redirect();
}

const receiptImages = new Map<string, Buffer>();
// Public by design: the unguessable token is the only key, so the route carries no tenant or project ids (ADR 0005).
async function publicReceipt(req: IncomingMessage, res: ServerResponse, url: URL) {
  const [, , token, image, ...rest] = url.pathname.split("/");
  if (req.method !== "GET" || rest.length || !tokenPattern.test(token ?? "") || (image !== undefined && image !== "image.png"))
    throw new Failure(404);
  await growReady();
  const [row] =
    await db`select data from grow_campaigns where data#>>'{share,token}'=${token} and data->>'state'='published'`;
  if (!row) throw new Failure(404);
  const c = row.data as Campaign, view = receiptView(c), credit = footer(env);
  if (image) {
    // The token is checked in the database first, so a revoke still takes the picture down at once;
    // the cache only spares re-rendering, which partly blocks the event loop, for unchanged values.
    const key = token + JSON.stringify([view, credit]);
    let png = receiptImages.get(key);
    if (!png) {
      png = await receiptImage(view, credit);
      if (receiptImages.size >= 100) receiptImages.delete(receiptImages.keys().next().value!);
      receiptImages.set(key, png);
    }
    res.writeHead(200, { "content-type": "image/png" }).end(png);
    return;
  }
  res.setHeader(
    "content-security-policy",
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  res
    .writeHead(200, { "content-type": "text/html;charset=utf-8" })
    .end(receiptHtml(view, credit, c.share!.url + "/image.png"));
}

let placesReady: Promise<void> | undefined;
function placeTables() {
  return (placesReady ??= placeSchema(db).catch((e) => {
    placesReady = undefined;
    throw e;
  }));
}
/**
 * Hold my place, pressed on the owner's site: a plain form post there, answered with the visitor's private page. The
 * body is never read, so nothing the site's form might send is received (ADR 0010).
 */
async function holdRequest(req: IncomingMessage, res: ServerResponse, url: URL) {
  const key = url.pathname.slice("/hold/".length);
  if (req.method !== "POST" || !tokenPattern.test(key)) throw new Failure(404);
  await placeTables();
  const step = await stepUrl(db, key);
  if (!step) throw new Failure(404);
  if (!linkOrigin || req.headers.origin !== new URL(step).origin) throw new Failure(403);
  const token = await holdPlace(db, key);
  if (!token) throw new Failure(429);
  res.writeHead(303, { location: new URL("/place/" + token, linkOrigin).href }).end();
}
async function heldPlace(req: IncomingMessage, res: ServerResponse, url: URL) {
  const token = url.pathname.slice("/place/".length);
  if (!["GET", "POST"].includes(req.method ?? "")) throw new Failure(404);
  await placeTables();
  const place = tokenPattern.test(token) ? await findPlace(db, token) : undefined;
  // A no-referrer document sends a null Origin with its own form; same-origin still keeps the private link from the site.
  res.setHeader("referrer-policy", "same-origin");
  res.setHeader(
    "content-security-policy",
    // Letting go ends on the site, and Chromium checks a form's redirect against form-action as well as its post.
    `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'${place ? " " + new URL(place.url).origin : ""}; frame-ancestors 'none'`,
  );
  if (req.method === "POST") {
    if (!linkOrigin || req.headers.origin !== linkOrigin) throw new Failure(403);
    if (place) {
      await letGo(db, token);
      return void res.writeHead(303, { location: returnUrl(place.url, "gone") }).end();
    }
  }
  res.writeHead(place ? 200 : 404, { "content-type": "text/html;charset=utf-8" }).end(placeHtml(place));
}

let recallsReady: Promise<void> | undefined;
function recallTables() {
  return (recallsReady ??= recallSchema(db).catch((e) => {
    recallsReady = undefined;
    throw e;
  }));
}
/** An installed copy's report. The key in its address is all that admits it, and stands for that one copy (ADR 0011). */
async function installedReport(req: IncomingMessage, res: ServerResponse, url: URL) {
  const key = url.pathname.slice("/installed/".length);
  if (req.method !== "POST" || !tokenPattern.test(key)) throw new Failure(404);
  const report = InstallReport.parse(await body(req));
  await recallTables();
  const answer = await checkIn(db, key, report);
  if (answer === "unknown") throw new Failure(404);
  if (answer === "not-called") throw new Failure(409, "not-called");
  return json(res, answer);
}

const live = liveNet(process.env),
  liveWindow = z.coerce.number().int().min(1).max(3600).default(600).parse(process.env.TEND_LIVE_WINDOW_SECONDS) * 1000;
let tendReady: Promise<unknown> | undefined;
async function tendSchema() {
  await (tendReady ??= db
    .begin(async (sql) => {
      await sql`create table if not exists tend_projects(tenant uuid not null,project uuid not null,installation bigint not null,repository bigint not null,snapshot jsonb not null,primary key(tenant,project),unique(installation,repository),foreign key(tenant,project) references projects(tenant_id,id) on delete cascade)`;
      await sql`create table if not exists tend_deliveries(installation bigint not null,repository bigint not null,id uuid not null,primary key(installation,repository,id),foreign key(installation,repository) references tend_projects(installation,repository) on delete cascade)`;
    })
    .catch((e) => {
      tendReady = undefined;
      throw e;
    }));
}
let shipReady: Promise<unknown> | undefined;
async function shipSchema() {
  await (shipReady ??= db.begin(async (sql) => {
    // Applying it again raises an "already exists, skipping" notice per statement, which the client would print.
    await sql`set local client_min_messages = warning`;
    await sql`create table if not exists ship_pulls(tenant uuid not null,project uuid not null,change uuid not null,artifact uuid not null,sha256 text not null,base text not null,actor text not null,approved_at timestamptz not null,installation bigint not null,repository bigint not null,branch text not null,number int,url text,state text,head text,updated_at timestamptz not null default now(),primary key(tenant,project,change),foreign key(tenant,project,change) references changes(tenant_id,project_id,id) on delete cascade)`;
    // The commit a merged pull request landed as.
    await sql`alter table ship_pulls add column if not exists merged text`;
  }).catch((e) => {
    shipReady = undefined;
    throw e;
  }));
}
/**
 * The one repository a project's changes ship to: the GitHub App installation and repository Tend is configured
 * for, so the pull requests ShipGro opens are the ones whose checks Tend reads. Undefined when the App is not set up.
 */
async function shipTarget(tenant: string, project: string): Promise<ShipTarget | undefined> {
  if (!env.SHIP_APP_ID || !env.SHIP_APP_KEY_FILE || tenant !== env.TEND_TENANT || project !== env.TEND_PROJECT) return;
  const installation = Number(env.TEND_INSTALLATION_ID),
    repository = Number(env.TEND_REPOSITORY_ID);
  if (!Number.isSafeInteger(installation) || installation < 1 || !Number.isSafeInteger(repository) || repository < 1) return;
  return {
    app: env.SHIP_APP_ID,
    // Read at each ship, so a rotated key takes effect without a restart.
    key: await readFile(env.SHIP_APP_KEY_FILE, "utf8"),
    installation,
    repository,
    // SHIP_GITHUB_API_STUB and SHIP_GITHUB_GIT_STUB exist only for the end-to-end test: loopback stand-ins for
    // GitHub's API and Git hosts.
    api: env.SHIP_GITHUB_API_STUB ? localStubUrl(env.SHIP_GITHUB_API_STUB).origin : "https://api.github.com",
    git: env.SHIP_GITHUB_GIT_STUB ? localStubUrl(env.SHIP_GITHUB_GIT_STUB).origin : "https://github.com",
  };
}
// Changes being shipped now: a second Ship it of the same change waits (425) instead of racing it to GitHub.
const shipping = new Set<string>();
/**
 * Ship it: turns one saved diff of a change into a draft pull request. The first approval of a change binds the
 * diff's hash; every later attempt for that change must name the same hash and answers with the same pull request.
 */
async function ship(tenant: string, project: string, actor: string, role: z.infer<typeof Role>, cmd: z.infer<typeof ShipCommand>) {
  if (role !== "owner" && role !== "operator") throw new Failure(403);
  const target = await shipTarget(tenant, project);
  if (!target) throw new Failure(412);
  await Promise.all([roomSchema(), shipSchema(), tendSchema()]);
  const key = `${tenant}/${project}/${cmd.change}`;
  if (shipping.has(key)) throw new Failure(425);
  shipping.add(key);
  try {
    // The bytes sent to GitHub are the ones approved: a stored object that no longer matches is refused before any
    // approval is recorded, so a refused attempt binds nothing.
    const [stored] = await db`select a.object,c.title from artifacts a join changes c on (c.tenant_id,c.project_id,c.id)=(a.tenant_id,a.project_id,a.subject_id)
      where a.tenant_id=${tenant} and a.project_id=${project} and a.id=${cmd.artifact} and a.subject_id=${cmd.change} and a.expires_at>now()`;
    if (!stored) throw new Failure(410);
    const object = await s3.send(new GetObjectCommand({ Bucket: "evidence", Key: stored.object ?? `${tenant}/${project}/${cmd.artifact}` }));
    const diff = Buffer.from(await object.Body!.transformToByteArray());
    if (createHash("sha256").update(diff).digest("hex") !== cmd.sha256) throw new Failure(409, "stored-differs");
    // The token is limited to contents and pull requests, and GitHub refuses workflow changes without the workflows
    // permission, so such a diff is refused before it binds its change.
    if (touchesWorkflows(diff)) throw new Failure(422, "workflows");
    // A change on loan ships only as the diff whose removal passed the same checks, so it can always be returned.
    const [promised] = await db`select 1 from timeline where tenant_id=${tenant} and project_id=${project} and subject_id=${cmd.change} and body ? 'loan'`;
    if (promised && !(await runStore(tenant, project).removals()).get(cmd.change)?.some((r) => r.head === null && r.state === "passed" && r.feature === cmd.sha256))
      throw new Failure(409, "no-removal");
    const approval = await db.begin(async (sql) => {
      const [row] = await sql`select * from ship_pulls where tenant=${tenant} and project=${project} and change=${cmd.change} for update`;
      if (row) {
        if (row.sha256 !== cmd.sha256) throw new Failure(409, "approved-differs");
        return row;
      }
      const [room] = await sql`select snapshot from project_rooms where tenant_id=${tenant} and project_id=${project}`;
      const saved = room && RoomSnapshot.parse(room.snapshot).messages.find(
        (m) => m.attachment === cmd.artifact && m.diff?.change === cmd.change && !m.cancelled,
      );
      if (!saved?.diff) throw new Failure(404);
      if (saved.diff.sha256 !== cmd.sha256) throw new Failure(409, "approved-differs");
      if (!saved.diff.base) throw new Failure(422, "no-base");
      const [created] = await sql`insert into ship_pulls(tenant,project,change,artifact,sha256,base,actor,approved_at,installation,repository,branch)
        values(${tenant},${project},${cmd.change},${cmd.artifact},${cmd.sha256},${saved.diff.base},${actor},now(),${target.installation},${target.repository},${shipBranch(cmd.change)})
        returning *`;
      return created;
    });
    if (approval.number !== null) return (await shipList(tenant, project)).find((p) => p.change === cmd.change)!;
    let pull: Pull;
    try {
      pull = await openDraftPull(target, await installationToken(target), {
        change: cmd.change,
        title: stored.title,
        base: approval.base,
        diff,
        sha256: approval.sha256,
        at: approval.approved_at,
      });
    } catch (e) {
      captureException(e);
      throw new Failure(502);
    }
    return await db.begin(async (sql) => {
      await sql`select id from projects where tenant_id=${tenant} and id=${project} for update`;
      const [row] = await sql`update ship_pulls set number=${pull.number},url=${pull.url},state=${pull.state},head=${pull.head},updated_at=now()
        where tenant=${tenant} and project=${project} and change=${cmd.change} returning *`;
      const [room] = await sql`select snapshot from project_rooms where tenant_id=${tenant} and project_id=${project}`;
      if (room) {
        const snapshot = RoomSnapshot.parse(room.snapshot);
        snapshot.messages.push({
          id: randomUUID(),
          task: "review",
          channel: "review",
          actor,
          actorKind: "user",
          depth: 0,
          remaining: 0,
          cancelled: false,
          recipient: "human",
          text: `Shipped ${stored.title} as draft pull request #${pull.number} at ${pull.head.slice(0, 7)}: ${pull.url}`,
        });
        await sql`update project_rooms set snapshot=${sql.json(JSON.parse(JSON.stringify(snapshot)))} where tenant_id=${tenant} and project_id=${project}`;
      }
      // Tend reads the pull request at the head ShipGro pushed, so its check runs gate promotion from the start;
      // later webhook deliveries move that head.
      const [tend] = await sql`select snapshot from tend_projects where tenant=${tenant} and project=${project}
        and installation=${target.installation} and repository=${target.repository} for update`;
      if (tend) {
        const s = tend.snapshot as Tend;
        if (!s.sources.some((x) => x.key === `pulls/${pull.number}`)) {
          observe(s, { key: `pulls/${pull.number}`, kind: "change", title: stored.title, updated: new Date().toISOString(), sha: pull.head, closed: false });
          await sql`update tend_projects set snapshot=${sql.json(JSON.parse(JSON.stringify(s)))} where tenant=${tenant} and project=${project}`;
        }
      }
      return shipView(row, tend?.snapshot as Tend | undefined);
    });
  } finally {
    shipping.delete(key);
  }
}
const ShipCommand = z.strictObject({ change: Id, artifact: Id, sha256: z.string().regex(/^[a-f0-9]{64}$/) });
function shipView(row: postgres.Row, tend?: Tend): ShipPull {
  const source = tend?.sources.find((x) => x.key === `pulls/${row.number}`);
  return {
    change: row.change,
    sha256: row.sha256,
    number: row.number,
    url: row.url,
    state: row.state,
    head: row.head,
    checks: row.number === null || !tend ? null : reviewHead(source ?? { key: `pulls/${row.number}`, kind: "change", title: "", updated: "", sha: row.head, closed: row.state !== "draft" && row.state !== "open" }, tend.sources),
  };
}
async function shipList(tenant: string, project: string) {
  await Promise.all([shipSchema(), tendSchema()]);
  const [rows, [tend]] = await Promise.all([
    db`select * from ship_pulls where tenant=${tenant} and project=${project} order by approved_at`,
    db`select snapshot from tend_projects where tenant=${tenant} and project=${project}`,
  ]);
  return rows.map((row) => shipView(row, tend?.snapshot as Tend | undefined));
}
async function localPreview(r: Release) {
  return fetch(localStubUrl(env.TEND_PREVIEW_ORIGIN ?? 'http://127.0.0.1:8137').origin + '/preview/' + r.digest, {
    redirect: "error",
    signal: AbortSignal.timeout(2000),
  });
}
async function githubHook(req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1048576) deny(413);
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  if (
    !verifyDelivery(
      raw,
      req.headers["x-hub-signature-256"],
      env.TEND_WEBHOOK_SECRET ?? "",
    )
  )
    deny(401);
  const id = z.string().uuid().parse(req.headers["x-github-delivery"]);
  const data = JSON.parse(raw.toString());
  const installation = z
      .number()
      .int()
      .positive()
      .safe()
      .parse(data.installation?.id),
    repository = z.number().int().positive().safe().parse(data.repository?.id);
  await tendSchema();
  await db.begin(async (sql) => {
    const [row] =
      await sql`select snapshot from tend_projects where repository=${repository} and installation=${installation} for update`;
    if (!row) throw new Failure(404);
    const receipt =
      await sql`insert into tend_deliveries values(${installation},${repository},${id}) on conflict do nothing`;
    if (!receipt.count) return;
    const resource = sourceEvent(
      String(req.headers["x-github-event"]),
      raw,
      installation,
      repository,
    );
    let item: unknown = resource.entity,
      source = resource.normalize(item);
    const state = row.snapshot as Tend;
    const prior = state.sources.find((x) => x.key === source.key);
    if (prior && Date.parse(source.updated) <= Date.parse(prior.updated)) {
      item = await canonicalSource(
        resource.path,
        env.TEND_INSTALLATION_READ_TOKEN ?? "",
      );
      source = resource.normalize(item);
    }
    observe(state, source);
    await sql`update tend_projects set snapshot=${sql.json(JSON.parse(JSON.stringify(state)))} where installation=${installation} and repository=${repository}`;
    // A pull request ShipGro opened follows GitHub: its state and head move with each delivery, as Tend's source does.
    if (source.kind === "change") {
      await shipSchema();
      const pull = pullProgress(item);
      await sql`update ship_pulls set state=${pull.state},head=${pull.head},merged=coalesce(${pull.merged},merged),updated_at=now()
        where installation=${installation} and repository=${repository} and number=${pull.number}`;
    }
  });
  return json(res, { received: true });
}
const tendCmd = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("connect"),
    installation: z.number().int().positive().safe(),
    repository: z.number().int().positive().safe(),
  }),
  z.object({ op: z.literal("ack"), version: z.number().int() }),
  z.object({ op: z.literal("target"), url: z.string().max(2000).nullable() }),
  z.object({
    op: z.literal("approve"),
    version: z.number().int(),
    kind: z.enum(["promote", "retry", "rollback"]),
    change: z.string().optional(),
    projectChange: Id.optional(),
    template: z.enum(["signup", "maintenance"]).optional(),
    live: z.boolean().optional(),
  }),
  z.object({ op: z.literal("execute"), id: z.string().uuid() }),
]);

type Delivery = {
  token: string;
  /** Settles the request once; later answers are ignored. */
  settle: (result: TerminalView | Failure) => void;
  /** Marks the diff's arrival: from then the save answers within STORE_MS. */
  storing: () => void;
  save?: {
    tenant: string;
    project: string;
    task: Stage;
    /** The artifact id this save stores under, fixed when it is dispatched. */
    id: string;
    artifact?: string;
    /** When the runner's diff arrived; the save answers within STORE_MS of it, as stored, refused or uncertain. */
    storing?: number;
    /** Finishing implement: the transition is recorded in the same write as the diff it needs. */
    finish?: {
      actor: string;
      role: string;
      cmd: RoomAction;
      room?: RoomSnapshot;
      /** The diff arrived: from then its upload, not the room request, releases the stage's claim. */
      upload?: true;
    };
  };
};
// The runner's refusals of a save, as the room shows them; any other failed save is 502.
const refusals: Record<string, number> = {
  "too-large": 413,
  empty: 422,
  "not-running": 409,
  paused: 423,
  unbound: 428,
  "unprotected-swap": 507,
  unsettled: 425,
};
// Bounds a save from the diff's arrival to its answer: upload (20 s), the write's statements (10 s each) and the
// reconciliation after a failed write all fit inside it. Past it the save answers 504 "uncertain" and frees its slot.
// ROOM_STORE_MS exists only for the end-to-end test, which shortens it to reach that answer quickly.
const STORE_MS = Number(process.env.ROOM_STORE_MS ?? 45000);
// The save each stage is storing now, by its artifact id, from dispatch until its outcome is known: a second save of
// the stage waits (425), and a save whose id is here is not yet stored or failed. Every outcome that is no longer
// pending is in the database: a save's artifact row exists exactly when it was stored.
const ReasonlessFinish = z.strictObject({
  type: z.literal("transition"),
  task: z.literal("implement"),
  state: z.literal("done"),
  note: z.string().trim().max(0),
});
const busy = new Map<string, string>();
const stageKey = (tenant: string, project: string, task: Stage) => `${tenant}/${project}/${task}`;
/**
 * A save's artifact id. The browser names each save attempt and keeps that name for a retry, so the id is derived
 * from it, the stage and the action: a retry of the same action finds its own earlier result and no other action's.
 */
function saveArtifact(tenant: string, project: string, task: Stage, kind: "save" | "finish", name?: string) {
  if (!name) return randomUUID();
  const h = createHash("sha256").update(`${tenant}/${project}/${task}/${kind}/${name}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const delivery = new Map<string, Delivery>(),
  pending: string[] = [];
let runnerSeen = 0;
function paired(t: string, p: string) {
  return (
    t === process.env.RUNNER_TENANT &&
    p === process.env.RUNNER_PROJECT &&
    (process.env.RUNNER_PAIR_KEY?.length ?? 0) >= 32
  );
}
function runnerAuth(req: IncomingMessage) {
  const expected = Buffer.from("Bearer " + process.env.RUNNER_PAIR_KEY),
    got = Buffer.from(req.headers.authorization ?? "");
  return expected.length === got.length && timingSafeEqual(expected, got);
}
async function sendTerminal(
  tenant: string,
  project: string,
  task: Stage,
  actor: string,
  role: string,
  operation: TerminalOp,
  finish?: NonNullable<Delivery["save"]>["finish"],
) {
  // Claimed before the first await, so of two saves of one stage sent together only one is dispatched.
  const key = stageKey(tenant, project, task);
  if (operation.op === "save") {
    if (busy.has(key)) throw new Failure(425);
    busy.set(key, operation.save!);
    // The one replay check, under the claim and before dispatch or any check of the runner: no attempt of this save
    // can commit between the check and the send, so a save already stored, with its diff or as a finish without
    // one, is answered with that result and never sent again, whether the runner is offline or would refuse it now.
    // A finish's claim stays with its room request, which releases it once it has answered.
    const release = () => !finish && busy.get(key) === operation.save && busy.delete(key);
    const committed = await committedDiff(tenant, project, operation.save!);
    if (committed !== false) {
      release();
      if (committed === undefined) throw new Failure(504, "uncertain");
      return TerminalView.parse({ state: "running", output: "" });
    }
    if (!paired(tenant, project) || Date.now() - runnerSeen > 5000 || delivery.size >= 32) {
      release();
      throw new Failure(delivery.size >= 32 ? 429 : 503);
    }
  }
  if (!paired(tenant, project) || Date.now() - runnerSeen > 5000)
    throw new Failure(503);
  if (delivery.size >= 32) throw new Failure(429);
  const id = randomUUID();
  const token = await new SignJWT({ tenant, project, task, role, operation })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(actor)
    .setAudience("room-runner")
    .setJti(id)
    .setIssuedAt()
    .setExpirationTime("15s")
    .sign(Buffer.from(process.env.RUNNER_PAIR_KEY!));
  return new Promise<TerminalView>((resolve, reject) => {
    const expire = () => {
      // A diff being stored settles the save itself while its store can still answer; past STORE_MS the outcome is
      // reported as uncertain, never as stored or failed, and the slot is freed.
      const storing = delivery.get(id)?.save?.storing;
      if (storing && Date.now() - storing < STORE_MS) return void (timer = setTimeout(expire, STORE_MS - (Date.now() - storing)));
      // A save whose diff never arrived stores nothing: the diff route refuses a job that is gone.
      if (operation.op === "save" && !storing) busy.delete(key);
      delivery.delete(id);
      const i = pending.indexOf(id);
      if (i >= 0) pending.splice(i, 1);
      settled = true;
      reject(new Failure(504, storing ? "uncertain" : undefined));
    };
    let timer = setTimeout(expire, 15000),
      settled = false;
    delivery.set(id, {
      token,
      settle: (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (result instanceof Failure) reject(result);
        else resolve(result);
      },
      storing: () => {
        if (settled) return;
        clearTimeout(timer);
        timer = setTimeout(expire, STORE_MS);
      },
      save: operation.op === "save" ? { tenant, project, task, id: operation.save!, finish } : undefined,
    });
    pending.push(id);
  });
}
let schema: Promise<unknown> | undefined;
async function roomSchema() {
  await (schema ??= Promise.resolve(
    db`create table if not exists project_rooms(tenant_id uuid not null,project_id uuid not null,snapshot jsonb not null,primary key(tenant_id,project_id),foreign key(tenant_id,project_id) references projects(tenant_id,id) on delete cascade)`,
  ).catch((e) => {
    schema = undefined;
    throw e;
  }));
}
async function roomCommand(
  sql: postgres.TransactionSql,
  tenant: string,
  project: string,
  actor: string,
  role: string,
  c: RoomAction,
  room: RoomSnapshot,
) {
  if (role === "viewer") throw new Failure(403);
  if (room.messages.length >= 2000) throw new Failure(429);
  if (c.type === "bind") {
    if (!["owner", "operator"].includes(role)) throw new Failure(403);
    const [change] =
      await sql`select title from changes where tenant_id=${tenant} and project_id=${project} and id=${c.change}`;
    if (!change) throw new Failure(404);
    room.change = c.change;
    const brief = room.tasks.find((t) => t.id === "brief")!;
    room.messages.push({
      id: randomUUID(),
      task: "brief",
      channel: "build",
      actor,
      actorKind: "user",
      depth: 0,
      remaining: 0,
      cancelled: false,
      recipient: brief.assignee,
      text: "Selected change for new runs: " + change.title,
    });
    return;
  }
  if (c.type === "cancel") {
    const root = room.messages.find((m) => m.id === c.id);
    if (!root) throw new Failure(404);
    if (root.actor !== actor && !["owner", "operator"].includes(role))
      throw new Failure(403);
    const cancelled = new Set([root.id]);
    for (const m of room.messages) {
      if (cancelled.has(m.id) || (m.parent && cancelled.has(m.parent))) {
        m.cancelled = true;
        cancelled.add(m.id);
      }
    }
    return;
  }
  const task = room.tasks.find((t) => t.id === c.task)!;
  const base = {
    id: randomUUID(),
    task: c.task,
    channel:
      c.task === "review" || c.task === "check"
        ? ("review" as const)
        : ("build" as const),
    actor,
    actorKind: role === "agent" ? ("agent" as const) : ("user" as const),
    depth: 0,
    remaining: 0,
    cancelled: false,
    recipient: task.assignee,
  };
  if (c.type === "message") {
    const parent = c.parent
      ? room.messages.find((m) => m.id === c.parent)
      : undefined;
    if (
      role === "agent" &&
      room.messages.some(
        (m) =>
          m.actorKind === "agent" &&
          m.actor === actor &&
          m.parent === c.parent &&
          m.task === c.task &&
          m.text === c.text &&
          m.attachment === c.attachment &&
          m.evidence?.content === c.evidence?.content &&
          m.evidence?.name === c.evidence?.name,
      )
    )
      return;
    if (
      c.parent &&
      (!parent ||
        parent.cancelled ||
        parent.recipient !== actor ||
        parent.remaining < 1)
    )
      throw new Failure(409);
    if (parent?.recipient.startsWith("agent:") && role !== "agent")
      throw new Failure(403);
    if (c.attachment) {
      const [a] =
        await sql`select id from artifacts where tenant_id=${tenant} and project_id=${project} and id=${c.attachment} and expires_at>now() for share`;
      if (!a) throw new Failure(404);
    }
    const depth = parent ? parent.depth + 1 : 0;
    const remaining = parent
      ? Math.min(parent.remaining - 1, c.budget)
      : c.budget;
    if (parent) parent.remaining -= 1 + remaining;
    const recipient = depth >= 4 || remaining === 0 ? "human" : c.recipient;
    room.messages.push({
      ...base,
      depth,
      remaining: recipient === "human" ? 0 : remaining,
      recipient,
      text: c.text,
      parent: c.parent,
      attachment: c.attachment,
      // A saved diff keeps its change wherever it is attached again, so review checks it the same way.
      diff: c.attachment ? room.messages.find((m) => m.attachment === c.attachment && m.diff)?.diff : undefined,
      evidence: c.evidence
        ? {
            ...c.evidence,
            sha256: createHash("sha256")
              .update(c.evidence.content)
              .digest("hex"),
          }
        : undefined,
    });
    return;
  }
  if (role === "reviewer" && (task.id !== "review" || c.type === "assign"))
    throw new Failure(403);
  if (c.type === "assign") {
    task.assignee = c.recipient;
    room.messages.push({
      ...base,
      recipient: c.recipient,
      text: "Assigned to " + c.recipient,
    });
    return;
  }
  if (
    ["done", "working"].includes(c.state) &&
    task.depends.some(
      (d) => room.tasks.find((t) => t.id === d)?.state !== "done",
    )
  )
    throw new Failure(409);
  if (
    c.state === "done" &&
    task.id === "review" &&
    !room.messages.some(
      (m) =>
        m.task === "review" &&
        !m.cancelled &&
        // A saved diff counts only for the change the room works on now.
        (m.diff ? m.diff.change === room.change : m.attachment || m.evidence),
    )
  )
    throw new Failure(409);
  task.state = c.state;
  if (c.state !== "done")
    for (const next of room.tasks.slice(room.tasks.indexOf(task) + 1))
      next.state = "ready";
  room.messages.push({ ...base, text: c.state + ": " + c.note });
}
const env = process.env,
  linkOrigin = publicLinkOrigin(),
  publicPort = env.PUBLIC_LISTEN_PORT ? z.coerce.number().int().min(1).max(65535).refine((port) => port !== Number(env.PORT ?? 8080)).parse(env.PUBLIC_LISTEN_PORT) : undefined,
  db = postgres(env.DATABASE_URL!),
  issuer = env.OIDC_ISSUER!,
  keys = createRemoteJWKSet(new URL(env.OIDC_JWKS!));
const s3 = new S3Client({
  endpoint: env.S3_ENDPOINT,
  region: "us-east-1",
  forcePathStyle: true,
});
/** Where visit links, receipt URLs, held places and installed copies' reports point, and the only origin a visit form accepts (PR-13); sign-in stays on PUBLIC_ORIGIN. */
function publicLinkOrigin() {
  const raw = process.env.PUBLIC_LINK_ORIGIN;
  if (!raw) return process.env.PUBLIC_ORIGIN;
  // The end-to-end contract runs with a loopback stand-in in place of a public HTTPS domain, as campaign links do.
  const url = (process.env.GROW_LOCAL_STUB_ORIGIN ? localStubUrl : httpsUrl)(raw);
  if (url.href !== url.origin + "/") throw Error("PUBLIC_LINK_ORIGIN must be an origin without a path, query or fragment");
  return url.origin;
}
/** The only requests the public listener answers (PR-13, PR-17, PR-18, ADR 0005); everything else there is not found. */
function publicPath(method: string | undefined, path: string) {
  return (
    (method === "POST" && path === "/hooks/github") ||
    ((method === "GET" || method === "POST") && /^\/visit\/[^/]+$/.test(path)) ||
    (method === "GET" && /^\/r\/[^/]+(\/image\.png)?$/.test(path)) ||
    (method === "POST" && /^\/hold\/[^/]+$/.test(path)) ||
    ((method === "GET" || method === "POST") && /^\/place\/[^/]+$/.test(path)) ||
    (method === "POST" && /^\/installed\/[^/]+$/.test(path))
  );
}
class Failure extends Error {
  status: number;
  /** The runner's refusal reason, when it gave one. */
  reason?: string;
  constructor(status: number, reason?: string) {
    super();
    this.status = status;
    this.reason = reason;
  }
}
const deny = (status: number): never => {
  throw new Failure(status);
};
function json(res: ServerResponse, data: unknown) {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(data));
}
async function body(req: IncomingMessage) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > (req.url?.endsWith("/runner/ack") ? 110000 : 4096)) deny(413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    deny(400);
  }
}
async function rawBody(req: IncomingMessage, limit: number) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) deny(413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
/** Stores a saved diff as an artifact of the change its run works on, as the runner holds it, and posts it to review. */
async function storeDiff(job: Pick<NonNullable<Delivery["save"]>, "tenant" | "project" | "task" | "finish">, change: string, diff: Buffer, artifact: string, base?: string) {
  const { tenant, project, task } = job;
  if (!diff.length) throw new Failure(400);
  // Each attempt uploads to its own key and the stored row names it: an attempt's upload that lands after its caller
  // gave up, or after its key was removed, can never replace the bytes another attempt published.
  const object = `${tenant}/${project}/${artifact}/${randomUUID()}`;
  const drop = () => dropDiff(object);
  await roomSchema();
  try {
    await s3.send(new PutObjectCommand({ Bucket: "evidence", Key: object, Body: diff, ContentType: "text/x-diff" }), {
      abortSignal: AbortSignal.timeout(20000),
    });
  } catch {
    // No row names the object, so nothing was stored whether or not the upload landed.
    await drop();
    throw new Failure(502);
  }
  try {
  await db.begin(async (sql) => {
    // First, so the project lock and snapshot read are bounded too and the save answers within STORE_MS.
    await sql`set local statement_timeout = 10000`;
    await sql`select id from projects where tenant_id=${tenant} and id=${project} for update`;
    const [row] =
      await sql`select snapshot from project_rooms where tenant_id=${tenant} and project_id=${project}`;
    if (!row) throw new Failure(409);
    const room = RoomSnapshot.parse(row.snapshot);
    const [bound] =
      await sql`select title from changes where tenant_id=${tenant} and project_id=${project} and id=${change}`;
    if (!bound) throw new Failure(409);
    if (room.messages.length >= 2000) throw new Failure(429);
    await sql`insert into artifacts(tenant_id,project_id,id,subject_id,object) values (${tenant},${project},${artifact},${change},${object})`;
    room.messages.push({
      id: randomUUID(),
      task: "review",
      channel: "review",
      actor: "agent:" + task,
      actorKind: "agent",
      depth: 0,
      remaining: 0,
      cancelled: false,
      recipient: "human",
      text: `Saved work from ${task} for ${bound.title}: a diff of ${diff.length} bytes.`,
      attachment: artifact,
      // The hash names these exact bytes, so a person approves what they read; base is where Ship it applies them.
      diff: { change, bytes: diff.length, sha256: createHash("sha256").update(diff).digest("hex"), base },
    });
    if (job.finish) await roomCommand(sql, tenant, project, job.finish.actor, job.finish.role, job.finish.cmd, room);
    await sql`update project_rooms set snapshot=${sql.json(JSON.parse(JSON.stringify(room)))} where tenant_id=${tenant} and project_id=${project}`;
    if (job.finish) job.finish.room = room;
  });
  } catch (e) {
    // A refusal thrown inside the write never reached its commit; any other failure may hide a committed write.
    const committed = e instanceof Failure ? false : await committedDiff(tenant, project, artifact);
    if (committed) return artifact;
    // Unknown: the object stays, since deleting it could break a committed write the room shows.
    if (committed === undefined) throw new Failure(504, "uncertain");
    await drop();
    throw e instanceof Failure ? e : new Failure(502);
  }
  return artifact;
}
/**
 * Whether a diff's write committed, read under the project lock the write takes: the write either holds that lock
 * still, and the read waits for it to end, or it has committed or rolled back. Undefined when the read fails.
 */
function committedDiff(tenant: string, project: string, artifact: string) {
  return db
    .begin(async (sql) => {
      await sql`set local statement_timeout = 10000`;
      await sql`select id from projects where tenant_id=${tenant} and id=${project} for update`;
      // A finish that needed no diff records its id in the room instead of an artifact.
      return (
        (
          await sql`select 1 from artifacts where tenant_id=${tenant} and project_id=${project} and id=${artifact}
            union all select 1 from project_rooms where tenant_id=${tenant} and project_id=${project} and snapshot->'finishes' ? ${artifact}`
        ).length > 0
      );
    })
    .catch(() => undefined);
}
function dropDiff(object: string) {
  return s3
    .send(new DeleteObjectCommand({ Bucket: "evidence", Key: object }), { abortSignal: AbortSignal.timeout(5000) })
    .catch(() => {});
}
/** The room as stored, read without the project lock and bounded; null when that read fails. */
function committedRoom(tenant: string, project: string) {
  return db
    .begin(async (sql) => {
      await sql`set local statement_timeout = 5000`;
      const [row] = await sql`select snapshot from project_rooms where tenant_id=${tenant} and project_id=${project}`;
      return row ? RoomSnapshot.parse(row.snapshot) : null;
    })
    .catch(() => null);
}
/** The room's selected change, which a run takes when it starts or first saves; a client never names it. */
async function roomChange(tenant: string, project: string) {
  await roomSchema();
  const [row] =
    await db`select snapshot from project_rooms where tenant_id=${tenant} and project_id=${project}`;
  return row ? RoomSnapshot.parse(row.snapshot).change : undefined;
}
/**
 * The engine of the paired project. Its steps wait in stepQueue until the runner's poll says it has a free slot, so the
 * runner's slots bound how many run at once across every change.
 */
type Waiting = { job: StepJob; ok: (r: StepResult) => void; fail: (e: Error) => void };
const stepQueue: Waiting[] = [],
  stepsOut = new Map<string, Waiting & { timer: NodeJS.Timeout }>();
let runnerHead: string | undefined;
let engine: RunEngine | undefined;
let runs: RunStore | undefined;
/** The engine's records of one project; the last project's store is kept, since each one checks its tables once. */
function runStore(tenant: string, project: string) {
  return runs?.tenant === tenant && runs.project === project ? runs : (runs = new RunStore(db, tenant, project));
}
let removalsAt = 0,
  removalsBusy = false,
  /** The commits merged changes on loan landed as, whose removal the runner's commit has not tested yet. */
  mergesAsked: string[] = [];
/**
 * Tests the removals of the paired project's merged changes on loan against the runner's commit, one at a time, so they
 * never crowd out the runs that build changes. Every commit the runner moves to is tested once for each change; when
 * several merges land between two tests, the newest commit stands for them all. holds are the merges that commit contains.
 */
async function keepRemovals(tenant: string, project: string, head: string, holds: string[]) {
  if (removalsBusy || Date.now() - removalsAt < 2000) return;
  removalsBusy = true;
  try {
    await shipSchema();
    const store = runStore(tenant, project),
      checks = await store.removals();
    const loans = await db`select p.change,p.actor,p.artifact,p.sha256,p.base,p.merged from ship_pulls p
      join timeline t on (t.tenant_id,t.project_id,t.subject_id)=(p.tenant,p.project,p.change)
      where p.tenant=${tenant} and p.project=${project} and p.state='merged' and p.merged is not null and t.body ? 'loan' order by p.approved_at`;
    const due = loans.filter((l) => !checks.get(l.change)?.some((r) => r.state === "gone" || r.head === head));
    mergesAsked = due.slice(0, 32).map((l) => l.merged);
    const next = due.find((l) => holds.includes(l.merged));
    if (!next || (await store.removalRunning())) return;
    const passed = checks.get(next.change)?.findLast((r) => r.state === "passed" && r.feature === next.sha256);
    if (!passed) return;
    const { agents } = z.object({ agents: RoleAgents }).parse((await store.events(passed.run))[0]!.data);
    const feature = await storedDiff(tenant, project, next.artifact);
    await projectEngine(tenant, project).startRemoval(
      next.change, agents, next.actor, head, next.sha256,
      passed.head ? { artifact: passed.artifact!, sha256: passed.sha256!, bytes: (await storedDiff(tenant, project, passed.artifact!)).length } : { artifact: next.artifact, sha256: next.sha256, bytes: feature.length },
      passed.head ? { mode: "refit", from: passed.head } : { mode: "undo", from: next.base },
    );
  } catch (e) {
    // The change's own run is still open; the next poll tries again.
    if (!(e instanceof ActiveRun)) throw e;
  } finally {
    removalsBusy = false;
    removalsAt = Date.now();
  }
}
async function storedDiff(tenant: string, project: string, artifact: string) {
  const [row] = await db`select object from artifacts where tenant_id=${tenant} and project_id=${project} and id=${artifact}`;
  if (!row) throw Error("The run's saved diff is gone");
  const obj = await s3.send(new GetObjectCommand({ Bucket: "evidence", Key: row.object ?? `${tenant}/${project}/${artifact}` }));
  return Buffer.from(await obj.Body!.transformToByteArray());
}
/** Stores a removal without a room message, kept 30 days past the change's due date so it is there to be used. */
async function storeRemoval(tenant: string, project: string, change: string, diff: Buffer) {
  const artifact = randomUUID(),
    object = `${tenant}/${project}/${artifact}/${randomUUID()}`;
  await s3.send(new PutObjectCommand({ Bucket: "evidence", Key: object, Body: diff, ContentType: "text/x-diff" }), { abortSignal: AbortSignal.timeout(20000) });
  await db`insert into artifacts(tenant_id,project_id,id,subject_id,object,expires_at)
    select ${tenant},${project},${artifact},${change},${object},greatest(now(),(body#>>'{loan,due}')::date)+interval '30 days'
    from timeline where tenant_id=${tenant} and project_id=${project} and subject_id=${change}`;
  return artifact;
}
/** Tells the room's review thread when a removal stops working, once until it works again. */
async function removalChecked(tenant: string, project: string, change: string, check: Omit<RemovalCheck, "at">) {
  if (check.state !== "failed") return;
  const earlier = (await runStore(tenant, project).removals()).get(change)?.filter((r) => r.run !== check.run && r.feature === check.feature).at(-1);
  if (earlier?.state === "failed") return;
  await roomSchema();
  await db.begin(async (sql) => {
    await sql`select id from projects where tenant_id=${tenant} and id=${project} for update`;
    const [row] = await sql`select snapshot from project_rooms where tenant_id=${tenant} and project_id=${project}`;
    const [named] = await sql`select title from changes where tenant_id=${tenant} and project_id=${project} and id=${change}`;
    const room = row ? RoomSnapshot.parse(row.snapshot) : newRoom("human");
    if (!named || room.messages.length >= 2000) return;
    room.messages.push({
      id: randomUUID(), task: "review", channel: "review", actor: "agent:check", actorKind: "agent", depth: 0, remaining: 0, cancelled: false, recipient: "human",
      text: `${check.head ? `${named.title} can no longer be taken out cleanly at ${check.head.slice(0, 7)}` : `${named.title} cannot ship on loan: its removal did not pass`}: ${check.reason ?? "no reason given"}`.slice(0, 1000),
    });
    await sql`insert into project_rooms values(${tenant},${project},${sql.json(JSON.parse(JSON.stringify(room)))}) on conflict(tenant_id,project_id) do update set snapshot=excluded.snapshot`;
  });
}
function dispatchStep(job: StepJob, signal: AbortSignal) {
  return new Promise<StepResult>((ok, fail) => {
    const waiting: Waiting = { job, ok, fail };
    stepQueue.push(waiting);
    signal.addEventListener(
      "abort",
      () => {
        const i = stepQueue.indexOf(waiting);
        if (i >= 0) stepQueue.splice(i, 1);
        fail(Error("Run stopped"));
      },
      { once: true },
    );
  });
}
/** Hands the runner as many waiting steps as it has free slots; one it never answers fails after its own time. */
function takeSteps(slots: number) {
  const taken = stepQueue.splice(0, Math.max(0, Math.min(slots, 4)));
  for (const w of taken) {
    const timer = setTimeout(() => {
      stepsOut.delete(w.job.id);
      w.fail(Error("The runner did not answer the step"));
    }, w.job.timeoutMs + 120000);
    stepsOut.set(w.job.id, { ...w, timer });
  }
  return taken.map((w) => w.job);
}
/** Writes one relay message into the project room as roomCommand checks it, and answers it as stored. */
async function relayMessage(tenant: string, project: string, actor: string, role: string, cmd: Extract<RoomAction, { type: "message" }>) {
  await roomSchema();
  return db.begin(async (sql) => {
    await sql`select id from projects where tenant_id=${tenant} and id=${project} for update`;
    const [row] = await sql`select snapshot from project_rooms where tenant_id=${tenant} and project_id=${project}`;
    const room = row ? RoomSnapshot.parse(row.snapshot) : newRoom("human");
    const before = room.messages.length;
    await roomCommand(sql, tenant, project, actor, role, cmd, room);
    await sql`insert into project_rooms values(${tenant},${project},${sql.json(JSON.parse(JSON.stringify(room)))}) on conflict(tenant_id,project_id) do update set snapshot=excluded.snapshot`;
    // The relay drops an agent's exact repeat; then the earlier copy is the message.
    const message = room.messages.length > before ? room.messages.at(-1)! : room.messages.find((m) => m.parent === cmd.parent && m.actor === actor && m.text === cmd.text && m.task === cmd.task)!;
    return { id: message.id, recipient: message.recipient };
  });
}
function projectEngine(tenant: string, project: string) {
  return (engine ??= new RunEngine({
    store: runStore(tenant, project),
    dispatch: dispatchStep,
    relay: {
      open: async (change, actor, to, text) =>
        (await relayMessage(tenant, project, actor, "operator", { type: "message", task: stageOf(to), recipient: "agent:" + stageOf(to), text, budget: 8 })).id,
      async send(from, parent, targets, text) {
        const room = await committedRoom(tenant, project);
        const remaining = room?.messages.find((m) => m.id === parent)?.remaining ?? 0,
          agents = targets.filter((t) => t !== "human").length;
        // Each agent target gets an equal share of what the parent has left after one hop per target; a person needs none.
        const share = agents > 1 ? Math.floor((remaining - agents) / agents) : remaining - 1;
        const sent = [];
        for (const target of targets)
          sent.push(
            await relayMessage(tenant, project, "agent:" + stageOf(from), "agent", {
              type: "message",
              task: target === "human" ? stageOf(from) : stageOf(target),
              recipient: target === "human" ? "human" : "agent:" + stageOf(target),
              text,
              parent,
              budget: target === "human" ? 0 : Math.max(0, Math.min(8, share)),
            }),
          );
        return sent;
      },
    },
    async saveDiff(change, diff, base, removal) {
      const artifact = removal ? await storeRemoval(tenant, project, change, diff) : await storeDiff({ tenant, project, task: "implement" }, change, diff, randomUUID(), base);
      return { artifact, sha256: createHash("sha256").update(diff).digest("hex"), bytes: diff.length };
    },
    readDiff: (artifact) => storedDiff(tenant, project, artifact),
    removalChecked: (change, check) => removalChecked(tenant, project, change, check),
    async title(change) {
      // A change proposed from an incident carries Tend's evidence brief to the planner beside its title.
      const [row] = await db`select c.title,t.body->>'brief' as brief from changes c
        join timeline t on (t.tenant_id,t.project_id,t.subject_id)=(c.tenant_id,c.project_id,c.id)
        where c.tenant_id=${tenant} and c.project_id=${project} and c.id=${change}`;
      return row ? (row.brief ? `${row.title}\n${row.brief}` : row.title) : "an unknown change";
    },
    // ENGINE_STEP_MS exists only for the end-to-end test, which waits for steps that never answer.
    stepMs: env.ENGINE_STEP_MS ? Number(env.ENGINE_STEP_MS) : undefined,
  }));
}
const EngineStart = z.strictObject({ change: Id, agents: RoleAgents });
const EngineDecision = z.strictObject({ decision: z.enum(["approve", "reject"]) });
const flows = new Map<string, { verifier: string; expires: number }>();
function cookie(req: IncomingMessage, name: string) {
  return req.headers.cookie
    ?.split("; ")
    .find((s) => s.startsWith(name + "="))
    ?.slice(name.length + 1);
}
function setCookie(name: string, value: string, ttl: number) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttl}${env.PUBLIC_ORIGIN?.startsWith("https:") ? "; Secure" : ""}`;
}
async function verify(token: string) {
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer,
      audience: "project-api",
      algorithms: ["RS256"],
      requiredClaims: ["sub", "exp"],
    });
    if (payload.azp === 'loop-phone') throw new Failure(401);
    return payload.sub!;
  } catch {
    throw new Failure(401);
  }
}
async function identity(req: IncomingMessage, res: ServerResponse, url: URL) {
  const redirect_uri = env.PUBLIC_ORIGIN + "/callback",
    client_id = "loop-console";
  if (url.pathname === "/login") {
    const state = randomBytes(32).toString("base64url"),
      verifier = randomBytes(32).toString("base64url");
    for (const [key, f] of flows) if (f.expires < Date.now()) flows.delete(key);
    if (flows.size >= 1000) deny(429);
    flows.set(state, { verifier, expires: Date.now() + 300000 });
    const params = new URLSearchParams({
      response_type: "code",
      scope: "openid",
      client_id,
      redirect_uri,
      state,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    res.writeHead(302, {
      location: env.OIDC_AUTHORIZE + "?" + params,
      "set-cookie": setCookie("state", state, 300),
    });
    res.end();
    return;
  }
  const state = url.searchParams.get("state") ?? "",
    flow = flows.get(state);
  if (!flow || flow.expires < Date.now() || cookie(req, "state") !== state)
    throw new Failure(401);
  flows.delete(state);
  const response = await fetch(env.OIDC_TOKEN!, {
    method: "POST",
    body: new URLSearchParams({
      client_id,
      redirect_uri,
      grant_type: "authorization_code",
      code_verifier: flow.verifier,
      code: url.searchParams.get("code") ?? "",
    }),
  });
  if (!response.ok) deny(401);
  const { access_token } = await response.json();
  const actor = await verify(access_token);
  res.setHeader("set-cookie", [
    setCookie("session", access_token, 300),
    setCookie("state", "", 0),
  ]);
  json(res, { actor });
}
async function handle(req: IncomingMessage, res: ServerResponse, door = false) {
  try {
    res.setHeader("cache-control", "no-store");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("permissions-policy", "camera=(), geolocation=(), microphone=()");
    const url = new URL(req.url!, "http://localhost");
    if (door && !publicPath(req.method, url.pathname)) deny(404);
    if (req.method === "GET" && url.pathname === "/readyz") {
      try {
        await db`select 1`;
        return json(res, { status: "ok" });
      } catch {
        res.statusCode = 503;
        return json(res, { status: "unavailable" });
      }
    }
    if (req.method === 'POST' && url.pathname === '/hooks/entitlements') return await entitlementCallback(req,res);
    if (req.method === "GET" && ["/login", "/callback"].includes(url.pathname))
      return await identity(req, res, url);
    if (req.method === "POST" && url.pathname === "/hooks/github")
      return await githubHook(req, res);
    if (url.pathname.startsWith("/visit/"))
      return await campaignVisit(req, res, url);
    if (url.pathname.startsWith("/r/"))
      return await publicReceipt(req, res, url);
    if (url.pathname.startsWith("/hold/")) return await holdRequest(req, res, url);
    if (url.pathname.startsWith("/place/")) return await heldPlace(req, res, url);
    if (url.pathname.startsWith("/installed/")) return await installedReport(req, res, url);
    const pair = url.pathname.match(
      /^\/projects\/([^/]+)\/([^/]+)\/runner\/(poll|ack|message|diff|saved|step)$/,
    );
    if (pair && req.method === "POST") {
      if (!paired(pair[1]!, pair[2]!) || !runnerAuth(req)) deny(403);
      if (pair[3] === "poll") {
        const report = z
          .object({ roster: RunnerRoster.optional(), slots: z.number().int().min(0).max(256).optional(), head: z.string().regex(/^[a-f0-9]{40}$/).optional(), holds: z.array(z.string().regex(/^[a-f0-9]{40}$/)).max(32).optional() })
          .parse(await body(req));
        runnerRoster = report.roster ?? null;
        runnerHead = report.head;
        runnerSeen = Date.now();
        await roomSchema();
        const [row] =
          await db`select snapshot from project_rooms where tenant_id=${pair[1]} and project_id=${pair[2]}`;
        const room = row ? RoomSnapshot.parse(row.snapshot) : undefined;
        const inbox = Object.fromEntries(
          Stage.options.map((stage) => [
            stage,
            room?.messages
              .filter(
                (m) =>
                  m.recipient === `agent:${stage}` &&
                  !m.cancelled &&
                  m.remaining > 0,
              )
              .slice(-8) ?? [],
          ]),
        );
        if (report.head) void keepRemovals(pair[1]!, pair[2]!, report.head, report.holds ?? []).catch(captureException);
        const id = pending.shift();
        return json(res, {
          token: id ? delivery.get(id)?.token : undefined,
          inbox,
          steps: takeSteps(report.slots ?? 0),
          merges: mergesAsked,
        });
      }
      if (pair[3] === "diff") {
        const id = Id.parse(url.searchParams.get("job")),
          change = Id.parse(url.searchParams.get("change")),
          // A runner from before Ship it sends no base; its diffs stay reviewable but cannot ship.
          base = z.string().regex(/^[a-f0-9]{40}$/).optional().catch(undefined).parse(url.searchParams.get("base") ?? undefined);
        const entry = delivery.get(id),
          job = entry?.save;
        if (!entry || !job || job.artifact || job.tenant !== pair[1] || job.project !== pair[2]) throw new Failure(409);
        job.artifact = "storing";
        job.storing = Date.now();
        if (job.finish) job.finish.upload = true;
        entry.storing();
        const key = stageKey(job.tenant, job.project, job.task),
          artifact = job.id;
        req.setTimeout(30000, () => req.destroy());
        // Storing settles the save: the runner's answer may be lost or late, but the stored diff is what happened.
        try {
          job.artifact = await storeDiff(job, change, await rawBody(req, MAX_DIFF_BYTES), artifact, base);
          entry.settle({ state: "running", output: "" });
        } catch (e) {
          job.artifact = "failed";
          entry.settle(e instanceof Failure ? e : new Failure(502));
          throw e;
        } finally {
          // Settled either way, or unknown with the object kept: a retry of this save reads its row.
          if (busy.get(key) === artifact) busy.delete(key);
          delivery.delete(id);
        }
        return json(res, { artifact: job.artifact });
      }
      if (pair[3] === "step") {
        // A writing step's answer carries its diff, base64, so it may be larger than other runner messages.
        const result = StepResult.parse(JSON.parse((await rawBody(req, 2 * MAX_DIFF_BYTES)).toString()));
        const out = stepsOut.get(result.id);
        if (out) {
          clearTimeout(out.timer);
          stepsOut.delete(result.id);
          out.ok(result);
        }
        return json(res, { ok: true });
      }
      if (pair[3] === "saved") {
        // The runner asks after a save whose answer it lost: stored, not stored, or null while still unknown.
        const artifact = Id.parse(url.searchParams.get("artifact"));
        if ([...busy.values()].includes(artifact)) return json(res, { stored: null });
        return json(res, { stored: (await committedDiff(pair[1]!, pair[2]!, artifact)) ?? null });
      }
      if (pair[3] === "message") {
        const data = await body(req),
          source = Stage.parse(data.source),
          cmd = RoomAction.parse(data.command);
        if (cmd.type !== "message") throw new Failure(403);
        await roomSchema();
        await db.begin(async (sql) => {
          await sql`select id from projects where tenant_id=${pair[1]} and id=${pair[2]} for update`;
          const [row] =
            await sql`select snapshot from project_rooms where tenant_id=${pair[1]} and project_id=${pair[2]}`;
          if (!row) throw new Failure(409);
          const room = RoomSnapshot.parse(row.snapshot);
          if (!cmd.parent) throw new Failure(403);
          await roomCommand(
            sql,
            pair[1]!,
            pair[2]!,
            `agent:${source}`,
            "agent",
            cmd,
            room,
          );
          await sql`update project_rooms set snapshot=${sql.json(JSON.parse(JSON.stringify(room)))} where tenant_id=${pair[1]} and project_id=${pair[2]}`;
        });
        return json(res, { ok: true });
      }
      const a = await body(req);
      const id = Id.parse(a.id);
      const job = delivery.get(id);
      // Already settled by its stored diff, or expired: nothing is left to answer.
      if (!job) return json(res, { ok: true });
      if (job.save?.artifact === "storing") return json(res, { ok: true });
      const reason = typeof a.reason === "string" ? a.reason : undefined;
      // A finish's claim stays with the room request, which releases it once the transition is written or refused.
      if (job.save && !job.save.finish) {
        const key = stageKey(job.save.tenant, job.save.project, job.save.task);
        if (busy.get(key) === job.save.id) busy.delete(key);
      }
      job.settle(
        a.failed
          ? new Failure(refusals[reason ?? ""] ?? (job.save ? 502 : 409), reason)
          : TerminalView.parse(a.view),
      );
      delivery.delete(id);
      return json(res, { ok: true });
    }
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (
      !bearer &&
      req.method !== "GET" &&
      (!env.PUBLIC_ORIGIN || req.headers.origin !== env.PUBLIC_ORIGIN)
    )
      deny(403);
    const token = bearer ?? cookie(req, "session") ?? "";
    if (req.method==='GET' && url.pathname.startsWith('/.well-known/')) return phoneAssociation(url.pathname,res);
    if (url.pathname === '/phone' || /^\/projects\/[^/]+\/[^/]+\/phone$/.test(url.pathname)) return await phoneRequest(req,res,url,bearer);
    const actor = await verify(token);
    const [, root, tenant, project, route, ...tail] = url.pathname.split("/");
    if (
      root !== "projects" ||
      !Id.safeParse(tenant).success ||
      !Id.safeParse(project).success
    )
      deny(404);
    const membership = async (sql: postgres.Sql | postgres.TransactionSql) => {
      const [member] =
        await sql`select role from memberships where tenant_id=${tenant} and project_id=${project} and actor=${actor} for share`;
      if (!member) deny(404);
      return Role.parse(member.role);
    };
    if (
      route === "grow" &&
      !tail.length &&
      ["GET", "POST"].includes(req.method ?? "")
    ) {
      await membership(db);
      await growReady();
      const cmd =
        req.method === "POST" ? growCommand.parse(await body(req)) : undefined;
      return json(
        res,
        await db.begin(async (sql) => {
          const role = await membership(sql);
          if (!cmd)
            return (
              await sql`select data from grow_campaigns where tenant=${tenant} and project=${project} order by release`
            ).map((r) => r.data);
          if (
            !(
              cmd.op === "approve"
                ? ["reviewer", "owner"]
                : ["operator", "owner"]
            ).includes(role)
          )
            throw new Failure(403);
          if (cmd.op === "brief") {
            const local = env.GROW_LOCAL_STUB_ORIGIN;
            const destination = local || env.GROW_MASTODON_ORIGIN;
            if (
              tenant !== env.GROW_TENANT ||
              project !== env.GROW_PROJECT ||
              (!local && !env.GROW_RELEASE_URL) ||
              !env.GROW_TEST_ACCOUNT ||
              !destination ||
              !linkOrigin
            )
              throw new Failure(409);
            await tendSchema();
            const [row] =
              await sql`select snapshot from tend_projects where tenant=${tenant} and project=${project} for share`;
            const r = (row?.snapshot as Tend | undefined)?.active;
            if (!r || row.snapshot.incident || row.snapshot.observing) throw new Failure(409);
            const release = releaseKey(r.change, r.sha, r.digest);
            const [existing] =
              await sql`select data from grow_campaigns where tenant=${tenant} and project=${project} and release=${release}`;
            if (existing) {
              if (existing.data.change !== (r.projectChange ?? r.change)) throw new Failure(409);
              return existing.data;
            }
            const audit = await (local ? auditLocalPreview(r) : auditPage(
              env.GROW_RELEASE_URL!,
              tenant,
              project,
              releaseCommits(row.snapshot as Tend, r),
            )).catch(() => {
              throw new Failure(422);
            });
            const id = randomUUID(),
              brief = `Explain ${r.change} on ${audit.title ?? audit.url}. Cite release ${release} and the one-page audit from ${audit.at}.`;
            const c: Campaign = {
              id,
              tenant,
              project,
              release,
              change: r.projectChange ?? r.change,
              source: {change:r.change, sha:r.sha, digest:r.digest},
              destination: (local ? localStubUrl : httpsUrl)(destination).origin,
              account: env.GROW_TEST_ACCOUNT,
              link: new URL("/visit/" + id, (local ? localStubUrl : httpsUrl)(linkOrigin)).href,
              audit,
              brief,
              drafts: [
                {
                  version: 1,
                  text: audit.title ?? r.change,
                  author: actor,
                  media: [],
                },
              ],
              visits: null,
              state: "draft",
            };
            const [created] =
              await sql`insert into grow_campaigns values(${id},${tenant},${project},${release},${sql.json(JSON.parse(JSON.stringify(c)))}) on conflict(tenant,project,release) do update set release=excluded.release returning data`;
            return created.data;
          }
          const [row] =
            await sql`select data from grow_campaigns where tenant=${tenant} and project=${project} and id=${cmd.id} for update`;
          if (!row) throw new Failure(404);
          const c = row.data as Campaign;
          if (cmd.op === "share") {
            if (!linkOrigin) throw new Failure(409);
            await tendSchema();
            const [tend] =
              await sql`select snapshot from tend_projects where tenant=${tenant} and project=${project} for share`;
            const [change] =
              await sql`select title from changes where tenant_id=${tenant} and project_id=${project} and id::text=${c.change}`;
            const snapshot = tend?.snapshot as Tend | undefined;
            const title = change?.title ?? snapshot?.sources.find((x) => x.key === c.source?.change)?.title;
            try {
              if (!title) throw Error("No title");
              publishReceipt(c, snapshot, title, actor, linkOrigin);
            } catch {
              throw new Failure(409);
            }
          } else {
            try {
              if (cmd.op === "unshare") revokeReceipt(c, actor);
              else revise(c, cmd, actor);
            } catch {
              throw new Failure(409);
            }
          }
          await save(sql, c);
          return c;
        }),
      );
    }
    if (
      route === "tend" &&
      (tail.length === 0 ||
        (req.method === "GET" && tail.length === 1 && tail[0] === "preview")) &&
      ["POST", "GET"].includes(req.method ?? "")
    ) {
      await membership(db);
      await tendSchema();
      const cmd =
        req.method === "POST" ? tendCmd.parse(await body(req)) : undefined;
      // The release URL's DNS proof is checked before the transaction, so a slow resolver never holds the Tend row.
      if (cmd?.op === "target" && cmd.url !== null) {
        if ((await membership(db)) !== "owner") throw new Failure(403);
        await checkTarget(cmd.url, tenant, project, live).catch(() => {
          throw new Failure(422);
        });
      }
      const state = await db.begin(async (sql) => {
        const role = await membership(sql);
        if (cmd && !["owner", "operator"].includes(role))
          throw new Failure(403);
        if (cmd?.op === "connect") {
          if (
            role !== "owner" ||
            cmd.installation !== Number(env.TEND_INSTALLATION_ID) ||
            cmd.repository !== Number(env.TEND_REPOSITORY_ID) ||
            tenant !== env.TEND_TENANT ||
            project !== env.TEND_PROJECT
          )
            throw new Failure(403);
          await sql`insert into tend_projects values(${tenant},${project},${cmd.installation},${cmd.repository},${sql.json(initial())}) on conflict do nothing`;
        }
        const [row] =
          await sql`select snapshot from tend_projects where tenant=${tenant} and project=${project} for update`;
        if (cmd?.op === "target" && role !== "owner") throw new Failure(403);
        if (!row) {
          if (cmd?.op === "target") throw new Failure(409);
          return null;
        }
        const s = row.snapshot as Tend;
        try {
          if (cmd?.op === "approve") {
            approve(
              s,
              role,
              actor,
              cmd.version,
              advise(s, cmd.kind, cmd.change, cmd.template, cmd.live === true),
            );
            if (cmd.projectChange !== undefined) {
              if (cmd.kind !== 'promote') throw Error('Link only on promotion');
              const [created] = await sql`select t.id from timeline t join receipts r on r.event_id=t.id where t.tenant_id=${tenant} and t.project_id=${project} and t.subject_id=${cmd.projectChange}`;
              if (!created) throw Error('Project change not delivered');
              s.approval!.action.release.projectChange = cmd.projectChange;
            }
          } else if (cmd?.op === "execute") {
            await execute(s, cmd.id, actor, async (r) => {
              const response = await localPreview(r);
              await response.body?.cancel();
              return response.status;
            }, liveWindow);
          } else if (cmd?.op === "target") {
            setTarget(s, actor, cmd.url === null ? null : new URL(cmd.url).href);
          } else if (cmd?.op === "ack") {
            if (!s.incident || cmd.version !== s.version) throw Error();
            s.acknowledged = true;
            audit(s, actor, "Incident acknowledged");
          }
        } catch {
          throw new Failure(409);
        }
        if (cmd)
          await sql`update tend_projects set snapshot=${sql.json(JSON.parse(JSON.stringify(s)))} where tenant=${tenant} and project=${project}`;
        return s;
      });
      if (tail.length) {
        if (!state?.active || req.method !== "GET") throw new Failure(404);
        const upstream = await localPreview(state.active);
        res
          .writeHead(upstream.status, {
            "content-type": "text/plain",
            "x-content-type-options": "nosniff",
          })
          .end(await upstream.text());
        return;
      }
      return json(res, state);
    }
    // Scheduled checks on the active release. Their results are evidence for the Tend lane: nothing here or in the
    // worker that records them promotes, rolls back or deploys.
    if (route === "monitors" && !tail.length && ["GET", "POST"].includes(req.method ?? "")) {
      const role = await membership(db);
      await monitorSchema(db);
      const scope = { tenant, project };
      if (req.method === "GET") return json(res, await listMonitors(db, scope));
      if (role !== "owner" && role !== "operator") deny(403);
      const cmd = MonitorCommand.parse(await body(req));
      if (cmd.op === "cancel") {
        if (!(await cancelMonitor(db, scope, cmd.id))) deny(404);
        return json(res, { id: cmd.id, cancelled: true });
      }
      await tendSchema();
      if (cmd.op === "answer") {
        await db.begin(async (sql) => {
          const [row] = await sql`select snapshot from tend_projects where tenant=${tenant} and project=${project} for update`;
          const plan = row && (await answerSignal(sql, scope, cmd.id, cmd.seen, actor));
          if (plan?.check.kind !== "signal") throw new Failure(404);
          if (!cmd.seen) return;
          const s = row.snapshot as Tend;
          recordSignal(s, actor, plan.release, plan.check.signal, plan.check.failure);
          await sql`update tend_projects set snapshot=${sql.json(JSON.parse(JSON.stringify(s)))} where tenant=${tenant} and project=${project}`;
        });
        return json(res, { id: cmd.id, seen: cmd.seen });
      }
      const [row] = await db`select snapshot from tend_projects where tenant=${tenant} and project=${project}`;
      const active = (row?.snapshot as Tend | undefined)?.active;
      if (!active) throw new Failure(409, "no-active-release");
      const plan = monitorPlan.parse({
        release: active.sha,
        check: cmd.check.kind === "preview" ? { kind: "preview", template: active.template } : cmd.check,
        intervalSeconds: cmd.every === "nightly" ? 86400 : cmd.every,
      });
      const id = await scheduleMonitor(db, scope, plan, cmd.every === "nightly" ? nextNight() : undefined);
      return json(res, { id });
    }
    if (
      route === "room" &&
      !tail.length &&
      ["GET", "POST"].includes(req.method ?? "")
    ) {
      const authenticated = await membership(db);
      await roomSchema();
      const raw = req.method === "POST" ? await body(req) : undefined;
      const retried = url.searchParams.get("save");
      // A retried finish sent without its reason, as when the browser no longer holds it, replays the finish stored
      // under its save name; with none stored it asks for the reason rather than finishing without one.
      if (retried && ReasonlessFinish.safeParse(raw).success) {
        const role = await membership(db);
        if (!["owner", "operator"].includes(role)) deny(403);
        const artifact = saveArtifact(tenant, project, "implement", "finish", retried);
        if (busy.get(stageKey(tenant, project, "implement")) === artifact) throw new Failure(425);
        const committed = await committedDiff(tenant, project, artifact);
        if (committed === undefined) throw new Failure(504, "uncertain");
        if (!committed) throw new Failure(422, "reason");
        const online = paired(tenant, project) && Date.now() - runnerSeen < 5000;
        return json(res, { room: await committedRoom(tenant, project), role, actor, online, roster: online ? runnerRoster : null });
      }
      const cmd = raw === undefined ? undefined : RoomAction.parse(raw);
      let finished = false,
        named: string | undefined,
        claimed: string | undefined;
      // The role this request signed in with, so every answer of a finish, a reconciled one included, carries it.
      const finish: NonNullable<Delivery["save"]>["finish"] = cmd && { actor, role: authenticated, cmd };
      try {
        const finishing = cmd?.type === "transition" && cmd.task === "implement" && cmd.state === "done";
        // A named finish is settled by its save name whether or not a runner is paired now, so its retry never
        // finishes twice.
        if (finishing && url.searchParams.get("save"))
          named = saveArtifact(tenant, project, "implement", "finish", url.searchParams.get("save")!);
        if (finishing && paired(tenant, project)) {
          // Finishing implement keeps its session's work: the runner saves it, and the diff and the transition are
          // recorded in one write. Only a confirmed absent session or an empty diff finishes without one; an offline
          // runner, a refused save or a refused transition stops it.
          const role = await membership(db);
          finish!.role = role;
          const artifact = saveArtifact(tenant, project, "implement", "finish", url.searchParams.get("save") ?? undefined);
          if (["owner", "operator"].includes(role)) {
            // The stage's claim is taken when the save is sent and, for a finish, held until its transition is written
            // too, so a finish recorded without a diff cannot overlap another attempt of the same save.
            const change = await roomChange(tenant, project);
            // Read with no await before the send, which claims synchronously: the claim found free here is this request's.
            const held = busy.has(stageKey(tenant, project, "implement"));
            const sent = sendTerminal(tenant, project, "implement", actor, role, { op: "save", change, save: artifact }, finish);
            if (!held && busy.get(stageKey(tenant, project, "implement")) === artifact) claimed = artifact;
            finished = await sent.then(
              () => true,
              (e) => {
                if (e instanceof Failure && (e.reason === "not-running" || e.reason === "empty")) return false;
                throw e;
              },
            );
          }
        }
        const online = paired(tenant, project) && Date.now() - runnerSeen < 5000;
        // A finish has committed its diff and transition: it answers with the room it wrote, or a bounded read of a
        // retried finish's room, never a failure for work that was done.
        const answer = async () =>
          json(res, {
            room: finish?.room ?? (await committedRoom(tenant, project)),
            role: finish!.role,
            actor,
            online,
            roster: online ? runnerRoster : null,
          });
        if (finished) return await answer();
        const result = await db
          .begin(async (sql) => {
            // First, so a finish written without a diff answers within the same bound as one written with it.
            await sql`set local statement_timeout = 10000`;
            const role = await membership(sql);
            if (cmd) await sql`select id from projects where tenant_id=${tenant} and id=${project} for update`;
            const [row] =
              await sql`select snapshot from project_rooms where tenant_id=${tenant} and project_id=${project}`;
            const room = row ? RoomSnapshot.parse(row.snapshot) : newRoom("human");
            // A finish is recorded under its save id, with its diff or, without one, in the room, so a retry of it is
            // answered without finishing again, whichever way the earlier attempt finished.
            const done =
              named &&
              (room.finishes?.includes(named) ||
                (await sql`select 1 from artifacts where tenant_id=${tenant} and project_id=${project} and id=${named}`).length);
            if (cmd && !done) {
              await roomCommand(sql, tenant, project, actor, role, cmd, room);
              if (named) room.finishes = [...(room.finishes ?? []), named].slice(-64);
              await sql`insert into project_rooms values(${tenant},${project},${sql.json(JSON.parse(JSON.stringify(room)))}) on conflict(tenant_id,project_id) do update set snapshot=excluded.snapshot`;
            }
            return {
              room,
              role,
              actor,
              online: paired(tenant, project) && Date.now() - runnerSeen < 5000,
              roster: paired(tenant, project) && Date.now() - runnerSeen < 5000 ? runnerRoster : null,
            };
          })
          .catch(async (e) => {
            // A named finish whose write may have committed is settled by its id, as a diff-backed one is.
            const committed = named && !(e instanceof Failure) ? await committedDiff(tenant, project, named) : false;
            if (committed) return null;
            if (committed === undefined) throw new Failure(504, "uncertain");
            throw e;
          });
        if (!result) return await answer();
        return json(res, result);
      } finally {
        // The room request owns the finish's claim until its diff arrives, then the upload releases it: a refusal,
        // a finish without a diff or its write ends here, and a live upload keeps the stage claimed.
        if (claimed && !finish?.upload && busy.get(stageKey(tenant, project, "implement")) === claimed)
          busy.delete(stageKey(tenant, project, "implement"));
      }
    }
    if (route === "engine" && tail.length <= 1 && ["GET", "POST"].includes(req.method ?? "")) {
      const role = await membership(db);
      if (!paired(tenant, project)) deny(404);
      const runs = projectEngine(tenant, project);
      if (req.method === "GET" && !tail.length) return json(res, await runs.store.list());
      if (req.method === "GET") {
        const run = await runs.store.run(Id.parse(tail[0])).catch(() => deny(404));
        return json(res, { id: run.id, change: run.change, cursor: run.cursor, events: await runs.store.events(run.id) });
      }
      if (!["owner", "operator"].includes(role)) deny(403);
      if (tail.length) {
        const { decision } = EngineDecision.parse(await body(req));
        await runs.decide(Id.parse(tail[0]), decision, actor).catch((e) => {
          throw e instanceof Failure ? e : new Failure(409);
        });
        return json(res, { ok: true });
      }
      const start = EngineStart.parse(await body(req));
      const online = Date.now() - runnerSeen < 5000;
      if (!online || !runnerHead) deny(503);
      // Each role's agent must be one the runner qualified in its sandbox.
      for (const agent of Object.values(start.agents))
        if (agent && runnerRoster?.[ROSTER_NAME[agent]] !== "supported") throw new Failure(422, "unsupported-agent");
      const [change] = await db`select body ? 'loan' as loan from timeline where tenant_id=${tenant} and project_id=${project} and subject_id=${start.change}`;
      if (!change) throw new Failure(404);
      const id = await runs.start(start.change, start.agents, actor, runnerHead!, change.loan).catch((e) => {
        throw e instanceof ActiveRun ? new Failure(409, "active-run") : e;
      });
      return json(res, { id });
    }
    // Every change on loan with the tests of its removal; the newest passed one names the diff that takes it out.
    if (route === "loans" && !tail.length && req.method === "GET") {
      await membership(db);
      const checks = await runStore(tenant!, project!).removals();
      const loans = await db`select c.id,c.title,t.body->'loan' as loan from changes c
        join timeline t on (t.tenant_id,t.project_id,t.subject_id)=(c.tenant_id,c.project_id,c.id)
        where c.tenant_id=${tenant} and c.project_id=${project} and t.body ? 'loan' order by t.seq desc`;
      return json(res, loans.map((l) => LoanedChange.parse({ change: l.id, title: l.title, loan: l.loan, checks: checks.get(l.id) ?? [] })));
    }
    // The steps where a stopped visitor may hold a place. How many are held is not reported here.
    if (route === "places" && !tail.length && ["GET", "POST"].includes(req.method ?? "")) {
      const role = await membership(db),
        scope = { tenant: tenant!, project: project! };
      if (!linkOrigin) throw new Failure(409);
      const shown = (step: Step) => HeldStep.parse({ ...step, hold: new URL("/hold/" + step.key, linkOrigin).href });
      await placeTables();
      if (req.method === "GET") return json(res, (await listSteps(db, scope)).map(shown));
      if (!["owner", "operator"].includes(role)) deny(403);
      const cmd = PlaceCommand.parse(await body(req));
      await tendSchema();
      if (cmd.op === "step") {
        const local = Boolean(env.GROW_LOCAL_STUB_ORIGIN);
        let step: URL;
        try {
          step = (local ? localStubUrl : httpsUrl)(cmd.url);
        } catch {
          throw new Failure(422, "step-url");
        }
        // A place sends its visitor back to the step, so the step must be on the site whose domain the owner proved to
        // Tend; the same site is where Tend sees the fix live.
        const [row] = await db`select snapshot#>>'{target,url}' as url from tend_projects where tenant=${tenant} and project=${project}`;
        if (!local && (!row?.url || new URL(row.url).origin !== step.origin)) throw new Failure(409, "release-url");
        return json(res, shown(await saveStep(db, scope, cmd.title, step.href)));
      }
      const step = await db.begin(async (sql) => {
        if (!["owner", "operator"].includes(await membership(sql))) deny(403);
        const [change] = await sql`select 1 from changes where tenant_id=${tenant} and project_id=${project} and id=${cmd.change}`;
        const step = change && (await nameFix(sql, scope, cmd.step, cmd.change));
        if (!step) throw new Failure(404);
        // The worker opens places under this row's lock when it sees the fix live. Reading it after the fix is named
        // leaves no moment where both miss the other.
        const [row] = await sql`select snapshot from tend_projects where tenant=${tenant} and project=${project} for share`;
        const s = row?.snapshot as Tend | undefined;
        if (s && liveChange(s) === cmd.change) await openPlaces(sql, scope, cmd.change, s.observation!.at);
        return step;
      });
      return json(res, shown(step));
    }
    // Recalls of one commit from the installed copies that run it. Members read counts, never which copy is which.
    if (route === "recalls" && !tail.length && ["GET", "POST"].includes(req.method ?? "")) {
      const role = await membership(db),
        scope = { tenant: tenant!, project: project! };
      await recallTables();
      if (req.method === "GET") return json(res, await recallBoard(db, scope));
      const cmd = RecallCommand.parse(await body(req));
      if (cmd.op === "installation") {
        if (!["owner", "operator"].includes(role)) deny(403);
        if (!linkOrigin) throw new Failure(409);
        return json(res, { report: new URL("/installed/" + (await addInstallation(db, scope)), linkOrigin).href });
      }
      return json(res, await db.begin(async (sql) => {
        if ((await membership(sql)) !== "owner") deny(403);
        const id = await startRecall(sql, scope, actor, cmd);
        if (!id) throw new Failure(409, "recalled");
        return (await recallBoard(sql, scope)).recalls.find((r) => r.id === id);
      }));
    }
    if (route === "ship" && !tail.length && ["GET", "POST"].includes(req.method ?? "")) {
      const role = await membership(db);
      if (req.method === "GET") return json(res, await shipList(tenant, project));
      return json(res, await ship(tenant, project, actor, role, ShipCommand.parse(await body(req))));
    }
    if (route === "terminals" && tail.length === 1 && req.method === "POST") {
      const role = await membership(db),
        task = Stage.parse(tail[0]),
        operation = TerminalOp.parse(await body(req));
      if (!["owner", "operator"].includes(role) && operation.op !== "attach")
        deny(403);
      // A run takes the room's selected change when it starts, or at its first save if none was selected then.
      if (operation.op === "start" || operation.op === "save")
        operation.change = await roomChange(tenant, project);
      if (operation.op === "save") {
        operation.save = saveArtifact(tenant, project, task, "save", url.searchParams.get("save") ?? undefined);
      }
      return json(res, await sendTerminal(tenant, project, task, actor, role, operation));
    }
    if (route === "commands" && !tail.length && req.method === "POST") {
      const role = await membership(db);
      if (role !== "owner" && role !== "operator") deny(403);
      const command = Command.parse(await body(req));
      const origin = command.origin;
      if (origin && "proposal" in origin) await growReady();
      if (origin && "incident" in origin) await tendSchema();
      const event = await db.begin(async (sql) => {
        const role = await membership(sql);
        if (!["owner", "operator"].includes(role)) deny(403);
        const [p] =
          await sql`select change_limit from projects where tenant_id=${tenant} and id=${project} for update`;
        let stored: Record<string, unknown> = command,
          incident: Tend | undefined;
        if (origin && "incident" in origin) {
          if (command.id !== origin.incident) deny(400);
          // As with a proposal, the project lock makes one incident start one change whoever presses Propose a fix,
          // and a replay answers with that change even after the incident has closed.
          const [started] = await sql`select event from timeline where tenant_id=${tenant}
            and project_id=${project} and command_id=${command.id} and body#>>'{origin,incident}'=${origin.incident}`;
          if (started) return Event.parse(started.event);
          const [row] =
            await sql`select snapshot from tend_projects where tenant=${tenant} and project=${project} for update`;
          const s = row?.snapshot as Tend | undefined;
          if (!s?.incident || s.incidentId !== origin.incident || s.active?.digest !== origin.digest || s.active.sha !== origin.sha)
            throw new Failure(409);
          stored = { ...command, brief: incidentBrief(s) };
          incident = s;
        }
        if (origin && "proposal" in origin) {
          const { proposal } = origin;
          const [source] = await sql`select 1 from grow_campaigns
            where tenant=${tenant} and project=${project} and data#>>'{proposal,id}'=${proposal}`;
          if (!source) deny(404);
          if (command.id !== proposal) deny(400);
          // The project lock makes this replay check independent of which operator submits the proposal.
          const [started] = await sql`select event from timeline where tenant_id=${tenant}
            and project_id=${project} and command_id=${command.id} and body#>>'{origin,proposal}'=${proposal}`;
          if (started) return Event.parse(started.event);
        }
        const [existing] =
          await sql`select event,body=${sql.json(command)}::jsonb as same from timeline where tenant_id=${tenant} and project_id=${project} and actor=${actor} and command_id=${command.id}`;
        if (existing) {
          if (!existing.same) deny(409);
          return Event.parse(existing.event);
        }
        // Checked after the replay above, so repeating a command still answers once its due date has passed.
        if (command.loan && Date.parse(command.loan.due) <= Date.now()) throw new Failure(400, "due-passed");
        const [{ seq }] =
          await sql`select coalesce(max(seq),0)::int+1 as seq from timeline where tenant_id=${tenant} and project_id=${project}`;
        if (seq > p.change_limit) deny(429);
        const event = Event.parse({
          id: randomUUID(),
          version: 1,
          tenantId: tenant,
          projectId: project,
          subjectId: randomUUID(),
          causationId: command.id,
          actor: { kind: "user", id: actor },
          occurredAt: new Date().toISOString(),
          type: "change.created",
        });
        await sql`insert into changes values (${tenant},${project},${event.subjectId},${command.title})`;
        await sql`insert into timeline values (${tenant},${project},${seq},${event.subjectId},${event.id},${command.id},${actor},${sql.json(JSON.parse(JSON.stringify(stored)))},${sql.json(event)})`;
        await sql`insert into jobs(id) values (${event.id})`;
        if (incident) {
          recordProposal(incident, actor, event.subjectId, command.title);
          await sql`update tend_projects set snapshot=${sql.json(JSON.parse(JSON.stringify(incident)))} where tenant=${tenant} and project=${project}`;
        }
        return event;
      });
      return json(res, event);
    }
    if (req.method !== "GET") deny(405);
    await membership(db);
    if (route === "artifacts" && tail.length === 1) {
      const id = Id.parse(tail[0]);
      await roomSchema();
      const [row] =
        await db`select id,object from artifacts where tenant_id=${tenant} and project_id=${project} and id=${id} and expires_at>now()`;
      if (!row) deny(404);
      const obj = await s3.send(
        new GetObjectCommand({
          Bucket: "evidence",
          Key: row.object ?? `${tenant}/${project}/${id}`,
        }),
      );
      res.setHeader("content-type", "application/octet-stream");
      res.setHeader("content-disposition", "attachment");
      for await (const chunk of obj.Body as AsyncIterable<Buffer>)
        res.write(chunk);
      res.end();
      return;
    }
    if (route === 'proposals' && tail.length === 1) {
      await growReady();
      const id = Id.parse(tail[0]);
      const [trace] = await db`select g.data->'proposal' as task,g.data->'source' as source,g.release,
        g.data->>'change' as change,c.title,t.event,n.subject_id as "nextChange"
        from grow_campaigns g
        left join changes c on c.tenant_id=g.tenant and c.project_id=g.project and c.id::text=g.data->>'change'
        left join timeline t on (t.tenant_id,t.project_id,t.subject_id)=(c.tenant_id,c.project_id,c.id)
        left join timeline n on n.tenant_id=g.tenant and n.project_id=g.project
          and n.command_id=${id} and n.body#>>'{origin,proposal}'=${id}
        where g.tenant=${tenant} and g.project=${project} and g.data#>>'{proposal,id}'=${id}`;
      if (!trace) deny(404);
      return json(res,trace);
    }
    if (route === "changes" && tail.length <= 1) {
      const change = tail.length ? Id.parse(tail[0]) : null;
      const changes = await db`select c.id,c.title,(r.event_id is not null) as delivered,t.body->'origin' as origin,t.body->>'brief' as brief,t.body->'loan' as loan
        from changes c join timeline t on (t.tenant_id,t.project_id,t.subject_id)=(c.tenant_id,c.project_id,c.id)
        left join receipts r on r.event_id=t.id
        where c.tenant_id=${tenant} and c.project_id=${project} ${change ? db`and c.id=${change}` : db``}
        order by t.seq desc`;
      const summaries = changes.map(({ id, title, delivered, origin, brief, loan }) => ({ id, title, delivered, origin: origin ?? undefined, brief: brief ?? undefined, loan: loan ?? undefined }));
      if (change && !summaries.length) deny(404);
      return json(res, change ? summaries[0] : summaries);
    }
    if (tail.length) deny(404);
    if (route !== "events" && route !== "stream") deny(404);
    let cursor = Cursor.parse(
      req.headers["last-event-id"] ?? url.searchParams.get("after") ?? "0",
    );
    do {
      const rows = await db.begin(async (sql) => {
        await membership(sql);
        return await sql`select seq::int as cursor,event from timeline where tenant_id=${tenant} and project_id=${project} and seq>${cursor} order by seq limit 100`;
      });
      const page = rows.map((r) => ({
        cursor: r.cursor,
        event: Event.parse(r.event),
      }));
      if (route === "events") return json(res, page);
      if (!res.headersSent)
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "x-accel-buffering": "no",
        });
      for (const row of page) {
        cursor = row.cursor;
        if (
          !res.write(`id: ${cursor}\ndata: ${JSON.stringify(row.event)}\n\n`)
        ) {
          res.end();
          return;
        }
      }
      if (!page.length) res.write(": heartbeat\n\n");
      if (page.length < 100) await delay(1000);
      if (!res.destroyed) await verify(token);
    } while (!res.destroyed);
  } catch (error) {
    // Refusals and invalid input are answers, not defects; anything else reaches Sentry.
    if (!(error instanceof Failure || error instanceof ZodError)) captureException(error);
    if (res.headersSent) {
      res.end();
      return;
    }
    res.statusCode =
      error instanceof Failure
        ? error.status
        : error instanceof ZodError
          ? 400
          : 500;
    // A refusal's reason, such as which Ship it check failed, lets the room say why.
    json(res, { status: res.statusCode, reason: error instanceof Failure ? error.reason : undefined });
  }
}
const server = createServer((req, res) => handle(req, res));
// The public listener is bound before the main one reports its port, so a caller waiting on that line can use both.
if (publicPort) await new Promise<void>((resolve) => createServer((req, res) => handle(req, res, true)).listen(publicPort, resolve));
// Runs this process left mid-step are marked interrupted; queued ones start again.
if (paired(env.RUNNER_TENANT ?? "", env.RUNNER_PROJECT ?? "")) await projectEngine(env.RUNNER_TENANT!, env.RUNNER_PROJECT!).recover().catch(captureException);
server.listen(Number(env.PORT ?? 8080), () => {
  const addr = server.address();
  if (addr && typeof addr !== "string") console.log(addr.port);
});

async function phoneActor(token?: string) {
  if (!token) throw new Failure(401);
  const endpoint = env.MOBILE_INTROSPECTION_URL;
  if (!endpoint || new URL(endpoint).protocol !== 'https:' || !env.MOBILE_INTROSPECTION_BASIC) throw new Failure(503);
  const claims = await jwtVerify(token,keys,{issuer,audience:'project-mobile',algorithms:['RS256'],requiredClaims:['sub','iat','exp'],maxTokenAge:'5m'}).catch(()=>{throw new Failure(401)});
  if (claims.payload.exp! - claims.payload.iat! > 300 || claims.payload.azp !== 'loop-phone') throw new Failure(401);
  const response = await fetch(endpoint,{method:'POST',redirect:'error',headers:{Authorization:'Basic '+env.MOBILE_INTROSPECTION_BASIC},body:new URLSearchParams({token}),signal:AbortSignal.timeout(4000)});
  if (!response.ok) throw new Failure(503);
  const status = await response.json();
  if (status.active !== true || status.sub !== claims.payload.sub) throw new Failure(401);
  return claims.payload.sub!;
}
async function phoneRequest(req:IncomingMessage,res:ServerResponse,url:URL,bearer?:string) {
  const actor = await phoneActor(bearer);
  res.setHeader('Cache-Control','no-store');
  if (url.pathname === '/phone' && req.method === 'GET') return json(res,await db`select tenant_id as tenant, project_id as project from memberships where actor=${actor} order by tenant_id,project_id limit 100`);
  if (url.pathname === '/phone' && req.method === 'POST') {
    const device=z.strictObject({platform:z.enum(['ios','android']),address:z.string().regex(/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{8,200}\]$/)}).parse(await body(req));
    await phoneTables();
    await db`insert into phone_devices(platform,address,actor) values(${device.platform},${device.address},${actor}) on conflict(platform,address) do update set actor=excluded.actor,updated_at=now()`;
    return json(res,{ok:true});
  }
  const [, ,tenant,project] = url.pathname.split('/');
  Id.parse(tenant); Id.parse(project);
  if (!['GET','POST'].includes(req.method ?? '')) throw new Failure(405);
  const cmd = req.method === 'POST' ? PhoneCommand.parse(await body(req)) : null;
  return json(res,await phoneItems(actor,tenant,project,cmd));
}
async function phoneItems(
  actor: string,
  tenant: string,
  project: string,
  cmd: z.infer<typeof PhoneCommand> | null,
) {
  await Promise.all([roomSchema(), tendSchema(), growReady(), shipSchema()]);
  const result = await db.begin(async (sql) => {
    const [member] =
      await sql`select role,xmin::text as revision from memberships where tenant_id=${tenant} and project_id=${project} and actor=${actor} for share`;
    if (!member) throw new Failure(404);
    const role = Role.parse(member.role),
      operates = role === "operator" || role === "owner";
    await sql`select id from projects where tenant_id=${tenant} and id=${project} for update`;
    const [row] =
      await sql`select snapshot from project_rooms where tenant_id=${tenant} and project_id=${project}`;
    const room = row ? RoomSnapshot.parse(row.snapshot) : newRoom("human");
    const [state] =
      await sql`select snapshot from tend_projects where tenant=${tenant} and project=${project} for update`;
    const s = state?.snapshot as Tend | undefined;
    const items: PhoneItem[] = [];
    const add = (
      kind: PhoneItem["kind"],
      key: unknown,
      title: string,
      change: string | null,
      evidence: string,
      actions: PhoneItem["actions"],
    ) => {
      const id = createHash("sha256")
        .update(
          JSON.stringify([
            1,
            env.MOBILE_POLICY_VERSION ?? "1",
            tenant,
            project,
            actor,
            role,
            member.revision,
            kind,
            key,
            title,
            change,
            evidence,
            actions,
          ]),
        )
        .digest("hex");
      items.push({
        id,
        kind,
        title,
        change,
        evidence: evidence.slice(0, 4096),
        actions,
      });
      return id;
    };
    for (const task of room.tasks) {
      const thread = room.messages.findLast(
        (m) =>
          m.task === task.id &&
          m.recipient === actor &&
          m.remaining > 0 &&
          !m.cancelled,
      );
      const blocked =
        task.state === "ready" &&
        task.depends.some(
          (id) => room.tasks.find((t) => t.id === id)?.state !== "done",
        );
      if (
        role === "viewer" ||
        (!thread &&
          (task.assignee !== actor ||
            (!blocked &&
              !["working", "rejected", "paused"].includes(task.state))))
      )
        continue;
      const actions: PhoneItem["actions"] = ["tail"];
      if (thread) actions.push("reply");
      if (operates && task.state === "working") actions.push("pause");
      const id = add(
        "run",
        [task, thread?.id, room.messages.length],
        task.id + " · " + (blocked ? "blocked" : task.state),
        null,
        thread?.text ?? "Assigned project work",
        actions,
      );
      if (cmd?.item !== id || !actions.includes(cmd.op)) continue;
      if (cmd.op === "tail")
        return {
          tail: stripVTControlCharacters(
            (
              await sendTerminal(tenant, project, task.id, actor, role, {
                op: "attach",
              })
            ).output,
          )
            .split("\n")
            .slice(-40)
            .join("\n")
            .slice(-4096),
        };
      const action: RoomAction =
        cmd.op === "pause"
          ? {
              type: "transition",
              state: "paused",
              task: task.id,
              note: "Paused from phone",
            }
          : {
              type: "message",
              task: task.id,
              parent: thread!.id,
              recipient: thread!.actor,
              text: cmd.text ?? "",
              budget: 0,
            };
      await roomCommand(
        sql,
        tenant,
        project,
        actor,
        role,
        RoomAction.parse(action),
        room,
      );
      await sql`update project_rooms set snapshot=${sql.json(JSON.parse(JSON.stringify(room)))} where tenant_id=${tenant} and project_id=${project}`;
      return { ok: true };
    }
    // Each shipped change's pull request, read-only: merging stays on GitHub.
    for (const row of await sql`select p.*,c.title from ship_pulls p join changes c on (c.tenant_id,c.project_id,c.id)=(p.tenant,p.project,p.change)
      where p.tenant=${tenant} and p.project=${project} and p.number is not null order by p.approved_at limit 100`) {
      const pull = shipView(row, s);
      add(
        "change",
        [row.change, pull.number, pull.state, pull.head],
        `Pull request #${pull.number} · ${pull.state}`,
        row.title,
        [pull.url, `Head ${pull.head}`, pull.checks].join("\n"),
        [],
      );
    }
    if (
      operates &&
      s?.incident &&
      s.active &&
      !s.acknowledged &&
      (!s.approval || s.approval.expires <= Date.now())
    ) {
      const kind = s.good ? "rollback" : "retry";
      let recommendation;
      try {
        recommendation = advise(s, kind);
      } catch {}
      const id = add(
        "release",
        s.version,
        "Unhealthy release · " + kind,
        s.active.change,
        [
          `HTTP ${s.observation?.status ?? "unknown"}`,
          ...(recommendation?.evidence ?? []),
        ].join("\n"),
        recommendation ? ["approve", "reject"] : ["reject"],
      );
      if (
        cmd?.item === id &&
        (cmd.op === "reject" || (cmd.op === "approve" && recommendation))
      ) {
        if (cmd.op === "approve")
          approve(s, role, actor, s.version, recommendation!);
        else {
          s.acknowledged = true;
          audit(s, actor, "Rejected " + kind + " for " + s.active.digest);
        }
        await sql`update tend_projects set snapshot=${sql.json(JSON.parse(JSON.stringify(s)))} where tenant=${tenant} and project=${project}`;
        return { ok: true };
      }
    }
    if (role === "reviewer" || role === "owner")
      for (const row of await sql`select data from grow_campaigns where tenant=${tenant} and project=${project} and data->>'state'='draft' order by id limit 100 for update`) {
        const c = row.data as Campaign,
          draft = c.drafts.at(-1)!;
        const id = add(
          "post",
          [c.id, draft.version],
          "Pending post · version " + draft.version,
          c.change,
          draft.text,
          ["reject"],
        );
        if (cmd?.item === id && cmd.op === "reject") {
          c.state = "blocked";
          c.deliveryFailure = "Draft rejected by " + actor;
          await save(sql, c);
          return { ok: true };
        }
      }
    if (cmd) throw new Failure(409);
    return items;
  });
  return result;
}

function phoneAssociation(path: string, res: ServerResponse) {
  const app = env.MOBILE_APP_ID;
  if (!app || !/^[a-zA-Z][\w]*(?:\.[a-zA-Z][\w]*)+$/.test(app))
    throw new Failure(404);
  if (
    path === "/.well-known/apple-app-site-association" &&
    /^[A-Z0-9]{10}$/.test(env.MOBILE_APPLE_TEAM ?? "")
  )
    return json(res, {
      applinks: {
        details: [
          {
            appIDs: [env.MOBILE_APPLE_TEAM + "." + app],
            components: [{ "/": "/projects/*" }, { "/": "/auth/callback" }],
          },
        ],
      },
    });
  if (
    path === "/.well-known/assetlinks.json" &&
    /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(env.MOBILE_ANDROID_CERT ?? "")
  )
    return json(res, [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: app,
          sha256_cert_fingerprints: [env.MOBILE_ANDROID_CERT],
        },
      },
    ]);
  throw new Failure(404);
}

async function phoneTables() {
  await db`create table if not exists phone_devices(platform text not null,address text not null,actor text not null,updated_at timestamptz not null default now(),primary key(platform,address))`;
  await db`create table if not exists phone_deliveries(device text not null,item text not null,at timestamptz not null default now(),status text not null default 'unknown',primary key(device,item))`;
}
async function notifyPhones() {
  await phoneTables();
  const registrations =
    await db`select d.address,d.actor,m.tenant_id,m.project_id from phone_devices d join memberships m on m.actor=d.actor where d.updated_at>now()-interval '30 days'`;
  for (const row of registrations) {
    const { address, actor, tenant_id: tenant, project_id: project } = row;
    const cards = await phoneItems(actor, tenant, project, null);
    if (!Array.isArray(cards)) continue;
    // A pull request's state is a record, not a decision, so it never sends a push.
    for (const card of cards.filter((c) => c.kind !== "change")) {
      const device = createHash("sha256").update(address).digest("hex");
      const [claim] =
        await db`insert into phone_deliveries(device,item) values(${device},${card.id}) on conflict do nothing returning item`;
      if (!claim) continue;
      const response = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + env.MOBILE_EXPO_ACCESS_TOKEN,
        },
        body: JSON.stringify({
          to: address,
          title: "Project decision",
          body: "Open to review.",
          channelId: "decisions",
          data: { tenant, project, item: card.id },
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        const ticket = await response.json();
        if (ticket.data?.status === "ok")
          await db`update phone_deliveries set status='accepted' where device=${device} and item=${card.id}`;
        if (ticket.data?.details?.error === "DeviceNotRegistered")
          await db`delete from phone_devices where address=${address}`;
      }
    }
  }
}
if (env.MOBILE_ENABLE_PUSH === "1" && env.MOBILE_EXPO_ACCESS_TOKEN) {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await notifyPhones();
    } catch {
      console.error("Decision notification check failed");
    } finally {
      busy = false;
    }
  }, 60000).unref();
}

async function entitlementCallback(req: IncomingMessage, res: ServerResponse) {
  const key = process.env.ENTITLEMENT_KEY;
  if (!key || Buffer.byteLength(key) < 32) return deny(404);
  const parts: Buffer[] = []; let size = 0;
  for await (const part of req) { size += part.length; if (size > 4096) return deny(413); parts.push(part); }
  const raw = Buffer.concat(parts), signature = req.headers['x-entitlement-signature'];
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature) || !timingSafeEqual(createHmac('sha256',key).update(raw).digest(),Buffer.from(signature,'hex'))) return deny(401);
  let input: unknown; try { input = JSON.parse(raw.toString()); } catch { return deny(400); }
  const e = z.object({id:Id,tenant:Id,project:Id,owner:z.string().min(1).max(256),version:z.number().int().positive().safe(),plan:z.enum(['starter','team'])}).strict().parse(input);
  const hash = createHash('sha256').update(raw).digest('hex');
  await db.begin(async sql => {
    await sql`select pg_advisory_xact_lock(75309122)`;
    await sql`create table if not exists entitlement_events(id uuid primary key,tenant uuid not null,project uuid not null,version bigint not null,hash text not null,unique(tenant,version))`;
    const [existing] = await sql`select hash from entitlement_events where id=${e.id}`;
    if (existing) { if (hash !== existing.hash) deny(409); return; }
    const [last] = await sql`select version,project from entitlement_events where tenant=${e.tenant} order by version desc limit 1`;
    if (!last) {
      const created = await sql`insert into tenants values(${e.tenant}) on conflict do nothing returning id`;
      if (!created.length) deny(409);
      await sql`insert into projects(tenant_id,id,name) values(${e.tenant},${e.project},'workspace')`;
      await sql`insert into memberships values(${e.tenant},${e.project},${e.owner},'owner')`;
    } else if (Number(last.version)>=e.version || last.project!==e.project) deny(409);
    await sql`update projects set change_limit=${e.plan==='team'?10000:100} where tenant_id=${e.tenant} and id=${e.project}`;
    await sql`insert into entitlement_events values(${e.id},${e.tenant},${e.project},${e.version},${hash})`;
  });
  json(res,{accepted:true});
}
async function auditLocalPreview(r:Release) {
  const response = await localPreview(r), text = await response.text();
  if (!response.ok || 'sha256:'+createHash('sha256').update(text).digest('hex') !== r.digest) throw Error('Preview digest mismatch');
  return {url:response.url,at:new Date().toISOString(),scope:'Local preview; provider stub',sample:1,status:response.status,title:text.trim(),description:null,canonical:null,robots:{url:new URL('/robots.txt',response.url).href,status:0,meta:null,header:null},sitemap:{url:new URL('/sitemap.xml',response.url).href,status:0,listed:null}};
}





