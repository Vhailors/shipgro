"use client";

import { useRef, useState } from "react";
import { approvedSha as approved, previousSha as previous } from "./relayFrame";
import { useSampleHold } from "./Relay";

export function SampleResponse() {
  // The response is the walkthrough's, so this switch and the player's stay in step.
  const [hold, setHold] = useSampleHold();
  const matches = !hold;
  const matchOption = useRef<HTMLInputElement>(null);
  const returned = matches ? approved : previous;
  // The comparison plays again once for each response the visitor switches to, never for the one the page loads with.
  const [compared, setCompared] = useState(returned);
  const [switched, setSwitched] = useState(false);
  if (compared !== returned) {
    setCompared(returned);
    setSwitched(true);
  }
  return (
    <div className="card sample-response" data-hold={!matches} data-switched={switched || undefined} data-reveal="compare">
      <fieldset>
        <legend>Try a sample response</legend>
        <div className="response-options">
          {[true, false].map((match) => (
            <label key={String(match)}>
              <input ref={match ? matchOption : undefined} type="radio" name="sample-response" checked={matches === match}
                onChange={() => setHold(!match)} />
              {match ? "Match" : "Mismatch"}
            </label>
          ))}
        </div>
      </fieldset>
      <div role="status" aria-atomic="true">
        <h4 className="h" key={returned}>
          <span aria-hidden="true">{matches ? "✓" : "Ⅱ"}</span>
          {matches ? "Check the page." : "Hold the launch brief."}
        </h4>
        <p>{matches
          ? "The page served the approved commit in time. Next, review the page and campaign setup in Grow."
          : "The page loaded, but it served a different commit. The observation window closed without a match."}</p>
      </div>
      {/* A new response remounts the pair, so the scan that compares it plays again. */}
      <div className="commit-pair" key={returned} onAnimationEnd={(e) => {
        if (e.animationName === "sgScan") setSwitched(false);
      }}>
        <div>Approved commit<strong>{approved.slice(0, 8)}</strong>3 sample checks passed</div>
        <div>Page response<strong>{returned.slice(0, 8)}</strong>HTTP 200 · {matches ? "Match" : "Wrong commit"}</div>
      </div>
      <p><b>HTTP 200 confirms a response, not the version.</b></p>
      <details>
        <summary>Full sample evidence</summary>
        <p>Release 014 · Unit, preview and signup checks passed.</p>
        <p>Approved commit<code>{approved}</code></p>
        <p>X-Release-Sha<code>{returned}</code></p>
      </details>
      {matches ? <a className="proof-link" href="#results">Original sample results →</a> : (
        <button className="proof-link" type="button" onClick={() => {
          matchOption.current?.focus();
          setHold(false);
        }}>Show a match →</button>
      )}
    </div>
  );
}
