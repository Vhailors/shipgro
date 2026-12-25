import type { Guide } from "../guides";

function Body() {
  return (
    <>
      <p className="post-lead">
        The software can cost nothing; the model is the bill. Published averages from late 2026 put one AI code review
        at about $0.05 to $1. One build of ten issues with planning, review and tests cost $19.23 in February 2026.
      </p>

      <h2>The four parts of the bill</h2>
      <div className="wide">
        <table>
          <thead><tr><th scope="col">Part</th><th scope="col">Cost</th></tr></thead>
          <tbody>
            <tr><th scope="row">The workflow tool</th><td>ShipGro: $0. OpenHands: $0 for one shared identity, $500 a month for a team of ten</td></tr>
            <tr><th scope="row">The model</th><td>By tokens or by subscription; this is the part that grows</td></tr>
            <tr><th scope="row">The machine</th><td>$0 extra on a Linux computer you own. We have not measured the smallest one that works</td></tr>
            <tr><th scope="row">GitHub</th><td>$0 for a public repository. For draft pull requests in a private one, Team at $4 per user a month</td></tr>
          </tbody>
        </table>
      </div>
      <p>
        The GitHub line is easy to miss. ShipGro opens its pull requests as drafts, and GitHub’s Free plan has drafts for
        public repositories only.
      </p>

      <h2>Work out one change</h2>
      <p>
        Multiply the tokens by the price. Claude Opus 5.6 costs $4 per million tokens read and $20 per million written.
        A step that reads 30,000 tokens and writes 6,000 therefore costs $0.12 + $0.12 = $0.24. The same step costs $0.12 on
        Claude Sonnet 5.6 and well under one cent on Claude Haiku 5.5.
      </p>
      <p>
        ShipGro runs a planner, a builder, a reviewer and a tester, then an agent that writes a failure report: five steps.
        If each were the size above, one change on Opus would cost $1.20. That is arithmetic, not a measurement. A builder in
        a large repository reads far more, and each repair adds a builder, reviewer and tester step.
      </p>

      <h2>What others have measured</h2>
      <ul>
        <li>
          <b>Review only:</b> Kodus averaged its real reviews from 17 November to 16 December 2026. One review cost $0.05 with GLM
          Flash, $0.22 with Claude Haiku, $0.92 with Claude Opus and $0.96 with GPT Sol, and a pull request took 2.12
          reviews. For GPT Astra it had too few reviews to average and estimates $6.68.
        </li>
        <li><b>A whole build:</b> SWE-AF lists $19.23 for ten issues and 79 agent calls on Claude Haiku 4.5, in February 2026. The coder was 31% of it, the reviewer 18%.</li>
        <li><b>A person with an agent:</b> Anthropic gives an average of $13 per developer and active day for Claude Code in companies.</li>
      </ul>

      <h2>What the release check costs</h2>
      <p>
        Nothing in tokens. ShipGro’s Tend requests your live address once a second until it answers with the approved commit or the time is up. No model
        takes part.
      </p>

      <h2>Keep the bill in sight</h2>
      <ul>
        <li>Where a tool allows it, use the expensive model for one role and a cheap one for the rest. ShipGro lets you choose Codex or Claude Code for each role, but not the model.</li>
        <li>Limit the repairs. ShipGro stops after two for the checks and two for the failure report.</li>
        <li>Set a spending limit with the model provider. A limit there holds even when a tool misbehaves.</li>
        <li>Run ten real changes and divide. Your own average beats every number on this page.</li>
      </ul>
      <p>We have not published a run of ShipGro with a paid model yet, so we give no average of our own.</p>

      <h2>Sources</h2>
      <p>All read on 24 and 25 December 2026. Prices are in US dollars without tax.</p>
      <ul>
        <li><a href="https://platform.claude.com/docs/en/about-claude/pricing">Anthropic: model prices</a></li>
        <li><a href="https://code.claude.com/docs/en/costs">Anthropic: Claude Code costs</a></li>
        <li><a href="https://kodus.io/pricing/">Kodus: pricing and measured review costs</a></li>
        <li><a href="https://github.com/Agent-Field/SWE-AF">SWE-AF: cost by agent role</a></li>
        <li><a href="https://github.com/Agent-Field/agentfield/pull/179">SWE-AF: the pull request that build made</a>, opened 16 February 2026 and closed unmerged</li>
        <li><a href="https://openhands.dev/pricing">OpenHands: pricing</a></li>
        <li><a href="https://github.com/pricing">GitHub: plans and draft pull requests</a></li>
      </ul>
    </>
  );
}

export const guide: Guide = {
  slug: "cost-of-a-self-hosted-coding-agent-workflow",
  title: "What a self-hosted AI coding agent workflow costs",
  description:
    "The tool can be free, the model is the bill: dated prices and measured costs for AI coding agents with review and release checks, and how to work out yours.",
  Body,
};
