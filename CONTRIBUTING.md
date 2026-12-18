# Contributing

Thank you for helping. This file says how a change gets in.

## Sign off every commit

Every commit carries a `Signed-off-by` line with your real name and an address you can be reached at. It states that you agree to the [Developer Certificate of Origin](https://developercertificate.org/) 1.1: you wrote the change, or have the right to submit it under the project's licence. Add it with `git commit -s`. A pull request with an unsigned commit waits until each commit is signed off; `git rebase --signoff` fixes a branch.

The core is licensed under the GNU Affero General Public License, version 3 (`LICENSE`), and the receipt format in `packages/contracts/src/receipt.ts` under the MIT License (`packages/contracts/LICENSE-MIT`); `NOTICE` lists every part with its own licence and ADR 0006 (`docs/adr/0006-licence-choice.md`) says why. Signing off agrees that your change is offered under the licence of the files it touches.

## Before you open a pull request

1. Read `VISION.md` and the PRD and ADR sections your change touches. A change to the runner sandbox, the tenant and project boundary, release observation or public receipts needs its boundary ADR kept true.
2. Run `npm run check`. It needs Docker and the OpenSSL command-line tool, and runs the typechecks, the web build and the end-to-end contract.
3. Run `npm run scan:publish`. It fails on secrets, private host names, personal addresses, the names of tools that helped write the change, and binary files with no known licence. Remove what it reports instead of working around it. A new picture, font or film needs its licence beside it or its source added to the `provenance` table in `scripts/scan-publish.mjs`.
4. Write commit subjects as `type(scope): summary`, using `feat`, `fix`, `docs`, `test`, `refactor`, `perf` or `chore`.

## Keep your tools out of the repository

Editor and assistant folders, prompts, transcripts and local notes stay on your machine. List such folders in `.git/info/exclude` or your global Git excludes file, not in `.gitignore`.

## Reporting problems

Report a security problem privately, as `SECURITY.md` describes, never in a public issue. Everyone taking part follows `CODE_OF_CONDUCT.md`.
