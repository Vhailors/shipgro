# ADR 0007: Ship it opens a draft pull request and never merges

- Status: accepted
- Date: 2026-12-17

## Context

The website says that Ship it opens a pull request, but a saved room diff stopped at review (PR-11). Opening one means writing to a person's GitHub repository, which no other part of Shipgro does: Tend only reads issues, pull requests and check runs (ADR 0003). A write needs a credential, a fixed place it may write and a rule for what it never does.

## Decision

- The API writes through a GitHub App the owner installs on one repository, the same installation and repository Tend reads (`TEND_INSTALLATION_ID`, `TEND_REPOSITORY_ID`). `SHIP_APP_ID` and `SHIP_APP_KEY_FILE`, the App's private key in a file only the API user can read, enable it. For each Ship it the API asks GitHub for a one-hour installation token for that one repository with contents and pull requests write, and refuses a token that comes back with any other permission or repository. The token reaches Git as a request header in the environment, never on a command line, and is never stored.
- Only an owner or operator can ship. The first Ship it of a change records its diff's SHA-256, the run's starting commit and the approval time. Every later Ship it of that change must name the same hash; the bytes read from the object store must match it before anything is recorded or sent. A diff that changes `.github/workflows/` is refused before it binds its change, because GitHub needs the workflows permission for it and the token never asks for that. A change on loan ships only as the diff whose removal passed (ADR 0009).
- The API first looks for the change's pull request: if an earlier attempt opened it, that pull request is the answer and the branch is not pushed again, since people may have pushed to it since. Otherwise it applies the diff to the starting commit in a temporary Git directory and pushes one commit to `shipgro/<change>`, with a fixed author and the approval time as its date, so a retry rebuilds the same commit and its push changes nothing. It never force-pushes and never names the default branch. It then opens one draft pull request from that branch against the default branch.
- Shipgro never merges. Merging stays a person's decision on GitHub, under the repository's own branch rules and reviews.
- Tend reads the new pull request at the pushed head at once, so its existing check-run gating applies from the start; webhook deliveries then move the recorded state and head, and record the commit a merged pull request landed as. The project room's review thread and change list link the pull request, and the phone shows it as a read-only item that sends no push notification.

## Consequences

A reviewed diff reaches GitHub as a draft that people can review, test and merge there. Merging, branch protection and any later pushes stay with the repository. The API needs Git on its host; the self-host Compose API container does not include Git or the App key yet, so Ship it there answers that draft pull requests are not configured. `npm run demo` gives its API both, and a local Git server (`apps/demo/src/forge.ts`) on the API's loopback that answers the same installation token, repository and pull request calls, so the same code opens the demo's draft pull requests without GitHub; the Merge button on that server's pull request pages stands in for GitHub's; its pull request pages are plain HTTP on `localhost`, which only a loopback server's answer may name.
