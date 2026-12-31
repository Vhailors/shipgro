import { supportOrigin } from "../support/stripe";

/** What a visitor needs and types to run the demo. The commands are the README's quickstart. */
export function RunIt({ name, source }: { name: string; source: string | null }) {
  return (
    <section id="run" className="run-it w-tend" tabIndex={-1} aria-labelledby="run-title">
      <div>
        <p className="own-eyebrow">Run it yourself</p>
        <h2 className="h own-title" id="run-title">Run it on your own machine.</h2>
        <p>{name} is free and open source. It runs on your own machine, with your own coding agents.</p>
        <pre className="own-code">
          {`git clone ${source ?? "<this repository>"} shipgro && cd shipgro\nnpm run demo`}
        </pre>
        <dl>
          <div><dt>System</dt><dd>Linux</dd></div>
          <div><dt>Docker</dt><dd>Engine with Compose 2.23.1 or later</dd></div>
          <div><dt>Tools</dt><dd>Git, and Node 24 with npm</dd></div>
          <div><dt>Accounts</dt><dd>None for the demo</dd></div>
          <div><dt>First run</dt><dd>Ten minutes or more</dd></div>
          <div><dt>Licence</dt><dd>AGPL-3.0</dd></div>
        </dl>
        <p>
          It ends with the link to a project room like the one shown here. <code>npm run demo -- stop</code> stops it.
        </p>
        <p>
          The demo’s agent is a script. When you use Codex or Claude Code instead, each sends the code it works on to its
          own model host.
        </p>
        <p>
          <b>{name} is not for you</b> if you want a hosted service, work without Linux and Docker, keep your code outside
          GitHub, or want agents to merge without a person’s approval.
        </p>
        {source && <a className="btn" href={source}>Read the source</a>}
        {supportOrigin() && <p><a href="/support">Optional team setup and support · €99 a month (test only)</a></p>}
      </div>
    </section>
  );
}
