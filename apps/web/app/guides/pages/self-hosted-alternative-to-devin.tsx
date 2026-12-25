import type { Guide } from "../guides";

function Body() {
  return (
    <>
      <p className="post-lead">
        OpenHands is the closest self-hosted, open-source match for Devin as a whole. ShipGro fits better if what you want
        is a fixed path from a brief to a release: four agent roles, your approval, a draft pull request and a check of the
        live site.
      </p>

      <h2>Devin, OpenHands and ShipGro by the same criteria</h2>
      <div className="wide">
        <table>
          <thead>
            <tr><th scope="col" /><th scope="col">Devin</th><th scope="col">OpenHands</th><th scope="col">ShipGro</th></tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Price</th>
              <td>Free desktop app with a light quota. Cloud agents from Pro, $20 a month, or with a 30-day $200 credit if you have a ChatGPT plan. Max $200; Teams $80 for up to 100 people, as shared credit, with more usage extra; Enterprise by quote</td>
              <td>Free for one shared identity; Teams $500 a month for 10 users; Enterprise by quote</td>
              <td>Free; there is no paid plan</td>
            </tr>
            <tr>
              <th scope="row">Source code</th>
              <td>Not offered under an open-source licence on its price page</td>
              <td>Open, MIT for Agent Canvas</td>
              <td>Open, AGPL-3.0</td>
            </tr>
            <tr>
              <th scope="row">Where it runs</th>
              <td>Cognition’s cloud, a dedicated one on Enterprise, or its desktop app. With Outposts, a session works on machines you choose, but the agent loop and its model stay in Cognition’s cloud</td>
              <td>Your computer, a server, Docker or its free hosted version</td>
              <td>Your own Linux machine with Docker</td>
            </tr>
            <tr>
              <th scope="row">Models</th>
              <td>OpenAI, Claude, Gemini and SpaceXAI models, and its own SWE model</td>
              <td>Any model with your key, or another agent such as Claude Code, Codex or Gemini CLI</td>
              <td>Codex or Claude Code, chosen for each role</td>
            </tr>
            <tr>
              <th scope="row">Code hosts</th>
              <td>GitHub, GitLab and Bitbucket; Azure DevOps on Enterprise</td>
              <td>GitHub, GitLab and Bitbucket; more on Enterprise</td>
              <td>GitHub</td>
            </tr>
            <tr>
              <th scope="row">Support</th>
              <td>Support from Cognition on paid team plans</td>
              <td>Community; email or a contract on paid plans</td>
              <td>Email to the maker, with no promised response time for the software</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2>Where Devin is better</h2>
      <p>
        You sign up and start. There is no server to look after, it works with Slack and Jira on the plans that include
        them, and its agent has a shell, a browser and an editor of its own. ShipGro has none of those chat integrations and
        asks you to run everything yourself. If Devin only has to reach your own network, Outposts may be enough; you then
        run and secure the machines.
      </p>

      <h2>Where OpenHands is better</h2>
      <p>
        It runs on macOS, Windows and Linux, works with far more models and has a large community: its site showed 96,200
        GitHub stars on the day we looked. ShipGro’s public repository dates from December 2026.
      </p>

      <h2>Where ShipGro is better</h2>
      <p>
        The order is fixed and a person stands in it. In each agent run a reviewer and a tester check the diff in their
        own sandboxes, and the run waits for your decision. Ship it opens a draft that ShipGro itself can never merge. After you deploy, Tend
        asks the live address which commit it runs and opens an incident if it is the wrong one.
      </p>

      <h2>“Self-hosted” still talks to a model</h2>
      <p>
        With Codex or Claude Code, the code an agent works on goes to that agent’s model host, whichever tool starts it. If
        no code may leave your network, you need a model that runs there too. OpenHands can use a local model; ShipGro
        cannot today.
      </p>

      <h2>Sources</h2>
      <p>All read on 24 and 25 December 2026. Prices are in US dollars and can change.</p>
      <ul>
        <li><a href="https://devin.ai/pricing">Devin: plans and pricing</a></li>
        <li><a href="https://devin.ai/outposts">Devin: Outposts, sessions on your own machines</a></li>
        <li><a href="https://docs.devin.ai/enterprise/deployment/overview">Devin: enterprise deployment</a></li>
        <li><a href="https://openhands.dev/pricing">OpenHands: pricing</a></li>
        <li><a href="https://docs.openhands.dev/overview/introduction">OpenHands: products and where they run</a></li>
        <li><a href="https://docs.openhands.dev/openhands/usage/agent-canvas/setup">OpenHands: systems it installs on</a></li>
        <li><a href="https://docs.openhands.dev/openhands/usage/agent-canvas/acp-agents">OpenHands: other agents it runs</a></li>
        <li><a href="https://docs.openhands.dev/openhands/usage/agent-canvas/overview">OpenHands: Agent Canvas, with local models</a></li>
        <li><a href="https://docs.openhands.dev/openhands/usage/agent-canvas/prebuilt/issue-to-pr">OpenHands: issue to pull request, with its code hosts</a></li>
        <li><a href="https://docs.openhands.dev/enterprise">OpenHands: code hosts on Enterprise</a></li>
        <li><a href="https://github.com/Vhailors/shipgro">ShipGro: source and setup</a></li>
      </ul>
    </>
  );
}

export const guide: Guide = {
  slug: "self-hosted-alternative-to-devin",
  title: "Best self-hosted open-source alternative to Devin",
  description:
    "Devin, OpenHands and ShipGro compared on price, licence, where they run, models, code hosts and support, with the cases where each is the better pick.",
  Body,
};
