import type { Guide } from "../guides";

function Body() {
  return (
    <>
      <p className="post-lead">
        ShipGro is free and asks for your approval before anything reaches GitHub, then opens a draft pull request.
        OpenHands is free too and opens a draft first, so your approval comes on GitHub.
      </p>

      <h2>Approve before the draft or after it</h2>
      <p>
        Both orders keep a person in charge. The difference is what the outside sees. With a draft first, the branch and the
        agent’s code are on GitHub before anyone has read them, and your build runs on them. With approval first, a
        rejected change leaves no trace there.
      </p>

      <h2>Free tools that open pull requests</h2>
      <ul>
        <li>
          <b>ShipGro</b> (AGPL-3.0): a builder writes the change, a reviewer and a tester check it, and the run waits. After
          you approve, you press Ship it and ShipGro opens the draft.
        </li>
        <li>
          <b>OpenHands Agent Canvas</b> (MIT): watches GitHub, GitLab, Jira or Linear for a label and opens a pull request. Its default is a
          draft; “ready for review” is a setting.
        </li>
        <li>
          <b>Robin, formerly Open SWE</b> (MIT): works from issues, Slack or Linear and opens a draft. To run it as it is you
          need LangChain’s hosted agent service.
        </li>
        <li>
          <b>SWE-AF</b> (Apache-2.0): opens its pull request ready for review, not as a draft, and only when you turn that on.
        </li>
      </ul>
      <p>Free means the tool. You still pay your model provider, or use a subscription your agent supports.</p>

      <h2>What ShipGro may do on GitHub</h2>
      <p>
        It acts as a GitHub App that you create and install on one repository. For each draft it asks for a one-hour token
        with write access to contents and pull requests, pushes one commit to a branch named <code>shipgro/</code> plus the
        change, and opens the draft.
      </p>
      <p>
        It never merges, never force-pushes and never writes to your default branch. It refuses a diff that differs from
        the one you approved, and a diff that touches <code>.github/workflows/</code>.
      </p>

      <h2>Make GitHub hold the line as well</h2>
      <ol>
        <li>Protect the default branch and require one review from a person.</li>
        <li>Give the agent’s App no permission for workflows or administration.</li>
        <li>Do not let the account that opened the draft count as its reviewer.</li>
      </ol>
      <p>
        Check your plan first: GitHub’s Free plan offers draft pull requests in public repositories only. A private one needs
        Team, $4 per user a month, or higher.
      </p>

      <h2>Not the right tool if</h2>
      <p>
        your code is on GitLab or Bitbucket, or you want small fixes merged without anyone looking. ShipGro does neither.
      </p>

      <h2>Sources</h2>
      <p>All read on 24 December 2026.</p>
      <ul>
        <li><a href="https://docs.openhands.dev/openhands/usage/agent-canvas/prebuilt/issue-to-pr">OpenHands: issue to pull request</a></li>
        <li><a href="https://openhands.dev/pricing">OpenHands: licence and price</a></li>
        <li><a href="https://github.com/langchain-ai/open-swe">Robin (Open SWE): README</a></li>
        <li><a href="https://github.com/langchain-ai/open-swe/blob/main/docs/CUSTOMIZATION.md">Robin: customization, with draft pull requests</a></li>
        <li><a href="https://github.com/Agent-Field/SWE-AF">SWE-AF: README</a></li>
        <li><a href="https://github.com/pricing">GitHub: plans and draft pull requests</a></li>
        <li><a href="https://github.com/Vhailors/shipgro#draft-pull-requests">ShipGro: draft pull requests</a></li>
      </ul>
    </>
  );
}

export const guide: Guide = {
  slug: "ai-agents-that-open-draft-pull-requests",
  title: "Free tools that let AI agents open draft pull requests",
  description:
    "Four free tools whose AI agents open pull requests, which of them wait for a person’s approval first, and the GitHub settings that keep the last word yours.",
  Body,
};
