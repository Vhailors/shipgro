# Shipgro alignment checkpoint

Checkpoint: `shipgro-alignment-1`
Status: documentation baseline complete; the founding session is recorded, and its requirements are listed as open in the PRD until each has an acceptance example.

## Evidence ledger

| Source class | Finding | Classification |
| --- | --- | --- |
| Founding session, opened 2026-12-01 and kept as a private working record outside this repository | The owner's opening prompt defines Shipgro as one product with three parts: Build (software factory), Ship and tend (deploy and maintenance) and Grow (growth and marketing). It asks for a website split into three colored parts by a line from top to bottom, with high-impact animation for investors, and for a phone app. It also requires a clean Git history free of tool, workflow and sensitive details. | Established |
| Founding product plan in the same private record | One trace connects the work item, change, release, campaign, observation and proposed work item. The plan’s complete-loop exit requires real runner work, a real release observation, an authorized test destination and captured evidence. | Established intent; PR-10 covers the room handoffs in the local preview, not the live exit |
| Earlier review of the private records | It recorded the founding session as absent, but the session was in the private record. | Superseded by the row above |
| Existing repository and README | The repository implements a change, room, release, feedback and error-reporting loop with synthetic fixtures and explicit launch boundaries. | Established |
| Owner-approved alignment request | Shipgro needs recoverable evidence, a current vision and PRD, ADRs for existing boundaries, and a checkpoint backlog. | Established intent |
| Earlier alignment checkpoint | Shipgro was deferred until more history was available; the current pass supplies the missing documentation baseline without inventing feature requests. | Established context |
| Owner-approved growth plan, 2026-12-05 | Shipgro competes with larger products per stage of its loop by linking all four stages in one trace. The owner chose public ship receipts as the first move, AGPL for the core with MIT for the receipt format, and careful review for receipts. | Established intent; built as PR-9 with ADR 0005 and ADR 0006 |
| Unreachable or unprovided stores | No claim is made about records that were not available to the review. | Unknown |

Raw transcripts, prompts, credentials, backups and private session files do not belong in this repository. Future evidence should be reduced to a source class, a short finding and a classification.

## Current implementation matrix

| Area | Current state | Proof in the repository |
| --- | --- | --- |
| Change and event trail | Implemented | API transaction, append-only migration, idempotency contract |
| Project room and runner | Implemented for self-hosting | Paired runner, constrained container, room and terminal routes |
| Release approval and observation | Implemented for local preview | Tend state machine, exact digest, gate checks and incident timeline |
| Feedback and publication | Implemented for the private destination contract | Page audit, independent review, receipt and reconciliation state |
| Privacy controls | Implemented for the documented preview scope | Shared Sentry collection policy and scrubbing |
| Ship receipts | Implemented for self-hosting; labeled sample unless the release was observed live (PR-12) | PR-9, ADR 0005, receipt module in Grow, end-to-end receipt steps |
| Room agent egress and saved diffs | Implemented with a stand-in CLI and a loopback model-host stand-in; a live Codex run needs a model credential | PR-11, ADR 0001, egress proxy and diff export in the runner, end-to-end room steps |
| Live release observation | Implemented against a stand-in DNS resolver and loopback site; no real public domain observed yet | PR-12, ADR 0003 and 0005, live probe in Tend, end-to-end live steps |
| Removal of a change on loan | Implemented; run end to end by the demo on 2026-12-23; no due-date reminder, measurement or return | PR-16, ADR 0009, `npm run demo` |
| Held places | Implemented for one step of a site: hold, private link, open on the live fix, let go; run end to end by the demo on 2026-12-23; no held counts, no script for other sites | PR-17, ADR 0010, `npm run demo` |
| Commit recall | Implemented through the API and a command for one commit: receipt, report, recall, refusal, counts; run by the demo on 2026-12-23, except a refusal; no page, notice or tracking through rewritten copies | PR-18, ADR 0011, `npm run demo` |
| Failure report before approval | Implemented for up to three predicted failures: one agent turn, scripts tried in the sandbox, repair, approval gate in the room, and a nightly stop signal in Tend for each one that could not be tested; run by the demo on 2026-12-23; a person answers a stop signal, with no notice when it is due | PR-19, ADR 0012, `npm run demo` |
| Licence choice | Recorded, not applied | ADR 0006 |
| Vision, PRD, ADRs and checkpoint | Implemented | `VISION.md`, `docs/PRD.md`, `docs/adr/`, this file |
| Session-sourced product requirements | Recorded as open; partly implemented | `docs/PRD.md` OR-1 to OR-7, each citing the founding session |

## Acceptance matrix

- **CP-1 Evidence is classified.** The ledger distinguishes established findings, established absence, inferred context and unknown coverage.
- **CP-2 Product intent is current.** `VISION.md` states the promise, users, principles, success signals and non-goals for the self-hosted product.
- **CP-3 Requirements are traceable.** `docs/PRD.md` maps user outcomes to current implementation and names explicit boundaries.
- **CP-4 Existing boundaries are recorded.** ADRs describe the runner sandbox, tenant and event scope, evidence flow, privacy policy, public ship receipts and the licence choice.
- **CP-5 Future work is ordered.** The backlog below makes source recovery precede feature claims.
- **CP-6 The baseline remains healthy.** Local typecheck and end-to-end checks pass without CI.

## Ordered backlog

1. **Recover remaining source coverage.** The founding session is recorded in the ledger. The founding product plan is also recorded. Other drafts and any later human prompt have not been reviewed for this checkpoint. Record only their project, intent, classification and evidence reference. Do not copy the raw session.
2. **Give each recovered requirement an acceptance example.** The PRD lists the founding session's requirements as OR-1 to OR-7 with their evidence. Add a concrete acceptance example to an entry before it is built. A requirement without a source remains unknown.
3. **Implement established runtime gaps.** Build only requirements accepted in step 2, then extend the end-to-end contract at the cheapest layer that sees the behavior.
4. **Qualify live boundaries separately.** Define and review production identity, TLS, managed credentials, backup retention, connector authorization, billing and public launch before enabling any of them.
5. **Resolve data lifecycle work.** Specify reviewed project exports and selective erasure before changing immutable timelines, object versions or whole-installation backups.

## Checkpoint exit rule

The next implementation task may start when it names a source-backed requirement, its acceptance example and its boundary ADR. Until then, this documentation baseline is the complete Shipgro alignment work; a feature that neither the founding session nor the PRD names is not implied.
