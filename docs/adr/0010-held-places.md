# ADR 0010: Hold a stopped visitor's place until the fix is live

- Status: accepted
- Date: 2026-12-22

## Context

A fault on a released page stops people part-way through a step. Shipgro records the fault, the fix and the release, but the people it stopped have no way back: they are told nothing, and what they typed is gone. Tend already knows, commit for commit, when a fix is live on the owner's site (ADR 0003).

## Decision

- An owner or operator adds a step of their site: a title and the address of its page. The step gets a hold address, `/hold/<key>`, which the site's own Hold my place button posts to as a plain form. The page must be on the origin of Tend's live release URL, whose domain the owner has proved, so a place never sends its visitor to another site.
- Pressing the button gives the visitor a private link, `/place/<token>`, with 192 random bits. The link names no tenant, project or person. The page it opens runs no script, loads nothing and sends `noindex`, `no-store` and a content security policy.
- Shipgro stores the step, when the place was held, when it ends and when it opened. It never reads the request's body and stores no address, browser or case content. What the visitor typed stays in their own browser: the site's page keeps it there and restores it, so a place continues only in the browser it was held in.
- An owner or operator names the change that fixes the step. The step's places open when Tend confirms a promotion linked to that change on the live URL: HTTP 200 with the approved commit. A preview observation never opens a place, because visitors do not use the preview. The worker opens them in the transaction that records the observation.
- A place held after that observation was stopped by the fixed page itself. It stays held until another change is named as the fix.
- The visitor can let the place go. That deletes it at once and returns them to the site, whose page deletes what it kept. Every place ends after 30 days; the worker deletes it then. An ended, unknown or mistyped link gets the same page, so the answer does not say which it was.
- Hold my place is open to anyone who can load the site. A step holds at most 1,000 places at a time and then answers 429, and a request from another origin is refused.
- `/hold/<key>` and `/place/<token>` join the public listener's paths (ADR 0005). Nothing else is added to it.

## Consequences

People come back to the step that stopped them without explaining it again, and only once the owner's site really serves the fix. A site needs its own button and a few lines that keep and restore what was typed; `apps/demo/site/index.html` shows them.

Losing the link loses the place, and another browser cannot restore what was typed. A step stays registered once added; an owner stops taking places by removing the button from the page. Opening is not undone when a later release brings the fault back. Members do not see how many places are held, a fix is not kept open until everyone is through, and nobody is notified: those need a rule for small counts first, so that nobody can be singled out.
