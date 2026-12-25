import { Fragment } from "react";
import { releaseCommits, type Tend } from "../../../../../packages/tend/src/decisions";
import { RefreshObservation } from "./RefreshObservation";

type Snapshot = Tend | null | undefined;

function responseSummary(answer: { status: number; sha?: string | null } | undefined, commits: string[]) {
  if (!answer) return "No response yet.";
  if (!answer.status) return "The release URL did not answer.";
  if (answer.status !== 200) return `The page returned HTTP ${answer.status}.`;
  if (!answer.sha) return "The last response had no commit header.";
  if (!commits.includes(answer.sha)) return "The page served a different commit.";
  return "Tend has not confirmed an in-window match.";
}

function releaseGuidance(snapshot: Snapshot) {
  if (snapshot === undefined) return {
    state: "unavailable", label: "Unavailable", title: "Release service unavailable.",
    detail: "Refresh to try loading Tend again.",
    brief: "Release evidence is unavailable. Refresh Tend before creating a brief.",
  };
  if (!snapshot) return {
    state: "setup", label: "Setup needed", title: "No repository connected.",
    detail: "An owner can connect the selected repository.",
    brief: "Connect a repository and release a change in Tend first.",
  };
  const { active, observing, observation, incident } = snapshot;
  if (!active) return {
    state: "waiting", label: "Waiting for a release", title: "No active release.",
    detail: "An owner or operator can approve a release action, then execute it separately.",
    brief: "A brief needs an active, healthy release in Tend.",
  };
  const commits = releaseCommits(snapshot, active);
  if (observing) return {
    state: "observing", label: "Still observing", title: "Wait for a match.",
    detail: `${responseSummary(observing.last, commits)} Tend checks for the approved commit, or the one GitHub makes by merging it, until the deadline.`,
    brief: "Tend has not confirmed the release yet. Wait for observation to finish.",
  };
  if (!observation || observation.digest !== active.digest) return {
    state: "unconfirmed", label: "Unconfirmed", title: "Check the release evidence.",
    detail: "No matching observation for this release. Refresh Tend.",
    brief: "Refresh Tend to confirm the active release before starting a brief.",
  };
  if (observation.environment !== "live") {
    const healthy = !incident && observation.status === 200;
    return {
      state: "preview", label: "Local preview", title: healthy ? "Preview healthy." : "Check the preview.",
      detail: "This sample checks the template digest, not a live page.",
      brief: healthy ? "Tend checked the local preview only. Grow audits the configured page separately."
        : "Resolve the preview incident before creating a brief.",
    };
  }
  // The worker settles the window. A matching last probe or an acknowledged incident cannot settle it here.
  if (incident) return {
    state: "expired", label: "Window expired", title: "Hold the launch brief.",
    detail: `${responseSummary(observation, commits)} Check the external deployment. Retry and rollback only test the local preview.`,
    brief: "The observation window closed without a match. Acknowledging the incident does not clear it.",
  };
  if (
    observation.status !== 200 || !observation.sha || !commits.includes(observation.sha) ||
    !observation.url || !/^[a-f0-9]{40}$/.test(active.sha)
  ) return {
    state: "unconfirmed", label: "Unconfirmed", title: "Hold the launch brief.",
    detail: "Tend has no confirmed match at the release URL. Refresh the evidence.",
    brief: "Refresh Tend to confirm the live version before starting a brief.",
  };
  return {
    state: "matched", matched: true, label: "Commit matched", title: "Check the page.",
    detail: `The page served the ${observation.sha === active.sha ? "approved commit" : "merge of the approved commit"} at the time shown. Check the page and campaign setup next.`,
    brief: "Tend matched the commit. Grow still needs a separate page audit and campaign setup.",
  };
}

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{value.replace("T", " ").replace(/\.\d+Z$/, " UTC")}</time>;
}

function CommitEvidence({ snapshot, evidence }: { snapshot: Tend; evidence: string }) {
  const { active, observing, observation, sources, timeline } = snapshot;
  if (!active) return null;
  const live = !!observing || observation?.environment === "live";
  const answer = observing ? observing.last : observation;
  const url = observing ? observing.url : observation?.url;
  const checks = sources.filter(source => source.kind === "gate" && source.sha === active.sha);
  const returned = answer?.sha;
  const merged = returned && returned !== active.sha && releaseCommits(snapshot, active).includes(returned);
  const different = returned && returned !== active.sha && !merged;
  const showFull = (different || merged) && returned.slice(0, 8) === active.sha.slice(0, 8);
  const events = timeline.filter(event => event.release === `${active.digest} / ${active.sha}`);
  const response = answer?.status ? `HTTP ${answer.status}` : observing && !answer ? "No response yet" : "No response";
  return (
    <>
      <dl className="release-facts" key={evidence}>
        <div><dt>Approved</dt><dd>{showFull ? active.sha : active.sha.slice(0, 8)}</dd></div>
        {checks.map(check => (
          <div key={check.key}>
            <dt>{check.title} · {check.key}</dt>
            <dd className={check.passed ? undefined : "warning"}>{check.passed ? "Passed" : "Not passed"}</dd>
          </div>
        ))}
        {!checks.length && <div><dt>Checks</dt><dd className="warning">None recorded for this commit</dd></div>}
        <div><dt>Last response</dt><dd>{response}</dd></div>
        {live && !!answer?.status && (
          <div>
            <dt>X-Release-Sha</dt>
            <dd className={!returned || different ? "warning" : undefined}>
              {returned ? (showFull ? returned : returned.slice(0, 8)) : "Missing"}
              {different && " · Wrong commit"}
              {merged && " · Merge of the approved commit"}
            </dd>
          </div>
        )}
      </dl>
      <div className="observation-source">
        <b>{live ? "Live URL" : "Local preview"}</b>
        <p>{live ? url || "URL unavailable" : active.template}</p>
        {answer && <p>Observed <Timestamp value={answer.at} /></p>}
        {observing && <p>Deadline <Timestamp value={observing.until} /></p>}
      </div>
      <details>
        <summary>Full release evidence</summary>
        <p>Approved commit<code>{active.sha}</code></p>
        {live && returned && <p>X-Release-Sha<code>{returned}</code></p>}
        <p>{active.template} template digest<code>{active.digest}</code></p>
        {events.length > 0 && <ol aria-label="Release timeline">{events.map((event, index) => (
          <li key={index}><Timestamp value={event.at} /> · {event.message}</li>
        ))}</ol>}
        <a href="#incident-timeline">Project incident timeline</a>
      </details>
    </>
  );
}

const stateMarks: Record<string, string> = {
  matched: "✓", observing: "◔", expired: "Ⅱ", preview: "◇", unconfirmed: "↻", setup: "○", waiting: "○", unavailable: "△",
};

export function ReleaseEvidence({ snapshot, changeTitle }: { snapshot: Snapshot; changeTitle?: string }) {
  const { active, incident, acknowledged, observing, observation } = snapshot ?? {};
  const guidance = releaseGuidance(snapshot);
  // New evidence remounts the verdict and facts, so each refresh that brings something new plays their entrance
  // again; the buttons below sit outside them and keep their place.
  const evidence = [guidance.state, active?.sha, observing ? observing.last?.at : observation?.at].join(" ");
  return (
    <section id="release" tabIndex={-1} aria-label="Release health" className="panel release-proof" data-state={guidance.state}>
      <div role="status" aria-atomic="true">
        <Fragment key={evidence}>
          <strong className="release-state" data-match={!!guidance.matched}>
            <span aria-hidden="true">{stateMarks[guidance.state]}</span> {guidance.label}
          </strong>
          {active && <p className="release-name">
            {changeTitle && <><a href={"#change-" + active.projectChange}>{changeTitle}</a> · </>}
            {active.change}
          </p>}
          <h2>{guidance.title}</h2>
          <p>{guidance.detail}</p>
        </Fragment>
      </div>
      {snapshot && <CommitEvidence snapshot={snapshot} evidence={evidence} />}
      {incident && <a href="#incident-timeline">Incident {acknowledged ? "acknowledged · unresolved" : "open"} →</a>}
      {guidance.matched && <>
        <a className="proof-link" href="#grow">Review in Grow →</a>
        <p>Opening Grow won’t create a brief, approve a campaign or publish a post.</p>
      </>}
      <RefreshObservation />
    </section>
  );
}

export function BriefGuidance({ snapshot }: { snapshot: Snapshot }) {
  return <p id="brief-guidance">{releaseGuidance(snapshot).brief} <a href="#release">Review Tend</a></p>;
}
