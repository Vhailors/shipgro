import type { Guide } from "../guides";

function Body() {
  return (
    <>
      <p className="post-lead">
        Yes. ShipGro runs a separate reviewer and tester agent on every change its builder makes, with your own Codex API key or
        Claude Code sign-in, and costs nothing itself. If you only want comments on pull requests that people write, Kodus or PR-Agent is the
        simpler choice.
      </p>

      <h2>Why two agents and not one</h2>
      <p>
        The agent that wrote the code is a poor judge of it, because it already believes the code works. In ShipGro the reviewer
        gets the diff in a sandbox of its own. The tester gets it in another and runs your checks. They work at the same
        time and do not see each other’s verdict first. You can also give one to Codex and the other to Claude Code.
      </p>
      <p>
        If either one fails the change, it goes back to the builder, twice at most; if it still fails, the run ends. Once both
        pass, one more agent names up to three ways the change could fail within a year, with a script for each one a sandbox can reproduce. The scripts run in a sandbox without a
        model, so a failure counts only when it really happens.
      </p>

      <h2>Free tools by the same criteria</h2>
      <div className="wide">
        <table>
          <thead>
            <tr><th scope="col" /><th scope="col">ShipGro</th><th scope="col">Kodus Community</th><th scope="col">PR-Agent</th></tr>
          </thead>
          <tbody>
            <tr><th scope="row">Reviews</th><td>Changes its own builder agent made</td><td>Any pull request</td><td>Any pull request</td></tr>
            <tr><th scope="row">Runs the tests</th><td>Yes, a tester agent does</td><td>Not named on the pages listed below</td><td>Not named on the pages listed below</td></tr>
            <tr><th scope="row">Your own model account</th><td>Codex with an API key, or Claude Code</td><td>A key for most providers</td><td>A key for most providers</td></tr>
            <tr><th scope="row">Code hosts</th><td>GitHub</td><td>GitHub, GitLab, Bitbucket, Azure DevOps, Forgejo</td><td>GitHub, GitLab, Bitbucket, Azure DevOps, Gitea</td></tr>
            <tr><th scope="row">Limits of the free version</th><td>No paid plan; one repository per installation, 1,000 changes per project by default</td><td>10 review rules and 3 plugins</td><td>None by plan</td></tr>
            <tr><th scope="row">Licence</th><td>AGPL-3.0</td><td>AGPL-3.0, with some files under its own licence</td><td>MIT</td></tr>
            <tr><th scope="row">Setup</th><td>Linux, Docker, a runner and a GitHub App</td><td>Your server, or hosted by Kodus</td><td>One workflow file</td></tr>
          </tbody>
        </table>
      </div>

      <h2>Where Kodus and PR-Agent are better</h2>
      <p>
        They review the code your team already writes, where it already is. PR-Agent starts with one workflow file; its README calls it a community-maintained legacy project of Qodo. Kodus learns
        your review rules and works on five code hosts. ShipGro cannot review a pull request that a colleague
        opened.
      </p>

      <h2>What you pay</h2>
      <p>
        The tokens. Kodus reports averages between $0.05 and $0.96 per review, depending on the model, for 17 November to
        16 December 2026. More agents mean more tokens; <a href="/guides/cost-of-a-self-hosted-coding-agent-workflow">our page on
        costs</a> shows how to work it out.
      </p>

      <h2>What no reviewer agent gives you</h2>
      <p>
        Responsibility. Every run that passes in ShipGro ends at a gate where a person reads the diff and the reports, then approves or
        rejects. Keep a step like that with any of the three.
      </p>

      <h2>Sources</h2>
      <p>All read on 24 and 25 December 2026.</p>
      <ul>
        <li><a href="https://github.com/kodustech/kodus-ai">Kodus: README</a></li>
        <li><a href="https://kodus.io/pricing/">Kodus: pricing, free limits and review costs</a></li>
        <li><a href="https://github.com/kodustech/kodus-ai/blob/main/license.md">Kodus: licence</a></li>
        <li><a href="https://github.com/The-PR-Agent/pr-agent">PR-Agent: README and licence</a></li>
        <li><a href="https://github.com/Vhailors/shipgro#agent-engine">ShipGro: agent engine and failure report</a></li>
      </ul>
    </>
  );
}

export const guide: Guide = {
  slug: "free-multi-agent-code-review",
  title: "Free multi-agent code review with your own model account",
  description:
    "Is there a free multi-agent code review and testing tool for your own model account? ShipGro, Kodus and PR-Agent compared, with limits and review costs.",
  Body,
};
