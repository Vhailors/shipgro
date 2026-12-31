# ShipGro

ShipGro is free, open-source software that takes one code change from AI agents through your approval and a checked release to what visitors did next. It runs on your own machine; nobody hosts it for you. The example on its website is made up, and the run shown there is a recording of the demo below; neither represents customer activity.

## Quickstart: a first agent run

You need a Linux machine with Docker Engine and Compose 2.23.1 or later, Git, and Node 24 with npm. No GitHub, model or cloud account is needed.

```sh
git clone <this repository> shipgro && cd shipgro
npm run demo
```

`npm run demo` starts the whole stack with a paired runner, then takes one change of a small demo site through every stage, merges three more on top of it, lets a stopped visitor back in, recalls the faulty commit from installed copies, and prints what each step did:

1. **Build.** A scripted agent plays planner, builder, reviewer and tester, each step in its own sandbox. Its first build leaves the page's description empty, so the tester fails and the run sends the work back to the builder as Repair 1 of 2; after the repair both checks pass. The same agent then writes the change's incident report as if from a year ahead and names three failures. One comes true in the sandbox, a description too long for a search result, so the builder repairs it as Repair 1 of 2; one does not, and one cannot be tested. The change is on loan, so the tester also passes the page with the change taken out again before the run waits at its approval gate. It runs no model and its sandbox may reach no host, which each step's containment receipt shows.
2. **Ship it.** The approved diff becomes a draft pull request on a local Git server that answers the part of GitHub's API that Ship it uses.
3. **Tend.** That server runs the pull request's commit check (the page has a title and no empty description) and reports it as a GitHub check run would. Tend sees it pass, and the demo promotes the pull request's head to the local preview.
4. **Grow.** Grow audits the released page and drafts a campaign brief that cites the audit.
5. **Return date.** The demo merges the pull request, then three later changes, each built and shipped the same way. After every merge the engine tests by itself that the first change can still be taken out. The third later change rewords the line the first one added, so the builder reworks the removal. The demo then prints the diff that would return the change.
6. **Held place.** The site's code field takes only five digits of a six-digit code, so its last step stops everyone. A visitor holds their place there and gets a private link. The fix is built, shipped and deployed, and once Tend sees its commit live the same link opens the step. To be that visitor yourself, open http://127.0.0.1:18083/site when the demo says so and press **Hold my place** after the page stops you.
7. **Commit recall.** Three copies of the site are installed under `.runtime/demo/installations`, each with its receipt. Two run the commit with the faulty code field and one already runs the fix. The owner recalls that commit: only the two are asked, the demo updates them as their owner would, and both report the new commit.

It ends with the project room's link, `http://localhost:18081/projects/dddddddd-dddd-4ddd-addd-dddddddddddd?tenant=aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa`. Sign in first at http://localhost:18080/login as `preview` / `local-preview-only`. The pull request's page is at http://localhost:18083. Run `npm run demo` again for another change; `npm run demo -- stop` stops the stack and keeps its data.

The first run pulls images, installs packages and builds the web app; on a fresh machine with a fast connection that takes about ten minutes or more, and later runs skip that setup. Each new demo folder gets its own Compose project (`loop-demo-` followed by a unique ID), so a fresh clone never reuses another demo’s pull request history. Older folders keep using `loop-demo`. All demos and `npm run selfhost` share ports, so stop one before starting another. Its files (settings, the demo App's key, the Git server's repository and the runner's clone and state) live in `.runtime/demo`. The ports, sample credentials and keys are for a trusted machine only.

The demo's runner talks to the host's Docker through `/var/run/docker.sock`, so it can start sandboxes; it runs as your user, with the socket's group. To run Codex or Claude Code instead of the scripted agent, pair a runner as described in [Run a runner in Compose](#run-a-runner-in-compose).

## Product records

The current product promise is in [`VISION.md`](VISION.md). Requirements and acceptance boundaries are in [`docs/PRD.md`](docs/PRD.md). Existing architecture decisions are recorded in [`docs/adr/`](docs/adr/), and the source-classified future-work checkpoint is [`docs/checkpoint.md`](docs/checkpoint.md).

These records describe the software in this repository. They do not turn fixture evidence into live provider qualification or public-launch approval.

## Run it on your machine

From the source distribution, run `npm run selfhost` with Docker Compose 2.23.1+ and npm installed. Compose uses pinned images, installs locked dependencies, creates PostgreSQL and object storage, imports the local identity realm, and builds the web app. Open http://localhost:18081. The realm's `loop-demo` client takes the sample password directly, so local scripts such as `npm run demo` can sign in. Sign in at http://localhost:18080/login as `preview` / `local-preview-only`, then open http://localhost:18081/projects/bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb?tenant=aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa. The ports and sample credentials are for a trusted laptop only. Never expose this configuration publicly.

Run `npm run check` before a release review; it needs Docker and the OpenSSL command-line tool (1.1.1 or later, for `req -addext`). It typechecks the API, web and mobile workspaces, builds the web app, and runs the local end-to-end contract.

The API exposes `GET /readyz` without sign-in for local orchestration. It returns 200 only after the database accepts a simple readiness query.

### Run a runner in Compose

The `runner` service in `compose.yaml` (profile `runner`) is a paired runner in a container. It starts sandboxes through the host's Docker, which reads mount sources on the host, so it needs `RUNNER_HOME`: a folder it mounts at the same path, holding `RUNNER_STATE`, `RUNNER_REPO` and the agents' binaries and credential files. Set `RUNNER_UID` to the owner of that folder and `DOCKER_GID` to the group of `/var/run/docker.sock`, plus the pairing and agent settings below, then run `COMPOSE_PROFILES=runner npm run selfhost`. It runs in the API's network and reaches it at `127.0.0.1`. Its sandboxes and their egress proxies use the pinned `node:24-alpine` image; its own image adds Git, GNU tar and the Docker client to it. `npm run demo` sets all of this up for the scripted agent.

### Run a runner on the host

For a separate runner, install the locked workspace with Node 24 and `npm ci`; provide Docker, Git, an approved CLI, a clean Git repo with a commit, and a private state directory. Set `RUNNER_TENANT` and `RUNNER_PROJECT` to the selected UUIDs and `RUNNER_PAIR_KEY` to a shared random secret (at least 32 bytes) in both the API and runner environments. Recreate the API after changing the pairing. Set `ROOM_API=http://localhost:18080`, `RUNNER_STATE`, `RUNNER_REPO`, `CODEX_BINARY`, `RUNNER_IMAGE` (local immutable Docker image ID with `/bin/sh`, `cp` and `tar`) and `RUNNER_PROXY_IMAGE` (local immutable Docker image ID with Node 24, such as the Compose `node:24-alpine` image) on the runner; run `npm run runner`. Use HTTPS for a remote control plane. Rotate the key and stop the runner to revoke pairing. Disconnected clients can reattach, but a restarted runner interrupts the process. Do not mount ambient credentials or a Docker socket into terminal workspaces.

A session's only network route is a proxy the runner starts beside it, which admits Codex's model host `api.openai.com` on port 443 and refuses everything else; the session's network has no IPv6 and gives it no address on the runner's host either, and the proxy dials only public addresses. Save work needs `/dev/shm` as a tmpfs, as on standard Linux, to unpack the work area in memory instead of on disk, and protected swap: no swap, zram without a writeback device (or with an encrypted one), or swap on an encrypted (dm-crypt) device. A host with a plain swap partition or a swap file on an unencrypted disk refuses Save work until its swap is changed, for example with `swapoff` and zram. A session or step that mounted no credential, such as the scripted agent's, has nothing to remove and saves on any swap. To let Codex reach its model, write its `auth.json` with an API key, for example `{"OPENAI_API_KEY": "sk-..."}`, to a file only the runner user can read, and set `RUNNER_CREDENTIAL` to its path; each session mounts a copy taken at its start, and the runner removes its values from terminal output, agent replies and saved diffs. Never point it at your own Codex home. In the brief stage an owner or operator binds the run to a change. **Save work**, or marking implement done while its terminal runs, stores the work area's diff against the starting commit, at most 1 MiB, as an artifact of that change and shows it in the review stage. A run keeps the change it started or first saved with, even if the room is bound to another one later. A larger diff is refused and nothing is stored. ADR 0001 records the boundary.

The room shows the last capability report from its paired, online runner. **Supported** means the configured binary passed the sandbox version check: for Codex, the room's terminals and engine steps can use it; for Claude Code and the scripted agent (`RUNNER_SCRIPTED_AGENT`, the demo's `apps/demo/agent.sh`), engine steps can. **Detected** means only that a host CLI answered `--version`; **unavailable** means no successful probe or, for HEI, no identified binary. The four selectable panes are task sessions, not four vendor integrations. A fixture runner report can test the room display, but does not prove a real CLI session or vendor authorization.

### Agent engine

An owner or operator can run a change through four roles, planner, builder, reviewer and tester, with a failure report before the approval, choosing Codex, Claude Code or the scripted agent for each: `POST /projects/<tenant>/<project>/engine` with `{"change": "<id>", "agents": {"planner": "codex", "builder": "claude-code", "reviewer": "codex", "tester": "claude-code"}}`. To offer Claude Code, set `CLAUDE_BINARY` to its standalone binary on the runner and `RUNNER_CLAUDE_CREDENTIAL` to a file only the runner user can read holding its `.credentials.json`; never point it at your own Claude home. The planner's plan reaches the builder, the builder's diff reaches the reviewer and tester, who run side by side, and the run waits for `POST .../engine/<run>` with `{"decision": "approve"}` or `"reject"`. Each hop is a message in the project room under the relay's budgets, and the builder's diff lands in the review thread, where Ship it can open a draft pull request from it. Runs of several changes share the runner's slots (`RUNNER_MAX_SESSIONS`, its CPUs and free memory). Every step runs in a sandbox of its own that reaches only its agent's model host (the scripted agent's reaches none), and ends with a containment receipt naming that host, each connection the proxy refused, each file its credential was removed from and the hash of the diff it saved; `GET .../engine/<run>` returns the run's timeline with its receipts. ADR 0008 records the engine; its core is derived from YAAO under the Apache License 2.0, as `packages/engine/NOTICE` says.

### Failure report before approval

Once the reviewer and tester pass a change, one more agent turn writes its incident report as if from one year ahead: at most three failures, each with the exact state that triggers it, a script that sets that state up, and what you would see after release. The scripts then run in a sandbox without an agent, a credential or a route to any host. A failure that happens there, and does not happen without the change, goes back to the builder, at most twice; the repaired change passes the reviewer, the tester and the same scripts again. Nothing the agent only claims can block a change.

The project room's **Approval gate** shows each waiting change with its report: which failures came true, which did not and which could not be tested, each of those with its stop signal: what you would see after release if the failure is real. An owner or operator presses **Approve** or **Reject** there. `GET /projects/<tenant>/<project>/engine` carries the same reports.

Once Tend sees the change live on your release URL, each failure that could not be tested becomes a scheduled check in the Tend lane with that stop signal. Tend cannot read such a signal itself, so the check comes due every night at 02:00 UTC and waits for an owner or operator to press **Not seen** or **Stop signal seen**. A signal that was seen goes on Tend's timeline and ends the asking; it promotes, rolls back and deploys nothing. **Cancel check** stops one that no longer matters. A change that Tend has only seen on the local preview gets no such check.

The report runs the tester's agent; add `"forecaster": "codex"` or `"claude-code"` to `agents` to choose another. On Claude Opus 5.6 a report that reads 30,000 tokens and writes 6,000 costs about $0.25. Claude Code is told to stop the turn at $0.50, which leaves the change without a report and its approval open; Codex has no such stop. ADR 0012 records the boundary.

### Changes on loan

A change can go out with a promise and a due date: add `"loan": {"measure": "visits from search a week", "target": 40, "due": "2027-01-31", "missed": "return"}` to the `change.create` command (`POST /projects/<tenant>/<project>/commands`); `missed` is `return` or `extend`. Its engine run then also tests the project with the change taken out again, and Ship it takes only a diff whose removal passed. Once its pull request is merged, the engine tests the removal at every commit `RUNNER_REPO` moves to, and has the builder rework it when a later change touched the same lines. Pull merges into that clone yourself; the runner does not fetch. The runner needs Git 2.45 or later for this. `GET /projects/<tenant>/<project>/loans` lists each loan with every test of its removal and the artifact holding the newest one. When a removal stops working, the room's review thread says so at that commit. Nothing is taken out automatically, and nothing measures the promise or reminds you of the date yet. ADR 0009 records the design.

### Held places

A visitor whom a fault on your site stops can hold their place and come back once the fix is live. Set the project's live release URL in Tend first; the step must be on the same site.

1. Add the step: `POST /projects/<tenant>/<project>/places` with `{"op": "step", "title": "Confirm your email", "url": "https://example.com/signup"}`. The answer's `hold` is the address your button posts to and its `key` names the step.
2. Put the button on the page as a plain form, `<form action="<hold>" method="post"><button>Hold my place</button></form>`, and keep what the visitor typed in their browser when it is sent. The visitor lands on their private link.
3. Name the fix: `{"op": "fix", "step": "<key>", "change": "<change>"}` on the same route. Promote its pull request in live mode with that change selected as the project change. When Tend sees the approved commit live, every place at the step opens.
4. The link then returns the visitor to your page with `?place=open`, where the page restores what it kept. `?place=gone` means they let the place go, and the page deletes it. `apps/demo/site/index.html` does both.

Shipgro stores the step and each place's dates, never what was typed. A place ends after 30 days. `GET` on the same route lists the project's steps. ADR 0010 records the boundary.

### Commit recall

When people install your product themselves, you can call one faulty commit back from only the copies that run it. This version works through the API and a command; it has no page yet.

1. Give each copy its own report address: `POST /projects/<tenant>/<project>/recalls` with `{"op": "installation"}`. The answer's `report` is shown once. Whoever holds it can report as that copy, so hand it only to the copy's owner.
2. After each install or update, the copy keeps its receipt: `node packages/tend/src/installation.ts keep <folder> <product> <commit>`. The command needs only that file and Node, so you can ship it with your product under this repository's licence.
3. The copy's owner reports with `SHIP_REPORT_URL=<report> node packages/tend/src/installation.ts check <folder>`, by hand or on a schedule.
4. An owner of the project recalls a commit on the same route: `{"op": "recall", "commit": "<faulty>", "fixedBy": "<repair>", "reason": "…", "condition": "…"}`, both commits in full. `condition` says what must be true after the repair.
5. At its next check, a copy on that commit is told why and what repairs it, and keeps that in `ship-recall.json`. Any other copy hears nothing. The owner installs the repair and runs `keep` and `check` again, or declines with `refuse <folder> <reason>`.

`GET` on the same route counts the copies called, asked, repaired, refused and silent for each recall, and the copies that never sent a receipt as unknown. A recall never changes, stops or updates a copy. ADR 0011 records the boundary.

## Ship receipts

A ship receipt is a page for one change that anyone with its link can open without signing in. In the project room's Grow world, an owner or operator can publish one for a campaign whose post is published and whose release is still the active, healthy one. The page at `/r/<token>` on the API's `PUBLIC_LINK_ORIGIN` (falling back to `PUBLIC_ORIGIN`) shows the change title, commit, check results, release digest, release health, post link, consented visits within seven days (or not measured) and the proposed next task. `/r/<token>/image.png` is a 1200 by 630 share picture with the same values; it leaves out characters its bundled font lacks, such as emoji, rather than fetch fonts from outside. Revoking makes both return not found; publishing again creates a new link. The room logs who published or revoked and when.

A receipt says live only when Tend observed its release on the project's live release URL (below); every other receipt is labeled sample. The footer uses `PREVIEW_DISPLAY_NAME` and names `npm run selfhost`; set `RECEIPT_SOURCE_URL` to the address of the source your installation runs, the public repository for an unmodified copy, which makes the footer say open source and link the source. A copy you changed and serve to others should link its own source, as the AGPL asks. `SOURCE_URL` does the same for the website, which then links the source and names it in the commands visitors copy; both take only an HTTPS address. A receipt is public only to people who can reach this API, or its public listener when the owner opens one (below). ADR 0005 records the boundary.

## Draft pull requests

**Ship it** in the project room's review thread turns a saved diff into a draft pull request on the project's GitHub repository. It needs the API on a host with Git, the Tend settings below for one GitHub App installation and repository, and two more API settings: `SHIP_APP_ID`, the App's ID, and `SHIP_APP_KEY_FILE`, the path of the App's private key, readable only by the API user. Give the App contents and pull requests write on that repository. The run's starting commit must already be on GitHub, so the runner's `RUNNER_REPO` should be a clone of that repository with its `HEAD` pushed. The self-host Compose API container has neither Git nor the key, so there Ship it answers that draft pull requests are not configured; `npm run demo` gives its API both and a local Git server in GitHub's place.

Only an owner or operator can ship. Each saved diff shows its SHA-256; Ship it sends that hash, and the first one for a change binds it. The API asks GitHub for a one-hour token for that one repository with contents and pull requests write only, applies the diff to the commit its run started from, pushes one commit to `shipgro/<change>` and opens a draft pull request against the default branch. Pressing it again answers with the same pull request. A different hash for the same change, or stored bytes that no longer match, is refused before anything reaches GitHub. Shipgro never merges, force-pushes or writes to the default branch. Tend reads the pull request at its head, so its check runs gate promotion as for any pull request, and webhook deliveries keep the room's and phone's state and head current. A diff that changes files under `.github/workflows/` is refused, since GitHub takes workflow changes only from a token with the workflows permission, which this one never has. A diff saved by a runner from before this version has no starting commit and cannot ship; save it again. `SHIP_GITHUB_API_STUB` and `SHIP_GITHUB_GIT_STUB` point Ship it at a loopback server that speaks GitHub's API and Git instead, such as the demo's (`apps/demo/src/forge.ts`) or the end-to-end test's; a pull request page there may be plain HTTP on `localhost`. ADR 0007 records the boundary.

## Live release observation

Tend observes a live release; it never deploys one. In the project room's Tend world, an owner sets one HTTPS release URL. Its domain needs the DNS TXT record `_shipgro.<domain>` set to `project=<tenant>/<project>`, and every address it resolves to must be public. An owner or operator can then approve a promotion with Observe ticked and deploy the approved commit, or merge its pull request and deploy that, by their own means. The worker requests the URL every second, without following redirects, until it answers HTTP 200 with an `X-Release-Sha` header equal to the approved commit within the observation window, which marks the release healthy and live. The commit GitHub makes when it merges the approved pull request at that commit, by merge, squash or rebase, counts too, so a site that deploys from the default branch matches; any other commit does not. Tend learns of the merge from the `pull_request` webhook. Every address the domain resolves to, IPv4 and IPv6, must be public. If the window ends first (`TEND_LIVE_WINDOW_SECONDS`, 600 by default), Tend opens an incident recording the last answer. Retry and rollback still use the local preview, and roll back to the last healthy preview, never to a release seen only live. The web app sends `X-Release-Sha` from the commit it was built from (`VERCEL_GIT_COMMIT_SHA`, `SOURCE_COMMIT` or Git) and leaves it out when none is known. The self-host web container has no Git checkout, so pass the commit you built from, for example `SOURCE_COMMIT=$(git rev-parse HEAD) npm run selfhost`. `TEND_DNS_SERVER` and `TEND_LIVE_STUB_ORIGIN` exist only for the end-to-end test. ADR 0003 records the boundary.

## Run a live loop

A live loop lets a few paths of a private installation answer the internet: GitHub deliveries to Tend, campaign visits, ship receipts, held places and installed copies' reports. Sign-in, the project room, the runner and everything else stay on the owner's machine. ADR 0005 records the boundary.

- `PUBLIC_LISTEN_PORT` opens a second listener in the API that answers only `POST /hooks/github`, `GET` and `POST /visit/<id>`, `GET /r/<token>` with its picture, `POST /hold/<key>`, `GET` and `POST /place/<token>`, and `POST /installed/<key>`, and 404 to everything else.
- `PUBLIC_LINK_ORIGIN`, an HTTPS domain without a port, is where visit links, receipt URLs, held places and installed copies' reports point, and the only origin the visit form accepts. Sign-in and cookies stay on `PUBLIC_ORIGIN`. Unset, links use `PUBLIC_ORIGIN`.

In Compose, setting `PUBLIC_LINK_ORIGIN` in your shell opens the listener on `127.0.0.1:18082`, and the `live` profile adds `publisher`, the Grow worker that posts scheduled campaigns. Compose passes these settings from your shell when they are set, and leaves them unset otherwise:

- API: `PUBLIC_LINK_ORIGIN`, `TEND_TENANT`, `TEND_PROJECT`, `TEND_INSTALLATION_ID`, `TEND_REPOSITORY_ID`, `TEND_CHECK_APP`, `TEND_CHECK_NAME`, `TEND_WEBHOOK_SECRET`, `TEND_INSTALLATION_READ_TOKEN`, `TEND_LIVE_WINDOW_SECONDS`, `GROW_TENANT`, `GROW_PROJECT`, `GROW_RELEASE_URL`, `GROW_TEST_ACCOUNT` and `GROW_MASTODON_ORIGIN`.
- Publisher: `GROW_ENABLE_PRIVATE_PUBLICATION` (`yes` to post), `GROW_TENANT`, `GROW_PROJECT`, `GROW_TEST_ACCOUNT`, `GROW_MASTODON_ORIGIN`, `GROW_MASTODON_TOKEN` and `GROW_ACCOUNT_DAILY_QUOTA`. Only the publisher receives the Mastodon token. Without the first five it exits at once and posts nothing.

Reach the listener through a tunnel of your choice, for example a Cloudflare quick tunnel, which needs no account:

```sh
cloudflared tunnel --url http://127.0.0.1:18082
# then, with the printed https://….trycloudflare.com address and your TEND_ and GROW_ settings exported:
PUBLIC_LINK_ORIGIN=https://example.trycloudflare.com COMPOSE_PROFILES=live npm run selfhost
```

Point the GitHub App's webhook at `<PUBLIC_LINK_ORIGIN>/hooks/github`. A quick tunnel gets a new address when it restarts: set the new one and run the command again, which recreates the API, and update the webhook. Recreating the API voids visit forms opened in the last five minutes. Links made before the restart keep the old address and stop working: a posted campaign's visit link stays as posted, and a published receipt keeps its old URL until you revoke it and publish it again. The tunnel's operator terminates TLS, so it sees the hook, visit and receipt requests. Stop the tunnel to close the paths; without `PUBLIC_LINK_ORIGIN` and the profile the installation runs as before.

## Public website

These settings tell the web app's public pages about your deployment. Set them before `next build`, which writes the pages.

- `SITE_URL`: the site's https address. The canonical links, sitemap, `robots.txt`, `llms.txt`, share image and structured data all use it, so a new domain is this one change and a rebuild. Without it those addresses are left out.
- `SITE_OPERATOR`: who runs the site, as lines separated by `|` with the name first, such as `Example Ltd|1 Example Street|Example City`. ShipGro's own site does not read it: it names Raijuna and links https://www.raijuna.com/seller.
- `SITE_CONTACT`: the operator's email address. `/privacy` and `/terms` exist only when both this and `SITE_OPERATOR` are set; ShipGro's own site needs only this one. Read both texts before you publish them: they describe this website as shipped, and are no legal advice.

Search engines are told not to list the site until `SITE_URL` names a domain of your own; an address ending in `.vercel.app` stays hidden. Project rooms and the sample task are never listed.

Each built-in blog article is one file in `apps/web/app/blog/articles`, listed in `apps/web/app/blog/posts.ts`; the blog page, `/feed.xml`, the sitemap and `llms.txt` read that list. The guides in `apps/web/app/guides/pages`, listed in `guides.ts` beside it, compare tools for people who are choosing one; they share the articles’ page, sitemap and `llms.txt`, and stay out of the feed. An article answers its title's question in the first two sentences, dates its sources and links one other Raijuna product with `rel="nofollow"`.

For the original site, keep reviewed additions out of Git. In a fresh, disposable checkout, stage only the cumulative release set under `blog-release/shipgro/YYYY-MM-DD/`. Each `manifest.json` identifies the site, date, canonical URL, draft, facts and review SHA-256 digests (`draft_sha256`, `facts_sha256`, `review_sha256`). Its `files` map binds each repository-relative path to the SHA-256 of the bytes under `files/`. Supply one `apps/web/app/blog/articles/<slug>.tsx` exporting `post` and optional images under `apps/web/public/blog/<slug>/`. The build generates the registry, not the packet.

Only the production publisher may set `RAIJUNA_BLOG_RELEASES` to the comma-separated SHA-256 digests of the exact manifests. It must check the sources and review, including the executable TSX, before upload. Run `npm run build -w @loop/web` with the production `SITE_URL` and `VERCEL_ENV=production`. The build checks the live feed before replacing the site. Stop if that check fails or an earlier packet is unavailable. Discard the checkout after the build. Self-hosted copies need no packets.

The Contact button and its panel appear only at the addresses `apps/web/app/site.ts` lists, and only with `SITE_CONTACT` set. The panel posts to raijuna.com's message route, which refuses every address not on its own list, so a preview says the message was not sent. A copy at another address shows its operator's email in the footer instead.

The footer and the structured data name Raijuna as the maker and publisher. If you publish a changed copy, set `maker` in `apps/web/app/site.ts` to yourself, profiles included.

### Optional team support rehearsal

All software stays free and open source. The optional €99 monthly subscription covers help setting up and troubleshooting one team’s self-hosted installation, not hosting or access to features. This test creates no service order and never calls the entitlement hook.

For local development set `SHIPGRO_SUPPORT_TEST_ORIGIN` to the exact loopback origin (for example `http://localhost:3000`) before starting the web app. On a private Vercel preview only the exact HTTPS deployment origin is accepted. Set the origin before building and at runtime. Leave it unset to hide the link under “Run it yourself” and disable `/support`. Vercel production always disables it.

Checkout also requires a server-only `SHIPGRO_STRIPE_TEST_KEY` with Checkout Session read and write access. Only Stripe test keys work. Use ordinary Stripe Checkout, not Managed Payments. Use test details only. Returning from checkout verifies the paid test session with Stripe; closing checkout does not cancel an existing subscription. Cancel the test subscription in the Stripe sandbox under Billing → Subscriptions (metadata `app=shipgro`, `service=team-support`).

## Error reporting

The web app, API, worker and runner can report errors to a Sentry project of your own. Nothing is sent unless `SENTRY_DSN` holds that project's client address and `SENTRY_ENVIRONMENT` is `production` or `preview` (on Vercel, `VERCEL_ENV` stands in); a local preview, a self-hosted copy without `SENTRY_DSN` or a test run sends nothing. Set both on each deployed service, and on the web app before `next build`, since the browser bundle reads them at build time. Each event carries the release from `SENTRY_RELEASE`, falling back to the commit when Git is available, and an `app` tag naming the service.

Only errors are sent: no performance tracing, session replay, user identity, IP address, cookies, headers, request bodies or query strings, and no console output. The API reports unexpected failures but not refusals or invalid input; the worker reports failed jobs and the runner failed control-plane polls. The browser sends through the web app's own route, so ad blockers do not drop reports.

Readable browser stack traces need `SENTRY_ORG` and `SENTRY_PROJECT`, your Sentry organization and project slugs, and `SENTRY_AUTH_TOKEN`, an organization token with the `org:ci` scope, in the web app's build environment; without them the build skips the source map upload. Never commit the token or print it in build logs.

## Backup and recovery

Use the same pinned Compose source on recovery. `001_core.sql` is applied to an **empty** PostgreSQL volume; startup is not an upgrade mechanism. Back up before changing versions. No in-place upgrade path is qualified. A database created before saved diffs got their own object key lacks `artifacts.object`: with services stopped and a backup taken, apply `ALTER TABLE artifacts ADD COLUMN object text;` once before starting this version.

1. Disconnect runners, stop provider ingress, and revoke external write credentials. Quiesce any other database/object-store writers. Set `umask 077`. Run `npm run --silent backup > /secure/path/preview.tgz` on the Compose host. This stops services and creates a cold archive of database, object and identity volumes; protect the archive like a credential. If the command fails, do not use the partial archive. Keep runner repos, private configuration and signing material separately.
2. Verify `gzip -t /secure/path/preview.tgz` and store a checksum independently. Restore only a trusted archive into a **new, unused** Compose project with the same image digests/platform: `COMPOSE_PROJECT_NAME=preview-recovery npm run --silent restore < /secure/path/preview.tgz`. Never overwrite a running installation. Keep the original stopped and its volumes intact.
3. Run `COMPOSE_PROJECT_NAME=preview-recovery npm run selfhost`. Check identity login, project membership, artifact retrieval and the last known event/receipt IDs. Resolve uncertain provider sends against provider receipts before reconnecting writers. Never replay a publish just because a worker stopped. Bring back only one writer deployment.

Artifact links expire after 30 days by default; expiry is not erasure. Cold archives contain every tenant and are **not** per-tenant exports. For access requests export only reviewed project-scoped reads using that project's identity. Set operator retention on encrypted backups and object versions. Revoke runner membership, tokens and provider grants before decommissioning. Selective tenant erasure across immutable timelines, objects and backups is not implemented; do not promise it or bypass integrity triggers.

## Hosted entitlement contract (private staging only)

Set `ENTITLEMENT_KEY` (32+ random bytes) only on the API and trusted entitlement adapter. Without it, `POST /hooks/entitlements` is disabled. Send UTF-8 JSON `{id,tenant,project,owner,version,plan}` with UUID identifiers, the owner's OIDC subject, a positive increasing integer version and plan `starter` or `team`. Supply `x-entitlement-signature` as the lowercase hex HMAC-SHA256 of the exact request bytes. A new tenant gets one project; an existing unmanaged tenant cannot be claimed. Repeat identical deliveries safely; conflicting event IDs and stale versions fail. Plans cap lifetime created changes at 100 or 10,000 respectively. No billing provider or charge API is called. A production identity realm, TLS, managed credentials, backup policy and separate owner authorization are required before considering a hosted launch.

Inspect usage and queue health locally: `docker compose exec worker node apps/worker/src/jobs.ts status TENANT_UUID PROJECT_UUID`. A null metric means unavailable, not zero. Command ID maps to timeline `causationId`; event ID is the job ID and receipt key. Use these IDs for investigations; do not collect raw headers, tokens, terminal streams or outbound payloads in logs.

## Distribution gates

The core is licensed under the GNU Affero General Public License, version 3 (`LICENSE`), and the receipt format under the MIT License (`packages/contracts/LICENSE-MIT`); `NOTICE` lists every part with its own licence, and ADR 0006 records the choice. Inventory dependencies from the lockfile and deployed images, review the sample film's provenance, keep the SIL Open Font License files in `apps/web/public/fonts` and `apps/mobile/assets/fonts` beside the fonts they cover, and retain every required license and notice before redistribution. Audit a source allowlist, unpacked package, generated bundles and all reachable Git refs separately; an ignored file is not proof that history is clean. `npm run scan:publish` checks the working copy for secrets, private host names, personal addresses, build tool names and files of unknown licence, and must pass before any export; it does not read Git history. Personal, account, host and tool names come from a private word list outside the tree, at `.git/info/publish-scan-words` or the file `PUBLISH_SCAN_WORDS` names, one word per line; without it the scan says those names were not checked. `CONTRIBUTING.md` gives the sign-off rule and where local tool folders belong. Ship source and its lockfile together; npm pack alone omits the lockfile. Build Next.js separately at each installation. The `.next/server` output contains real build-local preview signing and encryption keys and a Server Actions encryption key; never ship it as public source, a shared image or a downloadable bundle. Rebuild and invalidate the affected deployment if those files leave its trust boundary. Do not distribute local tools, internal prompts, transcripts, credentials, backups or rehearsal evidence. Live connector qualification needs authorized credentials; HEI needs an owner-identified implementation. Neither fixture receipts nor simulator screenshots qualify a live provider or a physical device. Public launch, app-store submission, live billing and publication require separate owner decisions.

`PREVIEW_DISPLAY_NAME` sets the name an installation shows on its website, in its project rooms and on its receipts. Without it they show a neutral label.

The label grants no rights to a public name. Keep domains, package scopes and store IDs separate from it. Do not publish a branded copy or reserve identifiers without owner approval and name clearance for the launch markets.
