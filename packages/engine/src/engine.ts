// Derived from YAAO's server/engine.ts (Apache License 2.0, see ../NOTICE). Changed for Shipgro: runs live in Postgres
// (store.ts) instead of a local journal, every agent step is dispatched to the paired runner's sandbox, steps hand off
// through the project room's message relay, the owner-question, skill and tool parts are left out, the removal of a
// change on loan is built and tested as a run of its own, and a change's failure report is written and tried before its gate.
import { createHash, randomUUID } from "node:crypto";
import { StepJob, type RemovalCheck, type RoleAgents, type Scenario, type StepResult } from "../../contracts/src/index.ts";
import { STEP_LIMIT, joinOutcome, nextStep, type AgentNode, type Attempt, type Cursor, type Workflow } from "./workflow.ts";
import { instructions, removalWorkflow, roleWorkflow, stageOf, verdict } from "./roles.ts";
import { HAPPENED, REPORT_BUDGET, evidence, judge, parseReport, reportDate, reportRequest, storable } from "./report.ts";
import { RunStore } from "./store.ts";

/** Where a step's handoff goes: the next agent node, or a person when the run stops for one. */
export type Target = AgentNode | "human";
export type Relay = {
  /** Opens the run's thread: a person's message to the entry agent, with the relay's whole budget. */
  open(change: string, actor: string, to: AgentNode, text: string): Promise<string>;
  /**
   * Sends one step's reply on to each target as children of the message the step read, splitting what is left of
   * that message's budget between them. Answers each new message's id and recipient as the relay stored them: a
   * recipient of "human" for an agent target means the budget ran out.
   */
  send(from: AgentNode, parent: string, targets: Target[], text: string): Promise<{ id: string; recipient: string }[]>;
};
export type Options = {
  store: RunStore;
  /** Hands one step to the runner and answers its result; rejects when the runner never answers. */
  dispatch: (job: StepJob, signal: AbortSignal) => Promise<StepResult>;
  relay: Relay;
  /**
   * Stores a writing step's diff as an artifact of the change, which the room's review thread shows. A removal is stored
   * without a room message, so nobody can ship it as the change's work.
   */
  saveDiff: (change: string, diff: Buffer, base: string, removal: boolean) => Promise<{ artifact: string; sha256: string; bytes: number }>;
  readDiff: (artifact: string) => Promise<Buffer>;
  title: (change: string) => Promise<string>;
  /** Told of each removal test once it is stored. */
  removalChecked: (change: string, check: Omit<RemovalCheck, "at">) => Promise<void>;
  durationMs?: number;
  stepMs?: number;
};
/** Why a node sends the work back, and who said so. */
type Failed = { cause: string; verdicts: { node: string; reply: string }[]; detail?: string };
/** The handoff a step's relay refused to pass on, because its thread spent its budget. */
export class BudgetSpent extends Error {}
/**
 * The relay of a removal run. One runs for every change on loan at every new commit, which would fill the room's bounded
 * thread, so its handoffs stay in the run's own timeline.
 */
const quiet: Relay = {
  open: async () => randomUUID(),
  send: async (_from, _parent, targets) => targets.map((t) => ({ id: randomUUID(), recipient: t === "human" ? "human" : "agent:" + stageOf(t) })),
};
/** The lines a diff adds and removes, counted inside its hunks so that file headers never count. */
export function lineCounts(diff: Buffer) {
  let hunk = false,
    added = 0,
    removed = 0;
  for (const line of diff.toString("latin1").split("\n")) {
    if (line.startsWith("diff --git ")) hunk = false;
    else if (line.startsWith("@@ ")) hunk = true;
    else if (hunk && line[0] === "+") added++;
    else if (hunk && line[0] === "-") removed++;
  }
  return { added, removed };
}

export class RunEngine {
  private active = new Map<string, AbortController>();
  private locks = new Map<string, Promise<unknown>>();
  private options: Options;
  constructor(options: Options) {
    this.options = options;
  }
  get store() {
    return this.options.store;
  }
  /** Starts a run of the roles on a change, each with the agent chosen for it, from the runner's commit base. */
  async start(change: string, agents: RoleAgents, actor: string, base: string, loan = false) {
    const graph = roleWorkflow(agents, loan),
      id = randomUUID(),
      entry = graph.nodes.find((n) => n.id === graph.entry) as AgentNode;
    // Created before its thread opens, so a refused second run of a change leaves no message in the room.
    await this.store.create(id, change, actor, graph, { status: "queued", nodeId: graph.entry, base }, { agents, base });
    const root = await this.options.relay.open(change, actor, entry, `Plan ${await this.options.title(change)}`);
    await this.update(id, { handoffs: { [entry.id]: root } }, "handoff.opened", { node: entry.id, message: root });
    void this.execute(id).catch(() => {});
    return id;
  }
  /** Starts a test of a merged change's removal against the runner's commit head. diff and removal are as StepJob has them. */
  async startRemoval(change: string, agents: RoleAgents, actor: string, head: string, feature: string, diff: NonNullable<Cursor["diff"]>, removal: NonNullable<Cursor["removal"]>) {
    const graph = removalWorkflow(agents),
      id = randomUUID();
    await this.store.create(id, change, actor, graph, { status: "queued", nodeId: graph.entry, base: head, feature, diff, removal, handoffs: { [graph.entry]: randomUUID() } }, { agents, base: head, removal });
    void this.execute(id).catch(() => {});
    return id;
  }
  /** Stores how a removal fared: the one built with a change, or a removal run's as it ends. */
  private async recordRemoval(id: string, state: RemovalCheck["state"], reason: string | null, made?: Cursor["diff"]) {
    const { change, graph, cursor } = await this.store.run(id);
    const later = graph.purpose === "removal",
      diff = state === "passed" ? (made ?? cursor.diff) : undefined;
    const check = {
      run: id,
      feature: cursor.feature ?? cursor.diff!.sha256,
      head: later ? cursor.base : null,
      state,
      artifact: diff?.artifact ?? null,
      sha256: diff?.sha256 ?? null,
      ...(diff ? lineCounts(await this.options.readDiff(diff.artifact)) : { added: 0, removed: 0 }),
      repairs: later ? (await this.store.events(id)).filter((e) => e.type === "attempt.started" && e.data.role === "builder").length : 0,
      reason: reason?.slice(0, 1000) ?? null,
    };
    await this.store.recordRemoval(change, check);
    await this.update(id, {}, "removal.checked", check);
    await this.options.removalChecked(change, check);
  }
  /** Runs the engine left mid-step were lost with it; queued runs start again. */
  async recover() {
    for (const id of await this.store.unfinished()) {
      const { cursor } = await this.store.run(id);
      if (cursor.status === "running") await this.update(id, { status: "interrupted" }, "run.interrupted", { reason: "The engine restarted during this run" });
      else void this.execute(id).catch(() => {});
    }
  }
  async decide(id: string, decision: "approve" | "reject", actor: string) {
    const r = await this.store.run(id);
    const gate = r.graph.nodes.find((n) => n.id === r.cursor.nodeId);
    if (r.cursor.status !== "waiting" || gate?.kind !== "gate") throw Error("Not waiting at gate");
    await this.route(id, r.graph, gate.id, decision, undefined, { actor });
    await this.execute(id);
  }
  // Steps of one run settle side by side, so each read-and-move of its cursor waits for the one before it.
  private update(id: string, patch: Partial<Cursor> | ((c: Cursor) => Partial<Cursor>), type: string, data: Record<string, unknown> = {}, attempt?: Attempt) {
    const next = (this.locks.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const run = await this.store.run(id);
      const change = typeof patch === "function" ? patch(run.cursor) : patch;
      await this.store.transition(id, run.sequence, { ...run.cursor, ...change }, type, data, attempt);
      return { ...run.cursor, ...change };
    });
    this.locks.set(id, next);
    return next;
  }
  private route(id: string, graph: Workflow, node: string, outcome: string, attempt?: Attempt, data: Record<string, unknown> = {}) {
    return this.update(
      id,
      (c) => {
        const step = nextStep(graph, c.retryCounts, node, outcome);
        if (!step) throw Error("Undeclared outcome");
        return {
          nodeId: step.to,
          status: "queued",
          ...(graph.nodes.find((n) => n.id === node)?.kind === "join" ? { branchResults: {} } : {}),
          retryCounts: step.retryCounts,
          completed: [...new Set([...(c.completed ?? []), node])],
          lastFailed: step.failed,
        };
      },
      attempt ? "attempt.finished" : "edge.taken",
      { node, outcome, ...data },
      attempt,
    );
  }
  /** Where an outcome of this node leads, as handoff targets: the next agents, or a person. */
  private targets(graph: Workflow, cursor: Cursor, node: string, outcome: string): Target[] {
    const to = nextStep(graph, cursor.retryCounts, node, outcome)?.to;
    const next = graph.nodes.find((n) => n.id === to);
    if (next?.kind === "agent") return [next];
    if (next?.kind === "fanout") return graph.edges.filter((e) => e.from === next.id).map((e) => graph.nodes.find((n) => n.id === e.to) as AgentNode);
    return ["human"];
  }
  /** The branches that failed at a join, each with the reply that says why. */
  private async verdicts(id: string, cursor: Cursor) {
    const events = await this.store.events(id),
      failed = Object.entries(cursor.branchResults ?? {}).filter(([, result]) => result === "failure").map(([node]) => node);
    return failed.map((node) => {
      const reply = events.findLast((e) => e.type === "handoff.sent" && e.data.from === node && e.data.to === "human")?.data.text;
      return { node, reply: typeof reply === "string" ? reply : "no reply" };
    });
  }
  /**
   * Sends the work back to an agent with what failed. The agent reads detail whole where there is any, since the room
   * bounds the message that stands for it. Each repair opens a thread of its own with the relay's whole budget: a branch's
   * verdict already sits at depth 3 of the run's first thread, one hop short of the relay's depth limit, so a reply there
   * could never reach the checks again.
   */
  private async repair(id: string, change: string, from: string, to: AgentNode, repair: number, of: number, { cause, verdicts, detail }: Failed, relay: Relay) {
    const label = `Repair ${repair} of ${of}`;
    // The room keeps 1000 characters a message, so each verdict gets an equal part of what the heading leaves.
    const heading = `${label} for ${await this.options.title(change)}: ${cause}.`,
      part = Math.max(0, Math.floor((1000 - heading.length) / Math.max(1, verdicts.length)) - 2);
    const text = [heading, ...verdicts.map((v) => `${v.node}: ${v.reply}`.slice(0, part))].join("\n").slice(0, 1000);
    const { actor } = await this.store.run(id);
    const message = await relay.open(change, actor, to, text);
    await this.update(id, {}, "repair.started", { node: to.id, label, repair, of, verdicts, message });
    await this.update(id, (c) => ({ handoffs: { ...c.handoffs, [to.id]: message } }), "handoff.sent", { from, to: to.id, message, recipient: "agent:" + stageOf(to), text: detail ? `${heading}\n${detail}` : text });
  }
  async execute(id: string) {
    if (this.active.has(id)) throw Error("Run already executing");
    const { cursor, graph, change } = await this.store.run(id);
    if (cursor.status !== "queued") throw Error("Run not queued");
    // Each stretch between gates gets the whole duration: time a run waits for a person is not working time.
    const deadline = Date.now() + (this.options.durationMs ?? 3600000);
    const ctrl = new AbortController();
    this.active.set(id, ctrl);
    const timer = setTimeout(() => ctrl.abort(Error("Run duration exceeded")), Math.max(1, deadline - Date.now()));
    const check = () => ctrl.signal.throwIfAborted();
    const consume = async (node: string) => {
      check();
      await this.update(
        id,
        (c) => {
          const steps = (c.steps ?? 0) + 1;
          if (steps > STEP_LIMIT) throw Error("Step limit exceeded");
          return { steps, status: "running" };
        },
        "node.entered",
        { node },
      );
    };
    const title = await this.options.title(change),
      removing = graph.purpose === "removal",
      relay = removing ? quiet : this.options.relay;
    const begin = async (node: AgentNode) => {
      const number = 1 + (await this.store.events(id)).filter((e) => e.type === "attempt.started" && e.data.node === node.id).length;
      const attempt = { nodeId: node.id, number };
      await this.update(id, {}, "attempt.started", { node: node.id, agent: node.agent, role: node.role }, { ...attempt, status: "running" });
      return attempt;
    };
    const dispatch = async (node: AgentNode, work: Pick<StepJob, "prompt" | "diff" | "removal" | "scripts" | "budget">) => {
      const job = StepJob.parse({
        id: randomUUID(),
        run: id,
        node: node.id,
        role: node.role,
        agent: node.agent,
        access: node.access,
        base: cursor.base,
        timeoutMs: Math.min(this.options.stepMs ?? 900000, Math.max(1000, deadline - Date.now())),
        ...work,
      });
      const result = await this.options.dispatch(job, ctrl.signal);
      if (result.receipt) await this.update(id, {}, "step.receipt", { node: node.id, receipt: result.receipt });
      return result;
    };
    /** Takes the edge of a node's outcome; a bounded one sends the work back to its agent until its repairs are used up. */
    const leave = async (node: string, c: Cursor, outcome: "success" | "failure", failed: () => Promise<Failed>, attempt?: Attempt) => {
      const step = nextStep(graph, c.retryCounts, node, outcome)!,
        back = graph.nodes.find((n) => n.id === step.to);
      // A removal run's first rework came from its tester, before any retry edge was taken.
      const earlier = removing ? 1 : 0,
        of = step.edge.maxRetries && step.edge.maxRetries + earlier,
        used = (step.retryCounts["edge" + step.index] ?? 0) + earlier;
      if (of && step.counted && back?.kind === "agent") await this.repair(id, change, node, back, used, of, await failed(), relay);
      await this.route(id, graph, node, outcome, attempt, of ? { repair: used, of, ...(step.exhausted ? { exhausted: true } : {}) } : {});
    };
    /**
     * Writes the change's failure report with one agent turn, then runs each scenario's script on the change. A repaired
     * change comes back here to the same scripts, never to a second turn. Only a failure that happened in the sandbox, and
     * does not happen without the change, sends the work back; a report or script that could not run leaves the gate open.
     */
    const forecast = async (node: AgentNode) => {
      const attempt = await begin(node),
        { diff: made } = (await this.store.run(id)).cursor;
      const diff = await this.options.readDiff(made!.artifact);
      let scenarios = (await this.store.events(id)).find((e) => e.type === "report.written")?.data.scenarios as Scenario[] | undefined;
      if (!scenarios) {
        const date = reportDate(new Date());
        const written = await dispatch(node, { prompt: instructions(node, title, undefined) + reportRequest(date, diff), diff: diff.toString("base64"), budget: REPORT_BUDGET }).catch((e: unknown) => {
          check();
          return { outcome: "failure" as const, reply: e instanceof Error ? e.message : "Step failed" };
        });
        scenarios = written.outcome === "success" ? parseReport(written.reply) : undefined;
        if (scenarios) await this.update(id, {}, "report.written", { date, scenarios });
        else await this.update(id, {}, "report.missing", { reason: storable(written.outcome === "success" ? "The forecaster's reply was not a report" : written.reply, 1000) });
      }
      const report = scenarios ?? [];
      /** Runs the scripts of these scenarios, on the change or on the project without it, and answers them by scenario. */
      const runScripts = async (indexes: number[], change: Buffer | undefined) => {
        const ran = indexes.length
          ? await dispatch(node, { prompt: "Run the report's scripts", scripts: indexes.map((i) => report[i]!.script!), diff: change?.toString("base64") }).catch(() => {
              check();
              return undefined;
            })
          : undefined;
        return new Map(indexes.map((i, n) => [i, ran?.scripts?.[n]]));
      };
      const scripted = report.flatMap((s, i) => (s.script ? [i] : [])),
        ran = await runScripts(scripted, diff),
        control = await runScripts(scripted.filter((i) => ran.get(i)?.status === HAPPENED), undefined);
      const results = report.map((s, i) => judge(s.script, ran.get(i), control.get(i))),
        happened = report.flatMap((s, i) => (results[i]!.state === "happened" ? [{ scenario: s, result: results[i]! }] : []));
      if (report.length) await this.update(id, {}, "report.run", { sha256: createHash("sha256").update(diff).digest("hex"), results });
      check();
      const outcome = happened.length ? "failure" : "success";
      await leave(
        node.id,
        (await this.store.run(id)).cursor,
        outcome,
        async () => ({
          cause: happened.length === 1 ? "a predicted failure happened" : `${happened.length} predicted failures happened`,
          verdicts: happened.map(({ scenario }) => ({ node: node.id, reply: `${scenario.failure} When: ${scenario.trigger}` })),
          detail: happened.map(({ scenario, result }) => evidence(scenario, result)).join("\n\n"),
        }),
        { ...attempt, status: happened.length ? "failed" : "succeeded" },
      );
    };
    const perform = async (node: AgentNode, branch: boolean) => {
      const before = await this.store.run(id);
      const attempt = await begin(node);
      const parent = before.cursor.handoffs?.[node.id];
      const handoff = parent ? (await this.store.events(id)).find((e) => e.type === "handoff.sent" && e.data.message === parent)?.data.text : undefined;
      let outcome: "success" | "failure",
        reply: string;
      try {
        const diff = before.cursor.diff ? (await this.options.readDiff(before.cursor.diff.artifact)).toString("base64") : undefined;
        const removal = node.without ? { mode: "make" as const, from: before.cursor.base } : before.cursor.removal;
        const result = await dispatch(node, { prompt: instructions(node, title, typeof handoff === "string" ? handoff : undefined), diff, removal });
        reply = result.reply;
        outcome = result.outcome === "success" ? verdict(node, reply) : "failure";
        if (node.access === "write" && outcome === "success") {
          if (!result.diff) {
            outcome = "failure";
            reply = "The builder changed no files.";
          } else {
            const saved = await this.options.saveDiff(change, Buffer.from(result.diff, "base64"), before.cursor.base, removing);
            await this.update(id, { diff: saved, removal: undefined }, "diff.saved", { node: node.id, ...saved });
          }
        } else if (outcome === "success" && removal) {
          const saved = result.diff ? await this.options.saveDiff(change, Buffer.from(result.diff, "base64"), before.cursor.base, true) : undefined;
          if (node.without) {
            if (!saved) throw Error("The runner answered without the change's removal");
            await this.recordRemoval(id, "passed", null, saved);
          } else if (saved) await this.update(id, { diff: saved, removal: undefined }, "diff.saved", { node: node.id, ...saved });
          else await this.update(id, { gone: true, removal: undefined }, "removal.gone", { node: node.id });
        }
      } catch (e) {
        check();
        outcome = "failure";
        reply = e instanceof Error ? e.message.slice(0, 1000) : "Step failed";
      }
      check();
      if (node.without && outcome === "failure") await this.recordRemoval(id, "failed", reply);
      // The reply travels on as the next steps' handoff, or to a person where the run stops for one.
      const now = await this.store.run(id);
      const targets = branch ? (["human"] as Target[]) : this.targets(graph, now.cursor, node.id, outcome);
      const text = (reply.trim() || `${node.role} finished without a reply`).slice(0, 1000);
      const sent = parent ? await relay.send(node, parent, targets, text) : [];
      const handoffs: Record<string, string> = {};
      for (const [i, target] of targets.entries()) {
        const message = sent[i];
        if (!message) continue;
        await this.update(id, {}, "handoff.sent", { from: node.id, to: target === "human" ? "human" : target.id, message: message.id, recipient: message.recipient, text });
        if (target !== "human") {
          if (message.recipient === "human") throw new BudgetSpent(`The handoff from ${node.role} to ${target.role} spent its budget`);
          handoffs[target.id] = message.id;
        }
      }
      const finished = { ...attempt, status: outcome === "success" ? "succeeded" : "failed" } as const;
      if (branch) {
        await this.update(id, (c) => ({ branchResults: { ...c.branchResults, [node.id]: outcome } }), "attempt.finished", { node: node.id, outcome }, finished);
      } else {
        await this.update(id, (c) => ({ handoffs: { ...c.handoffs, ...handoffs } }), "handoff.recorded", { node: node.id });
        await this.route(id, graph, node.id, outcome, finished);
      }
      return outcome;
    };
    try {
      await this.update(id, { status: "running" }, "run.resumed", { base: cursor.base });
      for (;;) {
        const c = (await this.store.run(id)).cursor,
          node = graph.nodes.find((n) => n.id === c.nodeId)!;
        await consume(node.id);
        if (node.kind === "end") {
          const status = c.lastFailed ? "failed" : "succeeded";
          if (removing) {
            const events = c.lastFailed ? await this.store.events(id) : [],
              failed = events.findLast((e) => e.type === "attempt.finished" && e.data.outcome === "failure")?.data.node,
              reason = events.findLast((e) => e.type === "handoff.sent" && e.data.from === failed)?.data.text;
            await this.recordRemoval(id, c.lastFailed ? "failed" : c.gone ? "gone" : "passed", typeof reason === "string" ? reason : null);
          }
          await this.update(id, { status }, "run." + status);
          break;
        }
        if (node.kind === "gate") {
          await this.update(id, { status: "waiting" }, "gate.waiting", { node: node.id });
          break;
        }
        if (node.kind === "fanout") {
          const pending = graph.edges.filter((e) => e.from === node.id && !c.branchResults?.[e.to]);
          for (const e of pending) await consume(e.to);
          const results = await Promise.allSettled(pending.map((e) => perform(graph.nodes.find((v) => v.id === e.to) as AgentNode, true)));
          for (const r of results) if (r.status === "rejected") throw r.reason;
          await this.update(
            id,
            (current) => ({ nodeId: node.join, completed: [...new Set([...(current.completed ?? []), node.id, ...Object.keys(current.branchResults ?? {})])] }),
            "fanout.joined",
            { node: node.id },
          );
          continue;
        }
        if (node.kind === "join") {
          await leave(node.id, c, joinOutcome(c.branchResults), async () => {
            const verdicts = await this.verdicts(id, c);
            return { cause: `${verdicts.map((v) => v.node).join(" and ")} failed`, verdicts };
          });
          continue;
        }
        if (node.role === "forecaster") {
          await forecast(node);
          continue;
        }
        await perform(node, false);
      }
    } catch (e) {
      const reason = String(e instanceof Error ? e.message : e).slice(-1024);
      if (removing) await this.recordRemoval(id, "failed", reason).catch(() => {});
      await this.update(id, { status: "failed" }, "run.failed", { reason }).catch(() => {});
    } finally {
      clearTimeout(timer);
      this.active.delete(id);
    }
  }
}
