import run from "../real-run.json";

const day = new Date(run.date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const commit = run.commit.slice(0, 7);
const image = run.receipts[0].image.slice(7, 19);

/** One recorded run of `npm run demo`, read from real-run.json. Nothing here is a sample figure. */
export function RealRun() {
  const hosts = run.receipts.flatMap((r) => r.allowedHosts).length;
  const refused = run.receipts.flatMap((r) => r.refused).length;
  return (
    <section id="real-run" className="real w-build" tabIndex={-1} aria-labelledby="real-run-title">
      <p className="own-eyebrow">A real run / Not a sample</p>
      <h2 className="h own-title" id="real-run-title">What it did.</h2>
      <p className="own-facts">
        <time dateTime={run.date}>{day}</time> · commit {commit} · scripted agent, no model
      </p>
      <p>
        We ran <code>{run.command}</code> on a fresh clone and recorded its first change, “{run.change}”. A script played
        every agent and ran no model. The sandboxes, the handoffs, the draft pull request and the release check are the
        product’s own, against a demo site and a Git server on the same machine.
      </p>
      <ol className="steps" aria-label="Steps of the run, with the seconds since the agents started">
        {run.steps.map((s, i) => (
          <li key={i}>
            <span className="at">{s.at.toFixed(1)}s</span>
            <b>{s.who}</b>
            <span>
              {s.did} {s.result && <em data-result={s.result}>{s.result === "passed" ? "Passed" : "Failed"}</em>}
            </span>
          </li>
        ))}
      </ol>
      <figure className="shot">
        <picture>
          <source media="(max-width: 767px)" srcSet="/real-run-room-phone.webp" width="780" height="1560" />
          <img
            src="/real-run-room.webp"
            width="2560"
            height="1720"
            loading="lazy"
            alt="The project room after the demo: five changes with their pull requests in Build, a matched commit in Tend and a campaign draft in Grow."
          />
        </picture>
        <figcaption>The project room when the whole demo had finished. It took this change and four later ones through the loop. An installation without a name of its own calls itself Product atlas.</figcaption>
      </figure>
      <div className="shots">
        <figure className="shot">
          <img
            src="/real-run-thread.webp"
            width="690"
            height="1360"
            loading="lazy"
            alt="Task thread: the tester fails an empty description, the builder repairs it, and the tester passes it."
          />
          <figcaption>The tester’s failure, the repair and the pass, in the room’s task thread.</figcaption>
        </figure>
        <figure className="shot">
          <img
            src="/real-run-tend.webp"
            width="764"
            height="1020"
            loading="lazy"
            alt="Tend's release panel: Commit matched, page-meta passed, HTTP 200, and the same commit approved and returned."
          />
          <figcaption>Tend on the demo’s last change: the site answered with the commit that was approved.</figcaption>
        </figure>
      </div>
      <h3 className="h">The diff it shipped</h3>
      <p>
        Draft pull request #{run.pull.number} at {run.pull.head.slice(0, 7)}, {run.diff.bytes} bytes, sha256{" "}
        {run.diff.sha256.slice(0, 12)}.
      </p>
      <pre className="own-code">
        {run.diff.text.trimEnd().split("\n").map((line, i) => (
          <span key={i} data-line={/^\+(?!\+)/.test(line) ? "added" : undefined}>{line + "\n"}</span>
        ))}
      </pre>
      <details>
        <summary>All {run.receipts.length} sandbox receipts</summary>
        <p>
          Every step ran in a sandbox of its own, from image {image}. Hosts they could reach: {hosts}. Connections
          refused: {refused}.
        </p>
        <div className="receipts" tabIndex={0} role="region" aria-label="Sandbox receipts">
          <table>
            <thead>
              <tr><th scope="col">At</th><th scope="col">Step</th><th scope="col">Ran for</th><th scope="col">Hosts</th><th scope="col">Refused</th><th scope="col">Diff</th></tr>
            </thead>
            <tbody>
              {run.receipts.map((r, i) => (
                <tr key={i}>
                  <td>{r.at.toFixed(1)}s</td>
                  <th scope="row">{r.role[0].toUpperCase() + r.role.slice(1)}</th>
                  <td>{r.seconds.toFixed(1)}s</td>
                  <td>{r.allowedHosts.length || "none"}</td>
                  <td>{r.refused.length}</td>
                  <td>{r.diff ? `${r.diff.bytes} bytes, ${r.diff.sha256.slice(0, 7)}` : "none"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
