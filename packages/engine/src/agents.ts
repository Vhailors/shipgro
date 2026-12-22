// The Codex reader is derived from YAAO's server/agents.ts (Apache License 2.0, see ../NOTICE); the Claude Code and
// scripted adapters are new. All run inside the runner's sandbox (ADR 0001), where the container, not the agent's own
// permission prompts, is the boundary: each agent runs without prompts, and a read step's edits are discarded instead of saved.
import type { Agent } from "../../contracts/src/index.ts";

export type Adapter = {
  /** What `--version` must print for the probe to pass. */
  version: RegExp;
  /** Where the agent's home folder expects its credential file, under HOME=/tmp; none for an agent that needs none. */
  credential?: string;
  /** The agent's command line after the binary; the prompt arrives on standard input. */
  args: string[];
  /** Put before args, stops a turn once it has cost this many US dollars; absent where the agent has no such option. */
  budget?: (usd: number) => string[];
  /** Variables that keep the agent from calling home for anything but its model. */
  environment: Record<string, string>;
  reader: () => Reader;
};
export type Reader = {
  /** Reads one line of the agent's output; throws on a frame that says the turn failed. */
  line(text: string): void;
  /** The final reply once the agent settled, or why it did not. */
  result(): { settled: true; reply: string } | { settled: false; reason: string };
};
const json = (text: string): Record<string, any> | undefined => {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined;
  }
};
export const adapters: Record<Agent, Adapter> = {
  codex: {
    version: /^codex-cli /,
    credential: "/tmp/.codex/auth.json",
    args: ["exec", "--json", "--ephemeral", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox", "-"],
    environment: { CODEX_HOME: "/tmp/.codex" },
    reader() {
      let reply = "",
        settled = false,
        failed = "";
      return {
        line(text) {
          const e = json(text);
          if (!e) return;
          if (e.type === "item.completed" && e.item?.type === "agent_message") reply = String(e.item.text ?? "");
          if (e.type === "turn.completed") settled = true;
          if (e.type === "turn.failed" || e.type === "error") failed = "Codex reported a failed turn";
        },
        result: () => (settled && !failed ? { settled: true, reply } : { settled: false, reason: failed || "Codex did not finish its turn" }),
      };
    },
  },
  "claude-code": {
    version: /^\d+\.\d+\.\d+ \(Claude Code\)/,
    credential: "/tmp/.claude/.credentials.json",
    args: ["-p", "--output-format", "stream-json", "--verbose", "--dangerously-skip-permissions", "--no-session-persistence"],
    budget: (usd) => ["--max-budget-usd", String(usd)],
    // Telemetry, error reports, update checks and other calls beyond the model would each be a refused connection.
    environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1" },
    reader() {
      let result: { reply: string; error: boolean } | undefined;
      return {
        line(text) {
          const e = json(text);
          if (e?.type !== "result") return;
          const error = e.is_error === true || e.subtype !== "success";
          // A turn stopped at its budget has no reply, so its subtype is all that names the reason.
          result = { reply: String((error && !e.result ? e.subtype : e.result) ?? ""), error };
        },
        // An error result's text says why, such as a refused sign-in; the runner redacts it before it leaves.
        result: () =>
          result && !result.error
            ? { settled: true, reply: result.reply }
            : { settled: false, reason: result ? `Claude Code reported an error result: ${result.reply.slice(0, 300)}` : "Claude Code did not finish its turn" },
      };
    },
  },
  // The demo's agent (apps/demo/agent.sh) calls no model: its whole standard output is its reply, and it settles by
  // exiting with status 0, which the runner checks.
  scripted: {
    version: /^shipgro-scripted-agent /,
    args: [],
    environment: {},
    reader() {
      const lines: string[] = [];
      return {
        line(text) {
          if (lines.length < 200) lines.push(text);
        },
        result: () => ({ settled: true, reply: lines.join("\n").trim() }),
      };
    },
  },
};
