# ADR 0003: Keep evidence attached to the exact action

- Status: accepted
- Date: 2026-12-03
- Amended: 2026-12-09, live release observation (PR-12)
- Amended: 2026-12-20, fix proposals from an incident (OR-2)

## Context

A release can pass checks and still be observed as unhealthy. A provider can accept a request without returning a receipt. Feedback is useful only when a reader can connect it to the exact source, preview, draft and destination that produced it.

## Decision

The release record carries the change key, commit SHA, template and content digest. The release service checks the selected source and gates before approval, revalidates the action on execution, and for a preview execution probes the exact digest on the local preview and records the observation and incident timeline. A live promotion is observed by commit, as below.

The growth flow derives a release key from the change, SHA and digest. It audits one released page, keeps the audit with the draft, requires independent review and a future schedule, and publishes only the approved draft version to a verified private destination. A successful provider receipt is immutable. A timeout or ambiguous response becomes `reconciliation`; the worker does not retry it automatically.

A project proposal can start one next change. Its link lives in the new change’s create command as `origin: { proposal }`; the event envelope stays at version 1. The proposal-derived command ID and project-scoped transaction return the original event on repeat submissions. The proposal retains its publication, release and original change links.

Tend can also observe a live release, and never deploys one. An owner sets one HTTPS release URL per project on a domain that carries the same `_shipgro` TXT proof as Grow's live audit and resolves only to public IPv4 and IPv6 addresses. A promotion approved in live mode binds that URL into the approved action. Executing it marks the release as under observation and returns; the worker, never the request, probes the URL. It checks the TXT proof and the addresses again on every attempt, connects to the checked address, follows no redirect and reads only the status and the `X-Release-Sha` header. The release is healthy only when an answer inside the observation window is HTTP 200 with the approved commit. Otherwise, when the window ends, the worker closes the observation without probing again and Tend opens an incident that records the last status and commit it saw inside the window; a later answer never counts. A live observation never becomes the rollback target, which stays the last healthy preview. The observation carries the environment `live`, the URL and the observed commit; preview observations keep no environment and stay sample. Retry and rollback still probe only the local preview. For tests, `TEND_DNS_SERVER` names a stand-in resolver and `TEND_LIVE_STUB_ORIGIN` a loopback HTTP site that receives the probe after every check has passed; neither belongs in a deployed installation.

An open incident can propose one fix change in Build. Each incident Tend opens gets its own ID, kept through acknowledgement and cleared when a release is healthy or under observation again. The link lives in the new change's create command as `origin: { incident, digest, sha }`, and the command ID is the incident ID, so the project-scoped transaction returns the original event on repeat submissions from any owner or operator, as for a Grow proposal. The API checks that the incident is still the open one on the active release, then writes the change's brief from Tend's record into the stored command: the last observation, its status and `X-Release-Sha`, the approved commit, failing check runs on that commit and the probe text that opened the incident. The engine's planner reads the brief beside the change title. Tend appends the proposal to the incident timeline without a version change, so a pending approval or acknowledgement stays valid. Proposing runs, pushes and deploys nothing; the engine run and Ship it stay a person's actions.

Fixtures can exercise these transitions locally, but they do not prove a live connector, vendor authorization or customer activity. The PR-4/5/7/8/12 web example keeps the synthetic comparison local. The room reads the existing snapshot, not the current repository head or a new probe. It compares full commit IDs before shortening them for display. Only a settled live match is evidence for the review link; the link itself neither authorizes nor creates a campaign. The worker owns expiry and the server still checks every action.

## Consequences

Every externally meaningful action has a reviewable evidence chain. Operators must resolve uncertain sends against destination receipts before taking another action. A future adapter must preserve the same source, digest, approval, receipt and reconciliation fields.
