import type { Guide } from "../guides";

function Body() {
  return (
    <>
      <p className="post-lead">
        They differ most in who has the last word. SWE-AF splits one goal over many parallel agents, Robin works from
        issues and chat, Symphony hands each issue to Codex, and ShipGro stops every change at a person before it opens a
        draft pull request.
      </p>

      <h2>Four open-source orchestrators by the same criteria</h2>
      <div className="wide">
        <table>
          <thead>
            <tr>
              <th scope="col" /><th scope="col">ShipGro</th><th scope="col">SWE-AF</th><th scope="col">Robin (Open SWE)</th><th scope="col">Symphony</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Roles</th>
              <td>Planner, builder, reviewer, tester</td>
              <td>Product manager, architect, coder, reviewer, tester, merger and more</td>
              <td>One agent that plans and builds with helpers; separate reviewers</td>
              <td>None built in; one Codex session per issue follows your workflow file</td>
            </tr>
            <tr>
              <th scope="row">Agents</th>
              <td>Codex, Claude Code</td>
              <td>Claude Code, Codex, OpenCode, AForge, Command Code</td>
              <td>Its own, on the model you choose</td>
              <td>Codex</td>
            </tr>
            <tr>
              <th scope="row">Isolation</th>
              <td>A new sandbox per step that reaches only the model host</td>
              <td>A Git worktree per issue</td>
              <td>A Linux sandbox per thread, from LangSmith by default</td>
              <td>A workspace per issue with Codex’s sandbox</td>
            </tr>
            <tr>
              <th scope="row">How it ends</th>
              <td>Your approval, then a draft pull request; it never merges</td>
              <td>A pull request marked ready for review; it has no draft step</td>
              <td>A draft pull request; can merge after people approve in review</td>
              <td>Your workflow decides; its demo lands accepted pull requests</td>
            </tr>
            <tr>
              <th scope="row">Needs</th>
              <td>Linux, Docker, Node 24</td>
              <td>Python 3.12 and the AgentField server</td>
              <td>LangChain’s Managed Deep Agents to run it as it is</td>
              <td>Codex and an issue tracker</td>
            </tr>
            <tr>
              <th scope="row">Licence</th>
              <td>AGPL-3.0</td>
              <td>Apache-2.0</td>
              <td>MIT</td>
              <td>Apache-2.0</td>
            </tr>
            <tr>
              <th scope="row">Its own word on maturity</th>
              <td>New in December 2026; public run made with a scripted agent</td>
              <td>Public beta</td>
              <td>Under active development, expect breaking changes</td>
              <td>Engineering preview for trusted environments</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2>Pick SWE-AF for one large goal</h2>
      <p>
        It breaks a goal into issues, works on them in parallel and can resume after a crash. It is also the one with a
        published bill, for a build in February 2026: ten issues, 79 agent calls, $19.23. ShipGro does not split a goal: each
        change goes through the roles on its own. It has no such figure yet.
      </p>

      <h2>Pick Robin if the work arrives in Slack or Linear</h2>
      <p>
        It answers in the places where your team already writes, and it keeps watching a pull request after opening it. The
        price is a dependency on LangChain’s services, unless you adapt the code.
      </p>

      <h2>Pick Symphony to work through a board</h2>
      <p>
        It polls Linear, GitHub Issues, Jira, Asana or GitLab and keeps Codex on each issue until it is done. OpenAI publishes it as a
        specification and an experimental version, so expect to shape it yourself.
      </p>

      <h2>Pick ShipGro when approval and release matter most</h2>
      <p>
        The four roles are fixed, each step leaves a receipt, and the tool goes on after the pull request: it checks that
        the live site answers with the commit you approved. It handles one GitHub repository per installation, which rules
        it out for changes that span several.
      </p>

      <h2>Sources</h2>
      <p>All read on 24 and 25 December 2026.</p>
      <ul>
        <li><a href="https://github.com/Agent-Field/SWE-AF">SWE-AF: README, with the cost table</a></li>
        <li><a href="https://github.com/Agent-Field/SWE-AF/blob/main/docs/ARCHITECTURE.md">SWE-AF: architecture, for the roles</a>; it still says “draft PR”</li>
        <li><a href="https://github.com/Agent-Field/SWE-AF/blob/main/swe_af/execution/schemas.py">SWE-AF: settings, with the pull request default</a></li>
        <li><a href="https://github.com/Agent-Field/agentfield/pull/179">SWE-AF: the pull request behind the bill</a>, opened 16 February 2026 and closed unmerged</li>
        <li><a href="https://github.com/langchain-ai/open-swe">Robin (Open SWE): README</a></li>
        <li><a href="https://github.com/langchain-ai/open-swe/blob/main/docs/CUSTOMIZATION.md">Robin: customization, with draft pull requests</a></li>
        <li><a href="https://github.com/langchain-ai/open-swe/blob/main/docs/reference/human-review.md">Robin: human review and merging</a></li>
        <li><a href="https://github.com/openai/symphony">Symphony: README</a></li>
        <li><a href="https://github.com/openai/symphony/blob/main/elixir/README.md">Symphony: trackers and sandbox</a></li>
        <li><a href="https://github.com/Vhailors/shipgro#agent-engine">ShipGro: agent engine</a></li>
      </ul>
    </>
  );
}

export const guide: Guide = {
  slug: "coding-agent-orchestrators-compared",
  title: "Open-source coding agent orchestrators compared",
  description:
    "ShipGro, SWE-AF, Robin (Open SWE) and Symphony side by side: roles, agents, isolation, who merges, what each needs, and which one suits which work.",
  Body,
};
