// Derived from YAAO's server/engine.ts (Apache License 2.0, see ../NOTICE). Changed for Shipgro: runs live in Postgres
// (store.ts) instead of a local journal, every agent step is dispatched to the paired runner's sandbox, steps hand off
// through the project room's message relay, and the owner-question, skill and tool parts are left out.
import { randomUUID } from "node:crypto";
import { StepJob, type ContainmentReceipt, type RoleAgents, type StepResult } from "../../contracts/src/index.ts";
import { STEP_LIMIT, joinOutcome, nextStep, type AgentNode, type Attempt, type Cursor, type Workflow } from "./workflow.ts";
import { instructions, roleWorkflow, stageOf, verdict } from "./roles.ts";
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
  /** Stores a writing step's diff as an artifact of the change, which the room's review thread shows. */
  saveDiff: (change: string, diff: Buffer, base: string) => Promise<{ artifact: string; sha256: string; bytes: number }>;
  readDiff: (artifact: string) => Promise<Buffer>;
  title: (change: string) => Promise<string>;
  durationMs?: number;
  stepMs?: number;
};
/** The handoff a step's relay refused to pass on, because its thread spent its budget. */
export class BudgetSpent extends Error {}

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
  /** Starts a run of the four roles on a change, each with the agent chosen for it, from the runner's commit base. */
  async start(change: string, agents: RoleAgents, actor: string, base: string) {
    const graph = roleWorkflow(agents),
      id = randomUUID(),
      entry = graph.nodes.find((n) => n.id === graph.entry) as AgentNode;
    // Created before its thread opens, so a refused second run of a change leaves no message in the room.
    await this.store.create(id, change, actor, graph, { status: "queued", nodeId: graph.entry, base }, { agents, base });
    const root = await this.options.relay.open(change, actor, entry, `Plan ${await this.options.title(change)}`);
    await this.update(id, { handoffs: { [entry.id]: root } }, "handoff.opened", { node: entry.id, message: root });
    void this.execute(id).catch(() => {});
    return id;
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
  /**
   * Sends the work back to an agent with the failing verdicts. Each repair opens a thread of its own with the relay's
   * whole budget: a branch's verdict already sits at depth 3 of the run's first thread, one hop short of the relay's depth
   * limit, so a reply there could never reach the checks again.
   */
  private async repair(id: string, change: string, cursor: Cursor, join: string, to: AgentNode, repair: number, of: number) {
    const events = await this.store.events(id),
      failed = Object.entries(cursor.branchResults ?? {}).filter(([, result]) => result === "failure").map(([node]) => node);
    const verdicts = failed.map((node) => {
      const reply = events.findLast((e) => e.type === "handoff.sent" && e.data.from === node && e.data.to === "human")?.data.text;
      return { node, reply: typeof reply === "string" ? reply : "no reply" };
    });
    const label = `Repair ${repair} of ${of}`;
    // The room keeps 1000 characters a message, so each verdict gets an equal part of what the heading leaves.
    const heading = `${label} for ${await this.options.title(change)}: ${failed.join(" and ")} failed.`,
      part = Math.max(0, Math.floor((1000 - heading.length) / Math.max(1, verdicts.length)) - 2);
    const text = [heading, ...verdicts.map((v) => `${v.node}: ${v.reply}`.slice(0, part))].join("\n").slice(0, 1000);
    const { actor } = await this.store.run(id);
    const message = await this.options.relay.open(change, actor, to, text);
    await this.update(id, {}, "repair.started", { node: to.id, label, repair, of, verdicts, message });
    await this.update(id, (c) => ({ handoffs: { ...c.handoffs, [to.id]: message } }), "handoff.sent", { from: join, to: to.id, message, recipient: "agent:" + stageOf(to), text });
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
    const title = await this.options.title(change);
    const perform = async (node: AgentNode, branch: boolean) => {
      const before = await this.store.run(id);
      const number = 1 + (await this.store.events(id)).filter((e) => e.type === "attempt.started" && e.data.node === node.id).length;
      const attempt = { nodeId: node.id, number };
      await this.update(id, {}, "attempt.started", { node: node.id, agent: node.agent, role: node.role }, { ...attempt, status: "running" });
      const parent = before.cursor.handoffs?.[node.id];
      const handoff = parent ? (await this.store.events(id)).find((e) => e.type === "handoff.sent" && e.data.message === parent)?.data.text : undefined;
      let outcome: "success" | "failure",
        reply: string,
        receipt: ContainmentReceipt | undefined;
      try {
        const diff = before.cursor.diff ? (await this.options.readDiff(before.cursor.diff.artifact)).toString("base64") : undefined;
        const job = StepJob.parse({
          id: randomUUID(),
          run: id,
          node: node.id,
          role: node.role,
          agent: node.agent,
          access: node.access,
          prompt: instructions(node, title, typeof handoff === "string" ? handoff : undefined),
          base: before.cursor.base,
          diff,
          timeoutMs: Math.min(this.options.stepMs ?? 900000, Math.max(1000, deadline - Date.now())),
        });
        const result = await this.options.dispatch(job, ctrl.signal);
        receipt = result.receipt;
        reply = result.reply;
        outcome = result.outcome === "success" ? verdict(node, reply) : "failure";
        if (receipt) await this.update(id, {}, "step.receipt", { node: node.id, receipt });
        if (node.access === "write" && outcome === "success") {
          if (!result.diff) {
            outcome = "failure";
            reply = "The builder changed no files.";
          } else {
            const saved = await this.options.saveDiff(change, Buffer.from(result.diff, "base64"), before.cursor.base);
            await this.update(id, { diff: saved }, "diff.saved", { node: node.id, ...saved });
          }
        }
      } catch (e) {
        check();
        outcome = "failure";
        reply = e instanceof Error ? e.message.slice(0, 1000) : "Step failed";
      }
      check();
      // The reply travels on as the next steps' handoff, or to a person where the run stops for one.
      const now = await this.store.run(id);
      const targets = branch ? (["human"] as Target[]) : this.targets(graph, now.cursor, node.id, outcome);
      const text = (reply.trim() || `${node.role} finished without a reply`).slice(0, 1000);
      const sent = parent ? await this.options.relay.send(node, parent, targets, text) : [];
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
          const outcome = joinOutcome(c.branchResults),
            step = nextStep(graph, c.retryCounts, node.id, outcome)!,
            back = graph.nodes.find((n) => n.id === step.to);
          const of = step.edge.maxRetries,
            used = step.retryCounts["edge" + step.index] ?? 0;
          if (of && step.counted && back?.kind === "agent") await this.repair(id, change, c, node.id, back, used, of);
          await this.route(id, graph, node.id, outcome, undefined, of ? { repair: used, of, ...(step.exhausted ? { exhausted: true } : {}) } : {});
          continue;
        }
        await perform(node, false);
      }
    } catch (e) {
      await this.update(id, { status: "failed" }, "run.failed", { reason: String(e instanceof Error ? e.message : e).slice(-1024) }).catch(() => {});
    } finally {
      clearTimeout(timer);
      this.active.delete(id);
    }
  }
}
