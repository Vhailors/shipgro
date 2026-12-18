# ADR 0006: AGPL for the core, MIT for the receipt format

- Status: accepted; in force since the repository went public
- Date: 2026-12-05

## Context

The founding session describes Shipgro as an open-source SaaS: free self-hosting now and a paid hosted service later. The owner compared AGPL with MIT parts, Apache 2.0 for everything, the Functional Source License and staying private, and chose AGPL for the core with MIT for the parts other tools should embed.

## Decision

- The core, meaning everything in this repository not listed below, will be licensed under the GNU Affero General Public License, version 3. A company that offers a modified Shipgro as a network service must share its changes.
- The ship receipt format, `packages/contracts/src/receipt.ts`, will be licensed under the MIT License, so other tools can read and write receipts freely. A future GitHub integration that comments on pull requests will also be MIT.
- Both licences apply from the public repository's first commit, which was exported from an audited snapshot rather than the private history (PRD OR-6) under the approved public name (PRD OR-7). `LICENSE` holds the AGPL text, `packages/contracts/LICENSE-MIT` the MIT text, and `NOTICE` names every part with its own licence, including the Apache-2.0 engine code in `packages/engine`. Setting `RECEIPT_SOURCE_URL` lets receipts say open source.

## Consequences

Shipgro can be called open source at launch, and closed resellers must share changes. Some companies avoid AGPL dependencies; the MIT receipt format keeps integrations unaffected. The receipt format file must keep importing nothing from the AGPL core.
