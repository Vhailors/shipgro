// Derived from YAAO's shared/workflow.ts (Apache License 2.0, see ../NOTICE). Changed for Shipgro: agent nodes name a
// role and one of the runner's agents instead of a provider, the judge, check and owner-question parts are left out,
// and a run's cursor carries its handoffs and saved diff.
import { z } from "zod";
import { Agent, EngineRole } from "../../contracts/src/index.ts";

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).refine((v) => !(v in Object.prototype));
const prompt = z.string().trim().min(1).max(16000);
const node = z.discriminatedUnion("kind", [
  z.strictObject({ id, kind: z.literal("agent"), role: EngineRole, agent: Agent, prompt, access: z.enum(["read", "write"]), /** Runs on the project with the change taken out again. */ without: z.literal(true).optional() }),
  z.strictObject({ id, kind: z.literal("gate") }),
  z.strictObject({ id, kind: z.literal("end") }),
  z.strictObject({ id, kind: z.literal("fanout"), join: id }),
  z.strictObject({ id, kind: z.literal("join") }),
]);
const graphSchema = z.strictObject({
  version: z.literal(1),
  /** A removal run tests a merged change's removal against a later commit; any other run builds a change. */
  purpose: z.literal("removal").optional(),
  entry: id,
  nodes: z.array(node).min(1).max(256),
  edges: z
    .array(z.strictObject({ from: id, to: id, outcome: id, maxRetries: z.number().int().min(1).max(10).optional(), exhaustedTo: id.optional() }))
    .max(1024),
});
export type Workflow = z.infer<typeof graphSchema>;
export type AgentNode = Extract<Workflow["nodes"][number], { kind: "agent" }>;
const outcomes = { agent: ["success", "failure"], gate: ["approve", "reject"], join: ["success", "failure"], end: [], fanout: ["branch"] } as const;
function requireGraph(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
/** A graph every run can finish: each outcome has one edge, every node is reachable and every cycle is bounded. */
export function parseWorkflow(value: unknown): Workflow {
  const graph = graphSchema.parse(value),
    nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  requireGraph(nodes.size === graph.nodes.length && nodes.has(graph.entry), "Invalid node IDs or entry");
  for (const e of graph.edges) {
    requireGraph(nodes.has(e.from) && nodes.has(e.to) && (!e.exhaustedTo || nodes.has(e.exhaustedTo)), "Dangling edge");
    requireGraph(Boolean(e.maxRetries) === Boolean(e.exhaustedTo), "Retry needs a bound and exhaustion target");
  }
  for (const n of graph.nodes) {
    const edges = graph.edges.filter((e) => e.from === n.id),
      expected: readonly string[] = outcomes[n.kind];
    requireGraph(edges.every((e) => expected.includes(e.outcome)) && expected.every((o) => edges.some((e) => e.outcome === o)), "Invalid outcomes: " + n.id);
    if (n.kind === "fanout") {
      requireGraph(nodes.get(n.join)?.kind === "join" && edges.length >= 2 && new Set(edges.map((e) => e.to)).size === edges.length, "Invalid fanout");
      for (const edge of edges) {
        const branch = nodes.get(edge.to);
        // A branch reads only: two writers side by side would each make a diff, and only one can be the change.
        requireGraph(
          !edge.maxRetries &&
            branch?.kind === "agent" &&
            branch.access === "read" &&
            graph.entry !== branch.id &&
            graph.edges.filter((e) => e.to === branch.id).length === 1 &&
            graph.edges.every((e) => e.exhaustedTo !== branch.id),
          "Invalid branch",
        );
        requireGraph(graph.edges.filter((e) => e.from === branch.id).every((e) => e.to === n.join && !e.maxRetries), "Branches must settle at their join");
      }
    } else requireGraph(edges.length === expected.length, "Ambiguous outcomes");
    if (n.kind === "join") {
      const owners = graph.nodes.filter((p) => p.kind === "fanout" && p.join === n.id);
      requireGraph(owners.length === 1 && graph.entry !== n.id, "Join needs one fanout");
      const branches = graph.edges.filter((e) => e.from === owners[0]!.id).map((e) => e.to);
      requireGraph(graph.edges.every((e) => e.exhaustedTo !== n.id && (e.to !== n.id || branches.includes(e.from))), "Unexpected join predecessor");
    }
  }
  const seen = new Set<string>();
  const reach = (k: string) => {
    if (seen.has(k)) return;
    seen.add(k);
    for (const e of graph.edges.filter((e) => e.from === k)) {
      reach(e.to);
      if (e.exhaustedTo) reach(e.exhaustedTo);
    }
  };
  reach(graph.entry);
  requireGraph(seen.size === nodes.size, "Unreachable node");
  const visiting = new Set<string>(),
    done = new Set<string>();
  const terminates = (k: string) => {
    if (done.has(k)) return;
    requireGraph(!visiting.has(k), "Unbounded cycle");
    visiting.add(k);
    for (const e of graph.edges.filter((e) => e.from === k)) terminates(e.exhaustedTo ?? e.to);
    visiting.delete(k);
    done.add(k);
  };
  for (const k of nodes.keys()) terminates(k);
  return graph;
}
// Where an outcome leads now: a bounded retry edge that has used up its retries takes its exhaustion route instead.
export function destination(graph: Workflow, retryCounts: Record<string, number> | undefined, node: string, outcome: string) {
  const index = graph.edges.findIndex((e) => e.from === node && e.outcome === outcome);
  if (index < 0) return undefined;
  const edge = graph.edges[index]!,
    exhausted = !!edge.maxRetries && (retryCounts?.["edge" + index] ?? 0) >= edge.maxRetries;
  return { index, edge, exhausted, to: exhausted ? edge.exhaustedTo! : edge.to };
}
const failing = ["failure", "reject"];
// A run fails when it would enter step STEP_LIMIT + 1, counting each branch and every step across gates.
export const STEP_LIMIT = 256;
// The one next-step rule. A bounded retry edge counts each time it is taken until its bound; then destination exhausts it.
export function nextStep(graph: Workflow, retryCounts: Record<string, number> | undefined, node: string, outcome: string) {
  const found = destination(graph, retryCounts, node, outcome);
  if (!found) return undefined;
  const counts = { ...retryCounts },
    key = "edge" + found.index,
    counted = !!found.edge.maxRetries && !found.exhausted;
  if (counted) counts[key] = (counts[key] ?? 0) + 1;
  return { ...found, counted, retryCounts: counts, failed: failing.includes(outcome) };
}
// A join settles as failure when any branch it waited for failed.
export const joinOutcome = (branchResults: Record<string, "success" | "failure"> | undefined) =>
  Object.values(branchResults ?? {}).includes("failure") ? "failure" : "success";
export const RunStatus = z.enum(["queued", "running", "waiting", "interrupted", "succeeded", "failed"]);
export const cursorSchema = z.strictObject({
  status: RunStatus,
  nodeId: id,
  completed: z.array(id).optional(),
  steps: z.number().int().nonnegative().optional(),
  base: z.string().regex(/^[0-9a-f]{40}$/),
  branchResults: z.record(id, z.enum(["success", "failure"])).optional(),
  lastFailed: z.boolean().optional(),
  retryCounts: z.record(id, z.number().int().nonnegative()).optional(),
  /** The room message each agent node reads as its handoff, by node id. */
  handoffs: z.record(id, z.uuid()).optional(),
  /** The newest diff a writing step saved: its artifact, which later steps start from. */
  diff: z.strictObject({ artifact: z.uuid(), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive() }).optional(),
  /** A removal run: the SHA-256 of the change being taken out. */
  feature: z.string().optional(),
  /** A removal run whose diff still has to be merged into base; unset once a diff that fits base is saved. */
  removal: z.strictObject({ mode: z.enum(["undo", "refit"]), from: z.string().regex(/^[0-9a-f]{40}$/) }).optional(),
  /** A removal run that found nothing left to take out. */
  gone: z.boolean().optional(),
});
export type Cursor = z.infer<typeof cursorSchema>;
export const attemptSchema = z.strictObject({
  nodeId: id,
  number: z.number().int().positive(),
  status: z.enum(["running", "succeeded", "failed", "cancelled", "interrupted"]),
});
export type Attempt = z.infer<typeof attemptSchema>;
