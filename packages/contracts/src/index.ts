import { z } from "zod";
export const Id = z.uuid();
export const Role = z.enum(["owner", "operator", "reviewer", "viewer"]);
/**
 * What a change on loan promises: its measure reaches at least target by the due date. missed is what the owner is asked
 * to do when it does not; nothing is ever returned without their approval.
 */
export const Loan = z.strictObject({
  measure: z.string().trim().min(1).max(200),
  target: z.number().nonnegative(),
  due: z.iso.date(),
  missed: z.enum(["return", "extend"]),
});
export type Loan = z.infer<typeof Loan>;
export const Command = z.strictObject({
  id: Id,
  type: z.literal("change.create"),
  title: z.string().trim().min(1).max(200),
  // A change starts from a Grow proposal, or from an open Tend incident on the release with this digest and commit.
  origin: z
    .union([
      z.strictObject({ proposal: Id }),
      z.strictObject({
        incident: Id,
        digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
        sha: z.string().regex(/^[0-9a-f]{40,64}$/),
      }),
    ])
    .optional(),
  loan: Loan.optional(),
});
export const Event = z.strictObject({
  id: Id,
  version: z.literal(1),
  tenantId: Id,
  projectId: Id,
  subjectId: Id,
  causationId: Id,
  actor: z.strictObject({ kind: z.literal("user"), id: z.string().min(1) }),
  occurredAt: z.iso.datetime(),
  type: z.literal("change.created"),
});
export type ChangeEvent = z.infer<typeof Event>;
export const Cursor = z
  .string()
  .regex(/^(0|[1-9]\d{0,14})$/)
  .transform(Number);

export const ChangeSummary = z.strictObject({ id: Id, title: z.string() });
export const ProjectChange = ChangeSummary.extend({
  delivered: z.boolean(),
  origin: Command.shape.origin,
  /** Tend's evidence for a change proposed from an incident, written by the API when the change starts. */
  brief: z.string().optional(),
  loan: Loan.optional(),
});
export type ProjectChange = z.infer<typeof ProjectChange>;
const Evidence = z.strictObject({
  id: z.string(),
  title: z.string(),
  detail: z.string(),
  artifact: z.string(),
});
export const ChangeTrace = z.strictObject({
  projectId: Id,
  change: ChangeSummary,
  environment: z.enum(["sample", "live"]),
  build: Evidence,
  tend: Evidence,
  grow: Evidence,
  observation: Evidence,
  proposedTask: Evidence,
});
export type ChangeTrace = z.infer<typeof ChangeTrace>;

/** The largest diff a room session may save as an artifact. */
export const MAX_DIFF_BYTES = 1024 * 1024;
export const Stage = z.enum(["brief", "implement", "check", "review"]);
export type Stage = z.infer<typeof Stage>;
const text = z.string().trim().min(1).max(1000);
export const RoomAction = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("transition"),
    task: Stage,
    state: z.enum(["working", "paused", "done", "rejected"]),
    note: text,
  }),
  z.strictObject({ type: z.literal("assign"), task: Stage, recipient: text }),
  z.strictObject({
    type: z.literal("message"),
    task: Stage,
    recipient: text,
    text,
    parent: Id.optional(),
    attachment: Id.optional(),
    evidence: z
      .strictObject({
        name: z.string().regex(/^[A-Za-z0-9._-]{1,80}$/),
        content: z.string().min(1).max(2048),
      })
      .optional(),
    budget: z.number().int().min(0).max(8),
  }),
  z.strictObject({ type: z.literal("cancel"), id: Id }),
  z.strictObject({ type: z.literal("bind"), change: Id }),
]);
export type RoomAction = z.infer<typeof RoomAction>;
export const TerminalOp = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("input"),
    data: z.string().min(1).max(1000),
    lease: Id,
  }),
  z.strictObject({
    op: z.literal("resize"),
    rows: z.number().int().min(2).max(150),
    cols: z.number().int().min(10).max(300),
    lease: Id,
  }),
  z.strictObject({ op: z.literal("interrupt"), lease: Id }),
  ...(["attach", "lease", "takeover", "pause", "resume"] as const).map((op) => z.strictObject({ op: z.literal(op) })),
  // The change a run works on: the API sets it from the room's selection, and the run keeps the first it is given.
  z.strictObject({ op: z.literal("start"), change: Id.optional() }),
  // save: the artifact id the save stores under, which the API sets; a run that loses the answer asks after it.
  z.strictObject({ op: z.literal("save"), change: Id.optional(), save: Id.optional() }),
]);
export type TerminalOp = z.infer<typeof TerminalOp>;
export const RoomMessage = z.object({
  id: Id,
  task: Stage,
  channel: z.enum(["build", "review"]),
  actor: z.string(),
  actorKind: z.enum(["user", "agent"]).default("user"),
  recipient: text,
  text,
  parent: Id.optional(),
  attachment: Id.optional(),
  evidence: z
    .object({
      name: z.string(),
      content: z.string(),
      sha256: z.string().length(64),
    })
    .optional(),
  /** A saved diff: its change, size, SHA-256 of the stored bytes and the commit its run started from. */
  diff: z
    .object({
      change: Id,
      bytes: z.number().int(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      base: z.string().regex(/^[a-f0-9]{40}$/).optional(),
    })
    .optional(),
  depth: z.number().int(),
  remaining: z.number().int(),
  cancelled: z.boolean(),
});
export const RoomSnapshot = z.object({
  tasks: z.array(
    z.object({
      id: Stage,
      depends: z.array(Stage),
      assignee: z.string(),
      state: z.enum(["ready", "working", "paused", "done", "rejected"]),
    }),
  ),
  messages: z.array(RoomMessage),
  change: Id.optional(),
  /** Save ids of implement finishes that stored no diff, newest last. */
  finishes: z.array(Id).max(64).optional(),
});
export type RoomSnapshot = z.infer<typeof RoomSnapshot>;
export function newRoom(actor: string): RoomSnapshot {
  return {
    tasks: Stage.options.map((id, i) => ({
      id,
      depends: i ? [Stage.options[i - 1]!] : [],
      assignee: actor,
      state: "ready",
    })),
    messages: [],
  };
}
export const TerminalView = z.object({
  state: z.enum(["idle", "running", "paused", "interrupted"]),
  run: z.string().optional(),
  output: z.string().max(16384),
  lease: Id.optional(),
});
export type TerminalView = z.infer<typeof TerminalView>;

export const PhoneNotice = z.strictObject({
  tenant: Id,
  project: Id,
  item: z.string().regex(/^[a-f0-9]{64}$/),
});
export const PhoneOp = z.enum(["approve", "reject", "pause", "reply", "tail"]);
export const PhoneItem = z.strictObject({
  id: PhoneNotice.shape.item,
  kind: z.enum(["run", "release", "post", "change"]),
  title: z.string(),
  change: z.string().nullable(),
  evidence: z.string().max(4096),
  actions: z.array(PhoneOp),
});
export type PhoneItem = z.infer<typeof PhoneItem>;
export const PhoneCommand = z.strictObject({
  item: PhoneNotice.shape.item,
  op: PhoneOp,
  text: z.string().trim().min(1).max(1000).optional(),
});

export const AdapterAvailability = z.enum(['detected', 'unavailable']);
const Qualified = z.enum(['supported', 'detected', 'unavailable']);
export const RunnerRoster = z.object({
  'Claude Code': Qualified,
  Codex: Qualified,
  Pi: AdapterAvailability,
  Antigravity: AdapterAvailability,
  HEI: z.literal('unavailable'),
  /** The demo's scripted agent (apps/demo/agent.sh): no model and no network, only engine steps. */
  Scripted: z.enum(['supported', 'unavailable']).optional(),
}).strict();
export type RunnerRoster = z.infer<typeof RunnerRoster>;

/** The draft pull request a change shipped as, with its state on GitHub and Tend's hold for its head. */
export const ShipPull = z.strictObject({
  change: Id,
  sha256: z.string(),
  number: z.number().int().nullable(),
  url: z.string().nullable(),
  state: z.enum(["draft", "open", "closed", "merged"]).nullable(),
  head: z.string().nullable(),
  checks: z.string().nullable(),
});
export type ShipPull = z.infer<typeof ShipPull>;

/**
 * What a scheduled Tend check looks at: the active release's preview page, an npm package's latest version, or the stop
 * signal of a failure that a released change's report predicted and no sandbox could test. Tend holds no data a signal
 * could be read from, so that check comes due for a person, who answers whether they saw it.
 */
export const MonitorCheck = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preview"), template: z.enum(["signup", "maintenance"]) }),
  z.object({ kind: z.literal("dependency"), name: z.string().regex(/^(@[a-z0-9-]+\/)?[a-z0-9][a-z0-9._-]{0,100}$/), installed: z.string().max(64) }),
  z.object({ kind: z.literal("signal"), change: Id, run: Id, failure: z.string(), trigger: z.string(), signal: z.string() }),
]);
/**
 * Schedules a check on the project's active release, answers a stop signal's check, or cancels one. A number is the
 * interval in seconds.
 */
export const MonitorCommand = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("schedule"),
    check: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("preview") }),
      z.strictObject({ kind: z.literal("dependency"), name: MonitorCheck.options[1].shape.name, installed: MonitorCheck.options[1].shape.installed }),
    ]),
    every: z.union([z.literal("nightly"), z.number().int().min(60).max(604800)]),
  }),
  z.strictObject({ op: z.literal("answer"), id: Id, seen: z.boolean() }),
  z.strictObject({ op: z.literal("cancel"), id: Id }),
]);
/**
 * One running monitor as the room reads it. A result is evidence only: preview results carry status and healthy,
 * dependency results latest and differs, and available false when the check got no answer. A stop signal's results carry
 * seen and who answered; once it was seen its check asks no more, so next then names no run.
 */
export const TendMonitor = z.strictObject({
  id: Id,
  release: z.string(),
  check: MonitorCheck,
  intervalSeconds: z.number().int(),
  next: z.iso.datetime(),
  results: z.array(z.strictObject({
    at: z.iso.datetime({ offset: true }),
    result: z.object({
      kind: z.enum(["preview", "dependency", "signal"]),
      available: z.literal(false).optional(),
      status: z.number().optional(),
      healthy: z.boolean().optional(),
      latest: z.string().optional(),
      installed: z.string().optional(),
      differs: z.boolean().optional(),
      seen: z.boolean().optional(),
      by: z.string().optional(),
    }),
  })),
});
export type TendMonitor = z.infer<typeof TendMonitor>;

/**
 * The coding agents the engine can run in the runner's sandbox, each reaching only its own model host. The scripted
 * agent runs no model, so its sandbox may reach no host at all.
 */
export const Agent = z.enum(["codex", "claude-code", "scripted"]);
export type Agent = z.infer<typeof Agent>;
export const MODEL_HOSTS = { codex: "api.openai.com", "claude-code": "api.anthropic.com", scripted: null } as const satisfies Record<Agent, string | null>;
export const ROSTER_NAME = { codex: "Codex", "claude-code": "Claude Code", scripted: "Scripted" } as const satisfies Record<Agent, keyof RunnerRoster>;
/** The roles of an engine run. Each is one room stage, so its handoffs travel that stage's thread. */
export const EngineRole = z.enum(["planner", "builder", "reviewer", "tester", "forecaster"]);
export type EngineRole = z.infer<typeof EngineRole>;
export const ROLE_STAGE = { planner: "brief", builder: "implement", tester: "check", reviewer: "review", forecaster: "review" } as const satisfies Record<EngineRole, Stage>;
/** The forecaster runs the tester's agent unless it is given one: runs stored before it existed name only four roles. */
export const RoleAgents = z.strictObject({ planner: Agent, builder: Agent, reviewer: Agent, tester: Agent, forecaster: Agent.optional() });
export type RoleAgents = z.infer<typeof RoleAgents>;
/** How many failures a change's report may predict. */
export const MAX_SCENARIOS = 3;
export const MAX_SCRIPT = 4000;
/** The longest reply a report can take: every scenario with a full script, escaped as JSON. */
export const MAX_REPORT = 24000;
const Script = z.string().min(1).max(MAX_SCRIPT);
/**
 * One failure a change is predicted to cause. script sets its state up in the sandbox and tells by its exit status
 * whether the failure happened; null means the sandbox cannot test it. signal is what an owner would see after release.
 */
export const Scenario = z.strictObject({ failure: z.string(), trigger: z.string(), signal: z.string(), script: Script.nullable() });
export type Scenario = z.infer<typeof Scenario>;
export const ScenarioResult = z.strictObject({
  state: z.enum(["happened", "held", "untested"]),
  /** Why a scenario could not be tested. */
  note: z.string().nullable(),
  /** The end of what the script printed. */
  output: z.string(),
});
export type ScenarioResult = z.infer<typeof ScenarioResult>;
/** A change's incident report, dated one year ahead, with how each scenario fared when its script last ran. */
export const FailureReport = z.strictObject({
  date: z.iso.date().nullable(),
  /** Why no report was written; the gate opens without one. */
  missing: z.string().nullable(),
  /** repaired: the failure happened in the sandbox earlier in this run and sent the work back. */
  scenarios: z.array(Scenario.omit({ script: true }).extend({ ...ScenarioResult.shape, repaired: z.boolean() })),
});
export type FailureReport = z.infer<typeof FailureReport>;
export const RunStatus = z.enum(["queued", "running", "waiting", "interrupted", "succeeded", "failed"]);
/** One engine run as the project room lists it; report is there while the run waits for approval or a predicted failure stopped it. */
export const EngineRun = z.strictObject({
  id: Id,
  change: Id,
  status: RunStatus,
  report: FailureReport.optional(),
});
export type EngineRun = z.infer<typeof EngineRun>;
const sha = z.string().regex(/^[a-f0-9]{40}$/);
/** One agent step the API hands its paired runner: the run's starting commit and, after a builder, the diff to start from. */
export const StepJob = z.strictObject({
  id: Id,
  run: Id,
  node: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  role: EngineRole,
  agent: Agent,
  access: z.enum(["read", "write"]),
  prompt: z.string().min(1).max(65536),
  base: sha,
  /** The diff earlier steps saved, base64, applied to base before the agent starts. */
  diff: z.string().max(Math.ceil((MAX_DIFF_BYTES * 4) / 3) + 4).optional(),
  /**
   * Set when the step works on the project without the change. The runner merges the change's removal into the step's
   * starting files and answers with the removal as it fits there.
   * - make: diff is the change, built on base; the step starts from base with the change taken out again.
   * - undo: diff is the change, built on from; its reverse is merged into base.
   * - refit: diff is the removal as it last fitted from; it is merged into base.
   */
  removal: z.strictObject({ mode: z.enum(["make", "undo", "refit"]), from: sha }).optional(),
  /** Shell scripts to run instead of the agent, each on a fresh copy of the starting files with no credential and no host. */
  scripts: z.array(Script).min(1).max(MAX_SCENARIOS).optional(),
  /** US dollars at which the agent's turn is stopped, where the agent can count them. */
  budget: z.number().positive().max(100).optional(),
  timeoutMs: z.number().int().min(1000).max(1800000),
});
export type StepJob = z.infer<typeof StepJob>;
/**
 * What one agent step's sandbox allowed and stopped, written by the runner as it removes the sandbox. It names hosts,
 * paths and hashes only, never a credential or file content.
 */
export const ContainmentReceipt = z.strictObject({
  version: z.literal(1),
  run: Id,
  step: Id,
  /** Null when the sandbox ran only the step's scripts. */
  agent: Agent.nullable(),
  image: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  proxyImage: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  base: sha,
  allowedHosts: z.array(z.string()).max(1),
  /** Connections the egress proxy refused, as host:port the agent asked for, at most 64. */
  refused: z.array(z.string().max(300)).max(64),
  /** Work-area files whose credential values were removed before the diff was made. */
  redactedFiles: z.array(z.string().max(4096)).max(256),
  diff: z.strictObject({ sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive() }).nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
});
export type ContainmentReceipt = z.infer<typeof ContainmentReceipt>;
export const StepResult = z.strictObject({
  id: Id,
  /** Absent when the sandbox never started; then there is nothing to receipt. */
  receipt: ContainmentReceipt.optional(),
  outcome: z.enum(["success", "failure"]),
  /** The agent's final reply with credential values removed, or why the step failed. */
  reply: z.string().max(MAX_REPORT),
  /**
   * What a writing step changed, or the removal a reading step ran with. A successful removal step without one found
   * nothing left to take out.
   */
  diff: z.string().optional(),
  /** How each of the step's scripts ended, in order; a status of null means it never finished. */
  scripts: z.array(z.strictObject({ status: z.number().int().nullable(), output: z.string().max(1000) })).max(MAX_SCENARIOS).optional(),
});
export type StepResult = z.infer<typeof StepResult>;
/**
 * One test of a change's removal: with the build it belongs to (head null), or against a later commit. passed names the
 * removal diff that fitted there; gone means that commit no longer holds the change.
 */
export const RemovalCheck = z.strictObject({
  run: Id,
  /** The SHA-256 of the change's own diff. */
  feature: z.string(),
  head: sha.nullable(),
  state: z.enum(["passed", "failed", "gone"]),
  artifact: Id.nullable(),
  sha256: z.string().nullable(),
  /** Lines the removal adds back and takes out. */
  added: z.number().int(),
  removed: z.number().int(),
  /** How many times a builder had to rework the removal before this result. */
  repairs: z.number().int(),
  reason: z.string().nullable(),
  at: z.iso.datetime(),
});
export type RemovalCheck = z.infer<typeof RemovalCheck>;
/** A change on loan with every test of its removal, oldest first. */
export const LoanedChange = z.strictObject({ change: Id, title: z.string(), loan: Loan, checks: z.array(RemovalCheck) });
export type LoanedChange = z.infer<typeof LoanedChange>;
const StepKey = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
/** Lets a site's visitors hold their place at one step, or names the change that fixes the step. */
export const PlaceCommand = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("step"), title: z.string().trim().min(1).max(120), url: z.string().max(2000) }),
  z.strictObject({ op: z.literal("fix"), step: StepKey, change: Id }),
]);
/** hold is the address the site's Hold my place button posts to; it names the step and nothing else. */
export const HeldStep = z.strictObject({ key: StepKey, title: z.string(), url: z.url(), hold: z.url(), fix: Id.nullable() });
export type HeldStep = z.infer<typeof HeldStep>;
const RecallText = z.string().trim().min(1).max(500);
/** Gives one installed copy its report address, or calls back every copy built from one commit. */
export const RecallCommand = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("installation") }),
  z.strictObject({ op: z.literal("recall"), commit: sha, fixedBy: sha, reason: RecallText, condition: RecallText }),
]);
const count = z.number().int().nonnegative();
/**
 * The project's recalls as counts, never which copy is which. unknown copies have an address and have sent no receipt,
 * so any recall may concern them.
 */
export const RecallBoard = z.strictObject({
  installations: z.strictObject({ issued: count, reporting: count, unknown: count }),
  recalls: z.array(z.strictObject({
    id: Id,
    commit: sha,
    fixedBy: sha,
    reason: z.string(),
    condition: z.string(),
    at: z.iso.datetime(),
    /** Copies whose receipt named the commit; asked have been told, silent have been neither repaired nor refused. */
    called: count,
    asked: count,
    repaired: count,
    refused: count,
    silent: count,
    /** The reasons owners sent with a refusal, oldest first. */
    refusals: z.array(z.string()),
  })),
});
export type RecallBoard = z.infer<typeof RecallBoard>;
