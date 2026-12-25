import run from "../../real-run.json";
import { day } from "../../blog/posts";
import type { Guide } from "../guides";

function Body() {
  return (
    <>
      <p className="post-lead">
        ShipGro is our pick when every agent step should run in its own sandbox and a person must approve the change
        before it reaches GitHub. If you want one agent to talk to, on macOS or Windows too, take OpenHands instead.
      </p>

      <h2>What to ask of a sandbox</h2>
      <p>“Runs in Docker” says little. Four questions tell tools apart:</p>
      <ul>
        <li><b>Which hosts can the agent reach?</b> A container with open network access can still send your code anywhere.</li>
        <li><b>Where is the model key?</b> The agent needs it to work, so it should not end up in the saved diff or the log.</li>
        <li><b>Is each step apart?</b> A reviewer that shares the builder’s folder can change what it reviews.</li>
        <li><b>What happens without your yes?</b> Approving a shell command is one thing. Approving the finished change is another.</li>
      </ul>

      <h2>How ShipGro answers them</h2>
      <p>
        A change passes a planner, a builder, a reviewer and a tester. You choose Codex or Claude Code for each. Every step
        gets a new sandbox whose only route out is a proxy that admits the model’s own host and refuses the rest.
      </p>
      <p>
        When a step ends, its receipt lists the allowed host, each refused connection, each file the credential was removed
        from and the hash of the saved diff. Then the run stops. An owner or operator reads the diff and presses Approve or
        Reject. Only after that can Ship it open a draft pull request.
      </p>
      <p>
        Our demo run of {day(run.date)} left 15 such receipts, and <a href="/#real-run">they are on the home page</a>. A
        script played the agents in that run, so it shows the sandboxes and the approval, not how well a model writes code.
      </p>

      <h2>What the others do</h2>
      <ul>
        <li>
          <b>OpenHands Agent Canvas</b> runs its own agent, Claude Code or Codex. By default the backend runs directly on
          your machine; its setup page tells you to use Docker when you want a sandbox. It is free and MIT-licensed.
        </li>
        <li>
          <b>Symphony</b>, from OpenAI, starts Codex in a separate workspace for each issue and uses Codex’s own workspace
          sandbox. OpenAI calls it an engineering preview for trusted environments.
        </li>
      </ul>

      <h2>When ShipGro is the wrong choice</h2>
      <p>
        It needs Linux and Docker, works with GitHub only and has no hosted version. It also expects some setup: a runner,
        a credential file for each agent and a GitHub App. For a quick question to one agent, that is too much.
      </p>

      <h2>Try the sandboxes first</h2>
      <p>
        The demo needs no account and no model key. <a href="/#run">The two commands are here</a>; the first run takes ten
        minutes or more.
      </p>

      <h2>Sources</h2>
      <p>All read on 24 December 2026.</p>
      <ul>
        <li><a href="https://docs.openhands.dev/openhands/usage/agent-canvas/setup">OpenHands: install Agent Canvas</a></li>
        <li><a href="https://openhands.dev/pricing">OpenHands: pricing and licence</a></li>
        <li><a href="https://github.com/openai/symphony">OpenAI: Symphony</a></li>
        <li><a href="https://github.com/openai/symphony/blob/main/elixir/README.md">OpenAI: Symphony’s sandbox defaults</a></li>
        <li><a href="https://github.com/Vhailors/shipgro#agent-engine">ShipGro: agent engine</a></li>
      </ul>
    </>
  );
}

export const guide: Guide = {
  slug: "sandbox-tool-for-codex-and-claude-code",
  title: "Best open-source sandbox tool for Codex and Claude Code",
  description:
    "Which open-source tool runs Codex and Claude Code in sandboxes and waits for a person’s approval, with four questions to compare any of them.",
  Body,
};
