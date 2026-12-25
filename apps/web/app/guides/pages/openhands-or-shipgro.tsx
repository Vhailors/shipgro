import type { Guide } from "../guides";

function Body() {
  return (
    <>
      <p className="post-lead">
        Take OpenHands if your team wants a general workspace for coding agents: it is more mature and runs on more
        systems. Take ShipGro if your team ships one GitHub project and wants every change to stop for a person’s approval,
        and every release to be checked.
      </p>

      <h2>The same questions for both</h2>
      <div className="wide">
        <table>
          <thead><tr><th scope="col" /><th scope="col">OpenHands</th><th scope="col">ShipGro</th></tr></thead>
          <tbody>
            <tr>
              <th scope="row">Price for five people</th>
              <td>$500 a month on Teams, which includes 10 users. The free version has one shared identity</td>
              <td>$0. There is no paid plan</td>
            </tr>
            <tr>
              <th scope="row">Accounts and roles</th>
              <td>User accounts, roles and single sign-on on Teams</td>
              <td>Owner, operator, reviewer and viewer. The setup we ship signs in one sample user; you connect your own sign-in service for more</td>
            </tr>
            <tr>
              <th scope="row">Systems</th>
              <td>macOS, Windows and Linux; a free hosted version for one user</td>
              <td>Linux with Docker</td>
            </tr>
            <tr>
              <th scope="row">Agents</th>
              <td>Its own agent with any model, Claude Code, Codex, Gemini CLI, Pi or OpenCode</td>
              <td>Claude Code or Codex</td>
            </tr>
            <tr>
              <th scope="row">Isolation</th>
              <td>On your machine by default; a container if you choose Docker</td>
              <td>Always a new sandbox for each step</td>
            </tr>
            <tr>
              <th scope="row">Issue to pull request</th>
              <td>Yes, from GitHub, GitLab, Jira or Linear, as a draft or ready for review</td>
              <td>From a change you create in its project room, always as a draft on GitHub</td>
            </tr>
            <tr>
              <th scope="row">Who merges</th>
              <td>You, or an automation that merges when the checks pass</td>
              <td>You. ShipGro cannot merge</td>
            </tr>
            <tr>
              <th scope="row">After the release</th>
              <td>We found no built-in check of the live commit in the pages listed below</td>
              <td>Compares the live commit with the approved one and opens an incident if they differ</td>
            </tr>
            <tr>
              <th scope="row">Licence</th>
              <td>MIT for Agent Canvas</td>
              <td>AGPL-3.0</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2>Where OpenHands is better</h2>
      <p>
        For most teams’ daily work it covers more: conversations with an agent, schedules, many models, several code hosts and
        paid support. Its guide “Software Factory” even sets up triage, development, review and merging as four
        automations. ShipGro has been public only since December 2026.
      </p>

      <h2>Where ShipGro is better</h2>
      <p>
        You do not assemble the process; it is the product. Every agent run includes a reviewer and a tester, the
        approval sits in front of GitHub, and the work does not end at the pull request. Once
        a release is healthy, ShipGro can start a launch post for the followers of one locked Mastodon account and, for seven
        days, count the visits of people who agree to it.
      </p>

      <h2>A test that takes one afternoon</h2>
      <p>
        Pick a small change you have already made by hand. Give the same brief to both tools and compare three things: how long
        you spent reading, what the reviewer missed, and whether you could say afterwards which commit was live. You can
        also use both, since each hands you an ordinary pull request.
      </p>

      <h2>When neither fits</h2>
      <p>
        Both send your code to a model. If it may not leave your network and you have no model of your own, take neither. And
        if nobody on the team wants to run a server, ShipGro is out; OpenHands hosts a free version, but for one user only.
      </p>

      <h2>Sources</h2>
      <p>All read on 24 and 25 December 2026. Prices are in US dollars and can change.</p>
      <ul>
        <li><a href="https://openhands.dev/pricing">OpenHands: pricing</a></li>
        <li><a href="https://docs.openhands.dev/overview/introduction">OpenHands: products</a></li>
        <li><a href="https://docs.openhands.dev/openhands/usage/agent-canvas/setup">OpenHands: install Agent Canvas</a></li>
        <li><a href="https://docs.openhands.dev/openhands/usage/agent-canvas/acp-agents">OpenHands: other agents it runs</a></li>
        <li><a href="https://docs.openhands.dev/openhands/usage/agent-canvas/prebuilt/issue-to-pr">OpenHands: issue to pull request</a></li>
        <li><a href="https://docs.openhands.dev/openhands/usage/use-cases/software-factory">OpenHands: Software Factory</a></li>
        <li><a href="https://github.com/Vhailors/shipgro">ShipGro: source and setup</a></li>
      </ul>
    </>
  );
}

export const guide: Guide = {
  slug: "openhands-or-shipgro",
  title: "OpenHands or ShipGro for a small team?",
  description:
    "OpenHands and ShipGro compared for a small team: price for five people, accounts, systems, isolation, who merges and what happens after the release.",
  Body,
};
