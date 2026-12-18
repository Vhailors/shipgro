# ADR 0002: Keep tenant and project scope in every record

- Status: accepted
- Date: 2026-12-03

## Context

Shipgro stores changes, timeline events, worker jobs, receipts, artifacts, rooms and growth records. A user can belong to more than one project, so an object ID alone cannot establish authority or ownership.

## Decision

Every durable project record carries tenant and project scope. Database foreign keys use the composite project key. The API authenticates first, checks membership for the requested scope, and repeats that check inside transactions where a write or read depends on current membership. Queries include tenant and project predicates even when an object ID is also present.

The timeline is append-only. Actor plus command ID provides idempotency for change creation, while the event ID is the worker job and receipt key. Cross-scope rows are never returned as a convenience fallback.

## Consequences

Tenant isolation is enforced in storage and request handling instead of relying on callers to filter results. New tables and endpoints must carry the composite scope and must add a cross-scope contract case. The API can deliberately return not-found for a foreign object so it does not disclose whether that object exists.
