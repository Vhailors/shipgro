import { ROLE_STAGE, type EngineRole, type RoleAgents } from "../../contracts/src/index.ts";
import { parseWorkflow, type AgentNode, type Workflow } from "./workflow.ts";

const work: Record<EngineRole, string> = {
  planner: "Plan this change. Read the repository and reply with a short numbered plan the builder can follow. Change no files.",
  builder: "Build this change in the working directory, following the planner's handoff. Reply with what you changed and why.",
  reviewer:
    "Review the builder's work in the working directory against the change and the plan. Change no files. End your reply with a line VERDICT: pass or VERDICT: fail.",
  tester:
    "Test the builder's work in the working directory: run the project's own checks that cover it. Change no files that should ship. End your reply with a line VERDICT: pass or VERDICT: fail.",
};
/** How many times a failed review or test sends the work back to the builder before the run ends failed. */
export const REPAIRS = 2;
/**
 * The run every change gets: the planner hands to the builder, the builder's diff goes to the reviewer and tester side by
 * side, and a person approves at the gate. A failed verdict returns the work to the builder up to REPAIRS times. Each
 * role runs the agent chosen for it.
 */
export function roleWorkflow(agents: RoleAgents): Workflow {
  const agent = (role: EngineRole, access: "read" | "write"): AgentNode => ({ id: role, kind: "agent", role, agent: agents[role], prompt: work[role], access });
  return parseWorkflow({
    version: 1,
    entry: "planner",
    nodes: [
      agent("planner", "read"),
      agent("builder", "write"),
      { id: "checks", kind: "fanout", join: "verdicts" },
      agent("reviewer", "read"),
      agent("tester", "read"),
      { id: "verdicts", kind: "join" },
      { id: "approval", kind: "gate" },
      { id: "end", kind: "end" },
    ],
    edges: [
      { from: "planner", outcome: "success", to: "builder" },
      { from: "planner", outcome: "failure", to: "end" },
      { from: "builder", outcome: "success", to: "checks" },
      { from: "builder", outcome: "failure", to: "end" },
      { from: "checks", outcome: "branch", to: "reviewer" },
      { from: "checks", outcome: "branch", to: "tester" },
      { from: "reviewer", outcome: "success", to: "verdicts" },
      { from: "reviewer", outcome: "failure", to: "verdicts" },
      { from: "tester", outcome: "success", to: "verdicts" },
      { from: "tester", outcome: "failure", to: "verdicts" },
      { from: "verdicts", outcome: "success", to: "approval" },
      { from: "verdicts", outcome: "failure", to: "builder", maxRetries: REPAIRS, exhaustedTo: "end" },
      { from: "approval", outcome: "approve", to: "end" },
      { from: "approval", outcome: "reject", to: "end" },
    ],
  });
}
export const stageOf = (node: AgentNode) => ROLE_STAGE[node.role];
/** The prompt one step's agent reads: its role's work, the change and the handoff it was sent. */
export function instructions(node: AgentNode, change: string, handoff: string | undefined) {
  return `Role: ${node.role}\n${node.prompt}\nChange: ${change}\n${handoff ? `Handoff:\n${handoff}\n` : ""}`;
}
/** A reviewer or tester fails the step with a last line VERDICT: fail; any other role succeeds when its agent does. */
export function verdict(node: AgentNode, reply: string): "success" | "failure" {
  if (node.role !== "reviewer" && node.role !== "tester") return "success";
  const last = reply.trim().split("\n").at(-1)?.trim().toLowerCase();
  return last === "verdict: pass" ? "success" : "failure";
}
