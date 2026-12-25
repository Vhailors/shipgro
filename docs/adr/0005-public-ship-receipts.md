# ADR 0005: Publish ship receipts only by owner choice, from existing records

- Status: accepted
- Date: 2026-12-05
- Amended: 2026-12-09, live receipts (PR-12)
- Amended: 2026-12-10, a three-path public listener (PR-13)
- Amended: 2026-12-22, held places on the public listener (PR-17, ADR 0010)
- Amended: 2026-12-25, a live receipt names the merge it was observed as (ADR 0003)
- Amended: 2026-12-22, installed copies' reports on the public listener (PR-18, ADR 0011)

## Context

The owner approved a growth plan whose first move is a public receipt for each traced change: one page, and a picture for sharing, that shows what shipped and what it did. Every other Shipgro record is private and project-scoped (ADR 0002), and observability collects no user data (ADR 0004). A public page is therefore a deliberate exception, and it must not become a way to read anything else.

## Decision

A ship receipt is built from records Shipgro already keeps: the change title, the Tend release (commit, check results, release digest and its observation) and the Grow campaign (publication receipt, consented visits and proposed task). No new table is added; the receipt state lives on the campaign record.

- Only an owner or operator can publish or revoke a receipt. Publishing needs a published post and a Tend observation of HTTP 200 for the exact change, commit and digest of that campaign. Each publish and revoke is appended to the campaign's receipt log with the actor and time, which members see in the project room.
- Publishing snapshots the change title, check results and health observation, because Tend keeps only the latest observation. Visits and the proposed task are read live from the campaign.
- The link is `/r/<token>` with 192 random bits and no tenant or project identifiers. The share picture is `/r/<token>/image.png`, rendered from the same values. It leaves out characters its bundled font lacks, such as emoji or non-Latin scripts, so rendering never fetches fonts from outside services; the page keeps the full text. Revoking deletes the token, so both return not found; publishing again creates a new token.
- The page and picture show no actor identities, terminal text, query strings, tenant or project identifiers, or another project's records. The post link keeps only its origin and path. A missing visit count shows as not measured, never zero.
- A receipt says live only when Tend observed its release on the owner's live release URL with the approved commit or the commit GitHub made by merging it (ADR 0003, PR-12); in the second case the receipt names both. Publishing snapshots that environment with the health observation; every receipt whose release was observed on the local preview service stays labeled sample. Tend observes the live release and never deploys it.
- The footer names the neutral display name (`PREVIEW_DISPLAY_NAME`, falling back to `Private preview`) and the one-command self-host. It says open source and links the source only when `RECEIPT_SOURCE_URL` is set, which ADR 0006 allows only once the repository is public.
- An owner may let people outside the installation reach receipts, campaign visits, held places, installed copies' reports and GitHub deliveries, and nothing else. `PUBLIC_LISTEN_PORT` opens a second listener in the API process that answers only `POST /hooks/github`, `GET` and `POST /visit/<id>`, `GET /r/<token>` with its picture, `POST /hold/<key>`, `GET` and `POST /place/<token>`, and `POST /installed/<key>`, and 404 to everything else, including sign-in, readiness, project routes and the entitlement hook. `PUBLIC_LINK_ORIGIN`, an HTTPS domain without a port, names where those links point: visit links, the visit form's Origin check, receipt URLs, held places and installed copies' reports use it. Sign-in, session cookies and the project room keep `PUBLIC_ORIGIN`, so a public link origin never moves sign-in off the owner's machine. The API refuses to start with a malformed value. How the listener reaches the internet, such as a tunnel, is the owner's choice; the tunnel's operator terminates TLS and sees those requests.
- Pages send `noindex`, `no-store`, `no-referrer` and a content security policy with no scripts.

## Consequences

An owner can share proof of a change without exposing the rest of the project, and can take it down at once. A receipt can only be published while its release is still the active, healthy one; a later release blocks publishing an older receipt. Opening the public listener to the internet is an owner decision per installation; posting a receipt from an account, hosting the whole installation publicly and going public remain separate owner decisions.
