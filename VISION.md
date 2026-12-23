# Shipgro vision

Status: current vision of an open-source product that people run themselves.

## Product promise

Shipgro gives a team one private place to follow a change from code to a reviewed release and then to measured feedback. Every step keeps its project scope, names the evidence it used, and leaves a human decision before an external action.

The product is useful when a builder can show what changed, a reviewer can approve the exact release, an operator can see whether the released page is healthy, and a team can turn reviewed feedback into the next task without losing the trail.

## Who it serves

- Builders who need a constrained workspace for implementation and checks.
- Reviewers and owners who approve releases and publication drafts.
- Operators who need a project-scoped view of runners, evidence, incidents and receipts.

## Principles

1. Evidence precedes action. A release must carry its source, check result and observed digest before it can move forward.
2. A project boundary is a security boundary. Tenant and project identifiers travel through storage, authorization, jobs and evidence lookup.
3. Humans own consequential decisions. The system can prepare, validate and report; it does not silently publish or replay an uncertain send.
4. Private by default. Preview data, destinations, credentials and error context stay narrow, and local walkthroughs do not pretend to be customer activity. A ship receipt becomes public only when an owner or operator publishes it, and revoking it takes it down.
5. Recovery is explicit. Append-only records, idempotency keys, receipts and reconciliation states make uncertain work visible instead of hiding it.

## Success signals

- A project member can trace one change through its event, release checks, preview observation, campaign draft and publication receipt.
- A reviewer can approve only the current draft and an independent reviewer can schedule it for a future time.
- A paired runner reports a capability as supported only after the configured sandbox probe succeeds; detection alone is not support.
- An owner can share one change's receipt, showing what shipped and what it did, without exposing the rest of the project.
- A failed or uncertain provider response remains visible for review and is not retried automatically.
- A new builder can distinguish implemented behavior, launch boundaries and open requirements by reading this vision, the PRD and the ADRs.

## Current boundary

Shipgro is open source under AGPL-3.0 and runs on its user's own machine. `npm run demo` takes one change through the whole loop there with a scripted agent, a local Git server and local fixtures, and the website shows one such run beside an example with made-up data. It is not a hosted service, a billing system or proof of a live provider integration.

## Non-goals for this checkpoint

This checkpoint does not promise production identity, public TLS, hosted credentials, live connector qualification, billing, app-store distribution, selective tenant erasure, or a second external publishing destination. Those items need separate requirements and review.
