# Security

## Reporting a vulnerability

Report it privately through GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue, pull request or discussion about it.

Include what you found, the commit or version, the steps that show it and what an attacker gains. The maintainers acknowledge a report within seven days, agree a fix and disclosure date with you, and credit you in the advisory unless you ask otherwise.

## Scope

In scope: this repository's code and its documented self-hosted setup, in particular the runner sandbox and its egress proxy (ADR 0001), the tenant and project boundary (ADR 0002), release observation (ADR 0003), error-report scrubbing (ADR 0004) and public ship receipts (ADR 0005).

Out of scope: an installation run with the sample credentials from `README.md`, which are for a trusted laptop only, and problems in third-party services the project talks to, which belong to their own maintainers.

## Supported versions

The project has no releases yet; only the latest commit on the default branch receives fixes.
