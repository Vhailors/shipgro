import run from "../../real-run.json";
import { siteUrl } from "../../site";
import { day, type Post } from "../posts";

const header = `// next.config.ts
import { execFileSync } from "node:child_process";

function fromGit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}
const commit = process.env.VERCEL_GIT_COMMIT_SHA ?? fromGit();

export default {
  headers: async () =>
    commit
      ? [{ source: "/(.*)", headers: [{ key: "X-Release-Sha", value: commit }] }]
      : [],
};`;

function Body() {
  return (
    <>
      <p className="post-lead">
        Ask the running site, not the deployment tool. Write the full commit into every build, send it in a response
        header, and compare it with the commit you approved. A page that answers 200 proves nothing by itself, because
        last week’s version answers 200 too.
      </p>

      <h2>Ask the site</h2>
      <p>This site names its commit in every answer. You can ask it:</p>
      <pre className="own-code">{`curl -sI ${siteUrl() ?? "https://example.com"} | grep -i x-release-sha\ngit rev-parse origin/master`}</pre>
      <p>
        On 23 December 2026 both lines gave us <code>0db165f6ec733670a885ade9248b59822c879849</code>. The first is what a
        visitor gets; the second is what we approved. When they are equal, the release is out. When they are not, no
        green tick elsewhere changes that.
      </p>

      <h2>Put the commit into the build</h2>
      <p>
        The build has to record the commit, because the running program usually has no Git history to look in. For a
        Next.js site it takes one header:
      </p>
      <pre className="own-code">{header}</pre>
      <p>
        Vercel sets <code>VERCEL_GIT_COMMIT_SHA</code> to the commit that triggered the deployment. Git covers a build on
        your own machine. If neither gives a commit, the code leaves the header out: a missing answer is honest, and
        “unknown” in a log looks like a version.
      </p>
      <p>Other builds have a place for it already:</p>
      <ul>
        <li>
          <b>Container images:</b> the label <code>org.opencontainers.image.revision</code> is the standard place for the
          source commit. Read it from the image the container runs, not from the newest one in the registry.
        </li>
        <li>
          <b>Go programs:</b> <code>go version -m ./app</code> prints <code>vcs.revision</code>, and{" "}
          <code>vcs.modified</code> says whether the folder had uncommitted changes.
        </li>
      </ul>

      <h2>Why the two can differ</h2>
      <ul>
        <li>
          <b>The deployment is still running.</b> Ask again for a few minutes, then stop and treat it as a failure.
        </li>
        <li>
          <b>Somebody rolled back.</b> After an Instant Rollback, Vercel stops moving your domain to new deployments. Your
          next push builds, passes and does not go live until someone undoes the rollback.
        </li>
        <li>
          <b>A tag moved.</b> The Kubernetes manual advises against <code>:latest</code> in production, because it is
          “harder to track which version of the image is running”.
        </li>
        <li>
          <b>A cache answered.</b> Then the header names the old commit, and that is correct: the old page is what your
          visitor got.
        </li>
      </ul>

      <h2>Let something else compare them</h2>
      <p>
        A check that depends on somebody remembering it gets skipped. In ShipGro, the Tend part does it for each release you
        approve with Observe ticked, once you have set a release URL. It asks the live address until the page answers 200 with the approved commit, or a time limit ends. If the limit ends first, it opens an incident that keeps the last
        answer. It deploys nothing itself. The approved commit is the last one in the pull request; merging on GitHub makes a
        new one, which Tend also accepts if the pull request was merged at the commit you approved.
      </p>
      <figure>
        <img
          src="/real-run-tend.webp"
          srcSet="/real-run-tend-664.webp 664w, /real-run-tend.webp 764w"
          sizes="auto, (max-width: 432px) calc(100vw - 32px), 400px"
          width="764"
          height="1020"
          loading="lazy"
          alt="Tend's release panel: Commit matched, page-meta passed, HTTP 200, and the same commit approved and returned."
        />
        <figcaption>
          Tend in our demo run of {day(run.date)}. The site was a demo on the same machine, and a script played the agents.
        </figcaption>
      </figure>

      <h2>What a matching commit does not prove</h2>
      <p>
        The header repeats what the build was told. A build from a folder with uncommitted changes names the same commit,
        so build releases from a clean checkout. Settings and data are not in the commit either: the right code with the
        wrong database address still matches.
      </p>
      <p>
        The right commit can also be hidden from search. A test address often sends <code>X-Robots-Tag: noindex</code>, and
        if that setting follows the site to its real domain, the page works for every visitor and Google leaves it out.{" "}
        <a href="https://getseoscaler.com/features/site-audit" rel="nofollow">SEO Scaler</a>, another Raijuna product, looks for
        noindex on every page it reads when it audits a site.
      </p>

      <h2>The short version</h2>
      <p>
        Three things make the question easy: the full commit in the build, a header that repeats it, and a check that
        compares it with the approved commit and gives up at a set time.
      </p>

      <h2>Sources</h2>
      <p>Read on 23 December 2026 unless a line says otherwise.</p>
      <ul>
        <li><a href="https://vercel.com/docs/environment-variables/system-environment-variables">Vercel: system environment variables</a></li>
        <li><a href="https://vercel.com/docs/instant-rollback">Vercel: Instant Rollback</a></li>
        <li><a href="https://github.com/opencontainers/image-spec/blob/main/annotations.md">Open Container Initiative: image annotations</a></li>
        <li><a href="https://pkg.go.dev/runtime/debug#BuildSetting">Go: build settings in a program</a></li>
        <li><a href="https://kubernetes.io/docs/concepts/containers/images/">Kubernetes: images</a>, changed 14 February 2026</li>
        <li><a href="https://developers.google.com/search/docs/crawling-indexing/block-indexing">Google: block indexing with noindex</a>, changed 10 December 2025</li>
        <li><a href="https://docs.github.com/en/pull-requests/reference/pull-request-merges">GitHub: what a merge does to the commits</a>, read on 25 December 2026</li>
      </ul>
    </>
  );
}

export const post: Post = {
  slug: "which-commit-is-running-in-production",
  title: "How do I know which commit is running in production?",
  description:
    "Ask the running site, not the deployment tool: put the commit in a response header and compare it with the one you approved. With commands to copy.",
  date: "2026-12-23",
  updated: "2026-12-27",
  Body,
};
