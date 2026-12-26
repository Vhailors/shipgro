// The one line the run changed, from the diff ShipGro saved (603 bytes) and shipped as pull request #5.
const change = [
  ["removed", '- autocomplete="one-time-code" maxlength="5"'],
  ["added", '+ autocomplete="one-time-code" maxlength="6"'],
] as const;

/** One fault of the demo's site and its repair, photographed while `npm run demo` ran. PRD PR-7: it says what stood in. */
export function RealFix() {
  return (
    <section id="screenshots" className="real fix w-build" tabIndex={-1} aria-labelledby="screenshots-title">
      <p className="own-eyebrow">
        A demo run / <time dateTime="2026-12-26">26 December 2026</time>
      </p>
      <h2 className="h own-title" id="screenshots-title">Nobody could sign up. Then the fix shipped.</h2>
      <p>
        Our demo site asks for a six-digit code, but its field takes five. We left that fault in on purpose, ran{" "}
        <code>npm run demo</code> and sent a test visitor through the page in a browser.
      </p>
      <ol className="fix-steps">
        <li>
          <h3 className="h">1. Stopped</h3>
          <p>The visitor typed 204816. The page kept 20481, so they pressed <b>Hold my place</b> and got a private link.</p>
          <img src="/real-fix-before.webp" width="960" height="1630" loading="lazy"
            alt="The signup page before the fix. The code field holds 20481 and an error says: That code has 5 digits. It needs six." />
        </li>
        <li>
          <h3 className="h">2. Fixed</h3>
          <p>ShipGro ran the build, review and test, then opened a draft pull request. After deploy, it checked the live commit.</p>
          <pre className="own-code">
            {change.map(([line, text]) => <span key={line} data-line={line}>{text + "\n"}</span>)}
          </pre>
          <img src="/real-fix-release.webp" width="792" height="908" loading="lazy"
            alt="ShipGro's release panel for Take all six digits of the code: Commit matched. The approved commit and the one the site returned are both 1612d544." />
        </li>
        <li>
          <h3 className="h">3. Signed up</h3>
          <p>The same link then opened the step again. The visitor typed the same code and finished signing up.</p>
          <img src="/real-fix-return.webp" width="960" height="1160" loading="lazy"
            alt="The same step after the fix. It says Welcome back, and the code field holds all six digits, 204816." />
          <img src="/real-fix-after.webp" width="960" height="512" loading="lazy"
            alt="The page after signing up: Your account is ready. Welcome, Ada Moreno." />
        </li>
      </ol>
      <dl className="fix-truth">
        <div>
          <dt>What ShipGro did</dt>
          <dd>It ran each step in its own sandbox, saved the diff, opened the pull request, compared the live commit and reopened the visitor’s link.</dd>
        </div>
        <div>
          <dt>What stood in</dt>
          <dd>A script played the agents, so no AI model wrote this fix. The demo gave the approval and pressed deploy. The Git server and the site ran on the same computer.</dd>
        </div>
      </dl>
    </section>
  );
}
