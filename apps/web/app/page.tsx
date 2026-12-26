import { Fragment, type CSSProperties, type ReactNode } from "react";
import { worlds, worldOrder, type World } from "../../../packages/design/src/tokens";
import { sample as t, taskPath } from "./sample";
import { SampleResponse } from "./worlds/SampleResponse";
import Split from "./worlds/Split";
import { PlayControls, RelayNext, RelayPlayer, RelayProvider, RelayStage } from "./worlds/Relay";
import { Reveal } from "./worlds/Reveal";
import { Brand, displayName, sourceUrl } from "./worlds/Brand";
import { Homecoming } from "./worlds/Homecoming";
import { RealRun } from "./worlds/RealRun";
import { RunIt } from "./worlds/RunIt";
import { SiteNav } from "./worlds/SiteHeader";
import { SiteFooter } from "./worlds/SiteFooter";
import { Facts, publisher } from "./facts";
import { description, pageMetadata } from "./site";

export const metadata = pageMetadata("/", `${displayName()}: follow one change from code to release`, description);

/** The site, the software and their maker. */
const homeFacts = (name: string, source: string | null) => (site: string) => {
  const by = { "@id": publisher["@id"] };
  const app = { "@id": `${site}/#software` };
  return {
    "@graph": [
      publisher,
      { "@type": "WebSite", "@id": `${site}/#website`, name, url: `${site}/`, description, inLanguage: "en", about: app, publisher: by },
      {
        // Not SoftwareApplication: Google requires a rating or review there, and we have none.
        "@type": "SoftwareSourceCode",
        ...app,
        name,
        description,
        url: `${site}/`,
        image: `${site}/share.png`,
        runtimePlatform: "Linux",
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        license: "https://www.gnu.org/licenses/agpl-3.0.html",
        ...(source ? { codeRepository: source } : {}),
        publisher: by,
      },
    ],
  };
};

const row = (className: string, cell: (w: World) => ReactNode) => (
  <div className={"row3 " + className}>
    {worldOrder.map((w) => (
      <div key={w} className={`cell w-${w}`}>
        {cell(w)}
      </div>
    ))}
  </div>
);
// A sentence that crosses the lines is set once per world and each copy is clipped to
// its own world, so the typeface changes exactly where the sentence crosses a line.
// Every copy takes clicks inside its own clip, since a button can sit across a line;
// only one copy at a time is exposed to assistive technology and the Tab key.
const across = (
  className: string,
  copy: (w: World) => ReactNode,
) => (
  <div className={"rowS " + className} data-reveal="rise">
    {worldOrder.map((w, i) => (
      <div
        key={w}
        className={`cp w-${w}`}
        aria-hidden={i > 0 ? true : undefined}
      >
        {copy(w)}
      </div>
    ))}
  </div>
);

const terminals = {
  Planner: [
    ["em", "$", ' plan "Faster signup"'],
    ["", "→", " ask for the team name later"],
    ["", "→", " touch signup and welcome"],
    ["b", "✓", " plan ready for Builder"],
  ],
  Builder: [
    ["em", "$", " build diff-014"],
    ["s", "−", " require(teamName)"],
    ["b", "+", " deferUntilWelcome(teamName)"],
    ["b", "✓", " diff 014 ready"],
  ],
  Reviewer: [
    ["em", "$", " review diff-014"],
    ["b", "✓", " no secrets, no new packages"],
    ["b", "✓", " email still verified"],
    ["", "→", " waiting for your sign-off"],
  ],
  Tester: [
    ["em", "$", " test signup"],
    ["b", "✓", " unit checks pass"],
    ["b", "✓", " preview loads"],
    ["b", "✓", " signup to welcome works"],
  ],
} as const;

function Terminal({ role }: { role: keyof typeof terminals }) {
  return (
    <div className="term">
      <div className="th">
        <span>{role}</span>
        <i>done</i>
      </div>
      <pre>
        {terminals[role].map(([tone, mark, text], i) => (
          <span key={i} className={"ln " + tone} style={{ "--l": i } as CSSProperties}>
            <span className="pfx">{mark}</span>
            {text}
            {"\n"}
          </span>
        ))}
      </pre>
    </div>
  );
}

function ResultsTicket() {
  return (
    <article id="results" className="card ticket" tabIndex={-1} aria-labelledby="results-title" data-reveal="ticket">
      <p className="ticket-stub">Grow / Sample, 7 days <span>014</span></p>
      <h4 id="results-title">60 reached email verification</h4>
      <div className="marks" role="img" aria-label="Sample figures: 42 circles for completed signups and 18 squares for stops at verification">
        {Array.from({ length: 60 }, (_, i) => (
          <i key={i} aria-hidden="true" className={i < 42 ? "finished" : "stopped"} style={{ "--i": i } as CSSProperties} />
        ))}
      </div>
      <div className="totals">
        <p><i className="finished" /><b>42</b> 70%<span>Finished signup</span></p>
        <p><i className="stopped" /><b>18</b> 30%<span>Stopped here</span></p>
      </div>
      <p>Sample figures: nothing measures this funnel yet. They describe the original signup, not the hypothetical response in Tend.</p>
      <a className="btn" href={taskPath}>Open task 015 <span aria-hidden="true">→</span></a>
    </article>
  );
}

export default function Home() {
  const name = displayName();
  const source = sourceUrl();
  return (
    <>
    <Facts of={homeFacts(name, source)} />
    <main className="site">
      <h1 className="what w-build">
        {name} is free, open-source software that takes one code change from AI agents through your approval and a checked
        release to what visitors did next.
      </h1>
      <Split label="Build, Tend and Grow side by side" followWorldLinks>
        <RelayProvider>
        <Reveal />
        <header className="sample-header">
          <div className="w-build"><Brand /><SiteNav /></div>
          <div className="w-tend">
            <strong>Example: {t.change.title}</strong>
            <small>Open source · Runs on your machine · <a href="#screenshots">Project screenshots</a> · <a href="#run">Run it yourself</a></small>
          </div>
          <div className="w-grow"><PlayControls /></div>
        </header>
        {row("hero level", (w) => (
          <>
            <a className="chapter" href={`#${w}`} aria-label={{ build: "Factory", tend: "Release desk", grow: "Launch kit" }[w]}>
              0{worldOrder.indexOf(w) + 1} / {worlds[w].name}
            </a>
            <h2 className="h hx">
              {worlds[w].verb.split(" ").map((word, i) => (
                <Fragment key={i}>
                  {i > 0 && " "}
                  <span>{word}</span>
                </Fragment>
              ))}
            </h2>
            <p className="lead">
              {{
                build: "Ask for the team name after signup.",
                tend: "Compare the approved commit with the page response.",
                grow: "See where people stopped after the launch clip.",
              }[w]}
            </p>
          </>
        ))}
        <RelayStage />
        {row("rail level", (w) => (
          <span>{{ build: "Diff 014", tend: "Release 014", grow: "7-day sample" }[w]}</span>
        ))}
        {row("evidence level", (w) => (
          <div className="scene">
            {w === "build" && (
              <div className="card diff" data-relay="build" data-face="diff">
                <div className="face-diff">
                  <p>Builder / Diff 014</p>
                  <span data-play="line">− teamName at signup</span>
                  <span data-play="line">+ ask on welcome</span>
                </div>
                <div className="face-next">
                  <p>Build / Task 015</p>
                  <span>{t.proposedTask.title}</span>
                  <span>Proposed · not started</span>
                </div>
              </div>
            )}
            {w === "tend" && (
              <div className="card rel">
                <p><a href="#tend">Release 014 ↓</a> <span data-play="score">3/3</span></p>
                <ul aria-label="Release checks">
                  {["Unit", "Preview", "Signup"].map((check) => (
                    <li key={check}><span data-play="check">✓</span> {check}</li>
                  ))}
                </ul>
                <p className="verdict" data-room="Commit matched. Check the page.">
                  <span data-relay="verdict">Commit matched. Check the page.</span>
                </p>
              </div>
            )}
            {w === "grow" && (
              <>
                <p className="big"><b data-play="count">42</b> <span>of 60</span></p>
                <p>finished signup</p>
                <div className="bar" aria-hidden="true"><i data-play="bar" /></div>
                <a className="stops" href="#results">18 stopped at verification <span aria-hidden="true">↓</span></a>
                <p className="original" data-relay="original" data-off="true">Original sample, not a result of the mismatched response.</p>
              </>
            )}
          </div>
        ))}
        <div className="relay-band">
          <RelayNext taskPath={taskPath} title={t.proposedTask.title} />
          <RelayPlayer />
        </div>
        {across("sent", () => (
          <p className="fit h">
            <span>One product moves through three worlds</span>
            <span>and comes back smarter.</span>
          </p>
        ))}
        {row("apps", (w) => (
          <section id={w} tabIndex={-1} aria-labelledby={`apps-${w}`}>
            <p className="wl">{worlds[w].name} / Example · {w === "tend" ? "Sample release 014" : "Sample data"}</p>
            {w === "build" && (
              <>
                <h3 className="h h2" id="apps-build" data-reveal="rise">
                  Four sample roles.
                </h3>
                <div className="terms" data-reveal="terms">
                  {(Object.keys(terminals) as (keyof typeof terminals)[]).map(
                    (r) => (
                      <Terminal key={r} role={r} />
                    ),
                  )}
                </div>
                <div className="room" data-reveal="stagger">
                  <p className="msg">
                    <b>Planner</b>
                    <span>Team name moves after the first visit.</span>
                  </p>
                  <p className="msg">
                    <b>Builder</b>
                    <span>Diff 014 is ready.</span>
                  </p>
                  <p className="msg">
                    <b>Reviewer</b>
                    <span>Clean. Your call.</span>
                  </p>
                  <p className="msg you">
                    <b>You</b>
                    <span>Ship it.</span>
                  </p>
                </div>
                <ol className="flow" aria-label="Brief to sign-off" data-reveal="stagger">
                  {["Brief", "Plan", "Build", "Review", "You"].map((s) => (
                    <li key={s} className={s === "You" ? "on" : undefined}>
                      {s}
                    </li>
                  ))}
                </ol>
              </>
            )}
            {w === "tend" && (
              <>
                <h3 className="h h2" id="apps-tend" data-reveal="rise">
                  Did the right version ship?
                </h3>
                <SampleResponse />
                <p className="mute">In a private room, your team deploys the change. Tend checks the commit on a verified release URL.</p>
                <p className="wl">Example schedule</p>
                <ul className="sched" aria-label="Example scheduled jobs" data-reveal="stagger">
                  <li>
                    <span>Dependency check</span>
                    <span>nightly</span>
                  </li>
                  <li>
                    <span>Health probe</span>
                    <span>every 5 min</span>
                  </li>
                </ul>
              </>
            )}
            {w === "grow" && (
              <>
                <h3 className="h h2" id="apps-grow" data-reveal="rise">
                  Launches that learn.
                </h3>
                <figure className="card clip" data-reveal="rise">
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    width="1280"
                    height="720"
                    aria-label="Silent sample launch clip: Faster signup"
                    aria-describedby="film-caption"
                    poster="/faster-signup.png"
                    src="/faster-signup.mp4"
                  />
                  <div className="static-film" aria-hidden="true">
                    <b>Before</b>
                    <span>Email</span>
                    <span className="team">Team name</span>
                    <b>After</b>
                    <span>Email</span>
                    <span className="team">Team name after the first visit</span>
                  </div>
                  <figcaption id="film-caption">
                    <b>Sample launch clip / 00:08</b>
                    A sample film, not made from a real release. Signup used to ask for Email and Team name. Now it asks for
                    Email only. Team name comes after the first visit.
                  </figcaption>
                </figure>
                <ol className="posts" aria-label="Launch week" data-reveal="stagger">
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
                    (d) => (
                      <li
                        key={d}
                        className={d === "Tue" || d === "Thu" ? "on" : undefined}
                      >
                        {d}
                        <b>{d === "Tue" ? "clip" : d === "Thu" ? "post" : ""}</b>
                      </li>
                    ),
                  )}
                </ol>
                <ResultsTicket />
              </>
            )}
          </section>
        ))}
        <Homecoming taskPath={taskPath} title={t.proposedTask.title} />
        {row("foot", (w) => (
          <>
            <b>
              {worlds[w].name}
            </b>
            <span>
              {
                {
                  build: "Agents by role: Planner, Builder, Reviewer and Tester.",
                  tend: "Release checks, example schedules and page responses.",
                  grow: "Audits, posts, launch clips and insights.",
                }[w]
              }
            </span>
            {w === "grow" && <span>An example with sample data.</span>}
          </>
        ))}
        </RelayProvider>
      </Split>
      <div className="own">
        <section id="screenshots" className="real w-build" tabIndex={-1} aria-labelledby="screenshots-title">
          <p className="own-eyebrow">Project room screenshots</p>
          <h2 className="h own-title" id="screenshots-title">What happened after signup shipped?</h2>
          <p>
            We released “Faster signup” to a local preview. These screenshots show the running app with test data.
            The three visits came from our test, not customers.
          </p>
          <div className="shots">
            <figure className="shot">
              <img src="/real-run-feedback.webp" width="740" height="350" loading="lazy"
                alt="Grow proposes a review after three consented visits and links to the release checks and Faster signup." />
              <figcaption>Grow suggested reviewing the page. The visits alone couldn’t tell us why people came.</figcaption>
            </figure>
            <figure className="shot">
              <img src="/real-run-next.webp" width="786" height="532" loading="lazy"
                alt="Build lists Clarify signup confirmation above Faster signup, with a Source proposal link." />
              <figcaption>We started “Clarify signup confirmation” in Build. Source proposal leads back to the evidence in Grow.</figcaption>
            </figure>
          </div>
        </section>
        <RealRun />
        <RunIt name={name} source={source} />
      </div>
    </main>
    <SiteFooter />
    </>
  );
}
