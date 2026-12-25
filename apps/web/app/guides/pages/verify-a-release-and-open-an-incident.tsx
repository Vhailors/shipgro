import type { Guide } from "../guides";

const steps = `permissions:
  contents: read # keep what your deploy step needs, too
  issues: write

steps:
  # after your deploy step
  - uses: KaliCZ/verify-deployment@v1
    with:
      health-url: https://example.com/version
      expected-content: \${{ github.sha }}
      max-attempts: 60
      retry-interval: 10

  - if: failure()
    env:
      GH_TOKEN: \${{ github.token }}
    run: >
      gh issue create --repo "\${{ github.repository }}"
      --title "Release \${{ github.sha }} is not live"
      --body "The live site did not name this commit in ten minutes."`;

function Body() {
  return (
    <>
      <p className="post-lead">
        If GitHub Actions deploys your site, a small action that polls for the commit plus one step that opens an issue is
        the best tool. If people deploy by hand or by several routes, use a watcher outside the deployment, such as
        ShipGro’s Tend, which opens the incident itself.
      </p>

      <h2>Two ways to do it</h2>
      <div className="wide">
        <table>
          <thead><tr><th scope="col" /><th scope="col">Step in the deployment</th><th scope="col">ShipGro’s Tend</th></tr></thead>
          <tbody>
            <tr><th scope="row">Setup</th><td>A few lines of YAML</td><td>A ShipGro installation, a GitHub App that can reach it, a DNS record and a release URL</td></tr>
            <tr><th scope="row">Needs</th><td>GitHub Actions</td><td>A GitHub pull request with a passing check. Deploy it any way you like</td></tr>
            <tr><th scope="row">Compares with</th><td>The commit that started the workflow</td><td>The commit a person approved, the last one in the pull request, or the commit GitHub made by merging it</td></tr>
            <tr><th scope="row">On a mismatch</th><td>The step fails; you add the issue</td><td>Opens an incident with the last answer it got</td></tr>
            <tr><th scope="row">If the workflow never ran</th><td>Nothing notices</td><td>The time runs out and the incident opens</td></tr>
          </tbody>
        </table>
      </div>
      <p>The last row decides it. A check inside the deployment cannot report a deployment that never started.</p>

      <h2>The version with GitHub Actions</h2>
      <p>
        <a href="https://github.com/KaliCZ/verify-deployment">verify-deployment</a> is a free action under the MIT licence. It asks a URL until the
        answer contains the text you expect, and fails when the attempts are used up. Your site has to print its commit at that URL.
      </p>
      <pre className="own-code">{steps}</pre>
      <p>
        Naming one permission takes away all the others, so the list has to include every one your deployment uses.
      </p>
      <p>We wrote this from the manuals and have not run it in a project of ours. Try it with a wrong commit before you trust it.</p>

      <h2>How Tend does it</h2>
      <ol>
        <li>You approve a release with Observe ticked. Tend stores its full commit.</li>
        <li>You deploy that commit, or merge the pull request on GitHub and deploy the result; Tend deploys nothing. Merging makes a new commit, and Tend accepts it only if the pull request was merged at the commit you approved.</li>
        <li>Tend requests the release URL every second until it gets HTTP 200 with one of those two commits in the <code>X-Release-Sha</code> header.</li>
        <li>After ten minutes without a match, or the time you set, it opens an incident and keeps the last answer.</li>
      </ol>
      <p>
        A late match does not close the incident by itself, because someone should know why it was late. The incident lives in ShipGro’s project room. By default it alerts nobody: phone alerts need the companion app, which you build
        yourself.
      </p>

      <h2>What to compare</h2>
      <p>
        Compare the full commit, not a version number someone types. <a href="/blog/which-commit-is-running-in-production">Our article on
        finding the commit in production</a> shows how to put it in a header, and why a page that answers 200 proves
        nothing.
      </p>

      <h2>When you need more than this</h2>
      <p>
        Both ways answer one question: is the right code out? Neither sees slow pages, failing payments or errors for some
        visitors. For on-call shifts and ready-made phone alerts, add a monitoring service.
      </p>

      <h2>Sources</h2>
      <p>All read on 24 and 25 December 2026.</p>
      <ul>
        <li><a href="https://github.com/KaliCZ/verify-deployment">verify-deployment: README</a></li>
        <li><a href="https://cli.github.com/manual/gh_issue_create">GitHub CLI: gh issue create</a></li>
        <li><a href="https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions">GitHub: permissions in a workflow</a></li>
        <li><a href="https://docs.github.com/en/pull-requests/reference/pull-request-merges">GitHub: what a merge does to the commits</a></li>
        <li><a href="https://github.com/Vhailors/shipgro#live-release-observation">ShipGro: live release observation</a></li>
      </ul>
    </>
  );
}

export const guide: Guide = {
  slug: "verify-a-release-and-open-an-incident",
  title: "How to verify a release and open an incident on a mismatch",
  description:
    "Two free ways to check that the deployed commit is the approved one and open an incident when it is not: a GitHub Actions step, or a watcher outside it.",
  Body,
};
