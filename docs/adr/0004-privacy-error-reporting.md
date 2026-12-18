# ADR 0004: Keep observability useful without collecting user data

- Status: accepted
- Date: 2026-12-03

## Context

Errors help operators diagnose the private preview, but request URLs, headers, bodies, terminal text, cookies and identities can contain secrets or personal data. Sentry SDK defaults can also change when the dependency changes.

## Decision

Services enable Sentry only for `production` and `preview`. The shared observation module makes every SDK data-collection category explicit and disabled, keeps only a bounded amount of deployed source context, drops console breadcrumbs, removes user data, strips query strings from request and breadcrumb URLs, and removes query or fragment fields. Local previews and tests do not report.

Operational logs must use event IDs, causation IDs, receipt IDs and bounded status values. They must not record raw headers, tokens, terminal streams or outbound payloads. Artifact links expire by default, and cold backups are treated as whole-installation sensitive archives.

## Consequences

Unexpected failures retain enough service and stack context to investigate while avoiding request content. An SDK upgrade that adds a collection category fails typechecking until its default is reviewed. Selective erasure across immutable records, objects and backups remains unavailable and must not be promised.
