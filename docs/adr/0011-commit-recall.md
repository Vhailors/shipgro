# ADR 0011: Recall one commit from the installed copies that run it

- Status: accepted
- Date: 2026-12-22

## Context

People install a product themselves, and its maker loses sight of the copies. When one commit turns out to be faulty, the maker cannot say which copies run it, so everyone is told or nobody is. Tend observes one release address per project and knows nothing about other copies.

## Decision

- An installed copy keeps a receipt beside itself, `ship-receipt.json`: the product, the commit it was built from and when it was put there. The format is `InstallReceipt` in `packages/contracts/src/receipt.ts`, under the MIT License like the ship receipt (ADR 0006), so other tools can carry it. A ship receipt could not serve: it exists only once a change has a published post, and it describes the maker's release, not a copy.
- An owner or operator issues one report address per copy, `/installed/<key>`, with 192 random bits. The copy sends its receipt there when its owner runs a check. The maker never connects to a copy: copies sit behind firewalls, and reporting stays the choice of whoever runs them.
- Only a signed-in owner of the project can recall a commit. A recall names the commit, the reason, what must be true after the repair and the commit that repairs it. A commit is recalled once, and a recalled commit cannot be named as a repair.
- The answer to a report holds the recall of the commit that copy runs, or nothing. A copy on another commit never learns that a recall exists.
- A recall changes nothing on a copy. The copy writes it to `ship-recall.json` for its owner, who updates, or refuses with a reason. Neither side can switch a copy off or install anything.
- A copy counts as repaired when its receipt names the repairing commit. If it goes back to the recalled commit it is open again.
- Members see counts: called, asked, repaired, refused and silent, with the reasons owners sent. They do not see which copy is which. A copy that has an address and never sent a receipt counts as unknown, never as safe.
- `POST /installed/<key>` joins the public listener's paths (ADR 0005).

## Consequences

A maker can tell how many copies run a commit and watch a recall close, without reading anyone's installation. The count is as good as the reports: a receipt is a statement by the copy's owner, not a proof, and whoever holds a report address can report as that copy.

Receipts name one commit and not what it descends from. A copy updated straight to a release newer than the repair therefore stays silent, and a copy whose owner rewrote it is known only by the commit it was built from. A report address stays valid once issued. Recalls have no page, notice or public log yet, and nobody is notified: a copy hears of a recall at its next check.
