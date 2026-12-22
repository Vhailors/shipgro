import { MAX_SCENARIOS, MAX_SCRIPT, ROLE_STAGE, type EngineRole, type RoleAgents } from "../../contracts/src/index.ts";
import { parseWorkflow, type AgentNode, type Workflow } from "./workflow.ts";

const work: Record<EngineRole, string> = {
  planner: "Plan this change. Read the repository and reply with a short numbered plan the builder can follow. Change no files.",
  builder: "Build this change in the working directory, following the planner's handoff. Reply with what you changed and why.",
  reviewer:
    "Review the builder's work in the working directory against the change and the plan. Change no files. End your reply with a line VERDICT: pass or VERDICT: fail.",
  tester:
    "Test the builder's work in the working directory: run the project's own checks that cover it. Change no files that should ship. End your reply with a line VERDICT: pass or VERDICT: fail.",
  // The scripts run where no model can judge them, so everything a verdict needs has to be in the exit status.
  forecaster: `Write this change's incident report from the report date below, one year from now: the change shipped and later went wrong. The working directory holds the project with the change applied, and the change's diff is below. Name at most ${MAX_SCENARIOS} failures this change itself can cause, likeliest first, each with the exact state that triggers it, such as a record saved before a new field existed or a value over a limit. Leave out a failure you cannot trace to a line of the diff; an empty list is a valid report.
For each failure this sandbox can reproduce, write a POSIX shell script that sets the state up, runs the project's own code against it and exits with 10 when the failure happens, 0 when the state was set up and the failure did not happen, and 3 when the state could not be set up or what the change added is not there. Never decide by searching the source for text. Each script starts in a fresh copy of the project with no network, may run for 60 seconds and has at most 40 lines and ${MAX_SCRIPT} characters. Use null as the script for a failure that needs real traffic, real data or an outside service.
Keep the cost low: read at most five files beyond the diff and try each script at most once. Reply with this JSON object and nothing else:
{"scenarios": [{"failure": "what went wrong, in one sentence", "trigger": "the exact state that causes it", "signal": "what the owner would see after release, with a number and a time", "script": "the script, or null"}]}`,
};
const without =
  "The working directory is the project with this change taken out. Run the project's own checks and confirm that nothing of the change is left. Change no files that should ship. End your reply with a line VERDICT: pass or VERDICT: fail.";
const removal: Record<"builder" | "reviewer" | "tester", string> = {
  tester: without,
  builder:
    "Finish taking this change out of the project. The working directory is the project's newest commit with the change's removal merged in as far as it fits; where it does not, conflict markers show both sides, and a file only one side deleted is still there. Take out everything the change added, keep all later work and leave no conflict marker. Reply with what you changed and why.",
  reviewer:
    "Review the removal of this change in the working directory: everything the change added is gone, later work is kept and no conflict marker is left. Change no files. End your reply with a line VERDICT: pass or VERDICT: fail.",
};
/** How many times a failed review or test sends the work back to the builder before the run ends failed. */
export const REPAIRS = 2;
/**
 * The run every change gets: the planner hands to the builder, the builder's diff goes to the reviewer and tester side by
 * side, the forecaster predicts how the change could fail, and a person approves at the gate. A failed verdict returns the
 * work to the builder up to REPAIRS times, and so does a predicted failure that happened in the sandbox. Each role runs
 * the agent chosen for it. A change on loan reaches the gate only once the tester also passed the project with the change
 * taken out again.
 */
export function roleWorkflow(agents: RoleAgents, loan = false): Workflow {
  const agent = (role: EngineRole, access: "read" | "write"): AgentNode => ({ id: role, kind: "agent", role, agent: agents[role] ?? agents.tester, prompt: work[role], access });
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
      agent("forecaster", "read"),
      ...(loan ? [{ ...agent("tester", "read"), id: "removal", prompt: without, without: true as const }] : []),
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
      { from: "verdicts", outcome: "success", to: "forecaster" },
      { from: "forecaster", outcome: "success", to: loan ? "removal" : "approval" },
      { from: "forecaster", outcome: "failure", to: "builder", maxRetries: REPAIRS, exhaustedTo: "end" },
      ...(loan
        ? [
            { from: "removal", outcome: "success", to: "approval" },
            { from: "removal", outcome: "failure", to: "end" },
          ]
        : []),
      { from: "verdicts", outcome: "failure", to: "builder", maxRetries: REPAIRS, exhaustedTo: "end" },
      { from: "approval", outcome: "approve", to: "end" },
      { from: "approval", outcome: "reject", to: "end" },
    ],
  });
}
/**
 * The run that tests a merged change's removal against a later commit. The tester alone decides while the removal still
 * fits; when it does not, or the project fails without the change, the builder reworks it at most REPAIRS times and the
 * reviewer and tester check each rework. It has no gate, because a tested removal changes nothing by itself.
 */
export function removalWorkflow(agents: RoleAgents): Workflow {
  const agent = (id: string, role: "builder" | "reviewer" | "tester", access: "read" | "write"): AgentNode => ({ id, kind: "agent", role, agent: agents[role], prompt: removal[role], access });
  return parseWorkflow({
    version: 1,
    purpose: "removal",
    entry: "tester",
    nodes: [
      agent("tester", "tester", "read"),
      agent("builder", "builder", "write"),
      { id: "checks", kind: "fanout", join: "verdicts" },
      agent("reviewer", "reviewer", "read"),
      agent("retester", "tester", "read"),
      { id: "verdicts", kind: "join" },
      { id: "end", kind: "end" },
    ],
    edges: [
      { from: "tester", outcome: "success", to: "end" },
      { from: "tester", outcome: "failure", to: "builder" },
      { from: "builder", outcome: "success", to: "checks" },
      { from: "builder", outcome: "failure", to: "end" },
      { from: "checks", outcome: "branch", to: "reviewer" },
      { from: "checks", outcome: "branch", to: "retester" },
      { from: "reviewer", outcome: "success", to: "verdicts" },
      { from: "reviewer", outcome: "failure", to: "verdicts" },
      { from: "retester", outcome: "success", to: "verdicts" },
      { from: "retester", outcome: "failure", to: "verdicts" },
      { from: "verdicts", outcome: "success", to: "end" },
      { from: "verdicts", outcome: "failure", to: "builder", maxRetries: REPAIRS - 1, exhaustedTo: "end" },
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
