# Shipgro product requirements

Status: current private-preview PRD.

## Scope and evidence

This PRD draws on the following sources. The first is Shipgro's founding session, opened 2026-12-01, in which the owner described the product. It is a private working record kept outside this repository. Its opening prompt from the owner defines the product. The second source is the current source tree, which shows how much of that intent the private preview implements. The third is the owner-approved growth plan of 2026-12-05, which compared Shipgro with larger products in each stage of its loop and chose public ship receipts as the first move; PR-9 records it. The founding product plan traces one change from the original work item to a proposal for the next one; PR-10 covers those handoffs in the room.

The session describes Shipgro as one product with three parts: Build (software factory), Ship and tend (deploy and maintenance) and Grow (growth and marketing). One project passes through all three in one place, and each part reads the others' records. PR-1 to PR-15 below record what the current tree implements. What the session asks beyond them is listed under Open requirements, citing the session, instead of being claimed as built. The session also calls Shipgro an open-source SaaS; this tree is still a private, unlicensed preview. ADR 0006 records the licence the owner chose for going public.

## Users and outcome

A builder prepares a change in a project-scoped workspace. A reviewer checks the exact release evidence. An owner or operator approves a release or publication step. The team then reads the resulting feedback and decides what to build next.

## Requirements

### PR-1. Keep changes inside a tenant and project

The API MUST authenticate the actor, require project membership, and scope changes, events, jobs, receipts, rooms and artifacts by tenant and project. A member of another project MUST receive no record from this project.

Implemented by the composite project keys, membership checks and project-scoped queries in the API and database migration. The end-to-end contract covers cross-tenant reads and commands.

### PR-2. Record an immutable, replay-safe change event

The API MUST accept a valid change command only from an owner or operator. Repeating the same actor and command ID with the same body MUST return the original event. Reusing the ID with a different body MUST be rejected. Timeline records MUST remain append-only, and each event MUST create one worker job.

Implemented by the command ID uniqueness constraint, append-only timeline trigger, event parser, job row and receipt table. Worker delivery MUST record a receipt before completion, and an expired lease MUST be recoverable without a second receipt.

### PR-3. Give the project a constrained work room

A project room MUST expose the ordered stages brief, implement, check and review. A paired runner MAY host a stage in a disposable terminal. Writes MUST require an owner or operator plus a short-lived lease. A viewer MAY attach but MUST NOT write.

The runner MUST use a local immutable image, no network other than the model-host proxy of PR-11, a read-only source mount, a writable temporary work area, dropped capabilities, no-new-privileges, bounded memory, CPU, processes and file descriptors. A configured CLI becomes supported only after the sandbox probe succeeds.

### PR-4. Approve an exact release

The release service MUST track source changes and gates, compute a digest for the selected preview template, and require a current owner or operator approval before execution. A preview execution MUST probe the exact digest on the local preview, keep the observed status, and mark an incident when the observation is not healthy. A live promotion is observed by commit instead, as PR-12 requires. A stale approval MUST fail.

A release source, its check result and its observed digest are evidence. A fixture observation is not proof of a live provider or production deployment.

### PR-5. Prepare feedback without automatic publication

A healthy release MAY produce a one-page audit and an editable campaign draft. A draft MUST retain its release key and source evidence. A different reviewer MUST approve a future schedule. Publication MUST verify the private destination, approved media metadata and draft version.

A successful publication MUST keep its receipt. A timeout or ambiguous provider response MUST remain in reconciliation. The worker MUST NOT retry it automatically.

### PR-6. Minimize error data

Services MAY report unexpected failures only in production or preview environments. Error events MUST omit identity, cookies, headers, request bodies, URL query strings, console breadcrumbs and user data categories. Local previews and tests MUST send nothing.

### PR-7. Keep the preview honest

The README, UI and planning documents MUST call the walkthrough private and synthetic. Fixture receipts, screenshots and capability reports MUST NOT be presented as live authorization, live customer activity or a qualified vendor connection.

### PR-8. Show the three parts side by side

The website and the project room MUST show Build, Tend and Grow as three side-by-side worlds, each with its own colors and type, divided by two lines at one third and two thirds of the width. A visitor MUST be able to move each line by pointer or keyboard; a line MUST stay at least 12% from its neighbor and the edge, and a reset MUST return both lines to one third and two thirds. Below 768 pixels the worlds MUST become three lanes with one open at a time. On request, the website MUST play the sample change through the three worlds in ten seconds, as one walkthrough that can be paused, resumed, replayed and moved forward or back to the same frames, and return the lines to where the visitor left them. Nothing MUST play on its own, in a hidden tab or out of view. A sample response with a different commit MUST stop the walkthrough at Tend and leave the original sample results as they are. With reduced motion, or the visitor’s own Still frames choice, nothing MUST animate, and playing MUST step through one finished frame per chapter. Without scripts, every section MUST show its finished content. The project room MUST keep every form, field and action of PR-3 to PR-5. Fonts MUST be served from the web app itself under their open font licenses. The phone app MUST show the same worlds as three lanes, one open at a time and the others as strips at the screen edge, with each item in the world that owns it: runs in Build, releases in Tend and posts in Grow. It MUST bundle the same fonts under the same licenses and keep every action of the phone companion. Opening a lane from its strip, choosing an item, reading a terminal tail and drafting a decision MUST each play one short motion with the website's motion values; a lane that opens by itself, and evidence the app reads again by itself or keeps after losing its connection, MUST NOT move. The chosen item's buttons MUST keep their place while anything moves and when Draft becomes Confirm. With the system's reduced motion, the shared still-frames value, the app out of the foreground, or another screen over the inbox, each change MUST show its finished state at once.

Acceptance: in a browser at 1440, 1024, 768 and 390 pixels, the website and a seeded project room show the three worlds without horizontal scrolling; dragging and the arrow keys move the lines within the limits above; Play reaches the finished frame and restores the lines; each position of the walkthrough looks the same reached forward or back; reduced motion runs no animation and steps through finished frames; and each role's room forms match those before the split. On an Android build, each phone lane opens from its strip and shows its own items in its world's colors and type. At 320, 360 and 411 dp wide and at 200% text, Confirm stands where Draft stood and a draft sends nothing. With Android's Remove animations on, every change is complete in its first frame.

### PR-9. Publish an opt-in ship receipt

Source: the owner-approved growth plan, move A (ship receipts). An owner or operator MAY publish a public receipt for one campaign whose post is published and whose release Tend observed as healthy for the exact change, commit and digest. The receipt MUST be built from existing Tend and Grow records with no new data store. Its link MUST be unguessable and carry no tenant or project identifiers. A signed-out visitor MUST see the change title, commit, check results, release digest, release health, post link, consented visits within seven days (or not measured) and the next task, and a share picture with the same values. The page and picture MUST NOT show actor identities, terminal text, query strings or another project's records. Each publish and revoke MUST be logged with its actor and time. Revoking MUST make the page and picture return not found; publishing again MUST create a new link. A receipt MUST be labeled sample until Tend observes a live deployment, and MUST NOT say open source until the repository is public (ADR 0006). The boundary is ADR 0005.

Acceptance: an owner publishes the receipt of a healthy release with a published post. A signed-out visitor then sees commit, check, release digest, health, post link, 7-day visits and next task, and the share picture. A reviewer, a member of another project, or a campaign without a published post is refused. Revoking makes the page and picture return not found. The end-to-end contract covers each step.

### PR-10. Carry one change through the project room

Source: the founding product plan’s trace from work item to change, release, campaign, observation and proposed work item. Owners and operators can create a change with a title of 1–200 characters in Build. Repeating the same submission does not create another change. Members see their project’s changes newest first. Tend lists delivered changes for linking to a promotion and names the linked change on the active release. In Grow, owners and operators can edit the proposal’s suggested title and start one next change. The new change links back to the proposal, which retains the publication, release and original change evidence. Reviewers and viewers can read but cannot create or start changes. The boundary is ADR 0003.

Acceptance: at browser widths of 1440 and 390 pixels, an owner creates Faster signup, links it to a healthy preview promoted from signed test pull-request and check deliveries, and creates a campaign brief and draft. An independent reviewer schedules the draft. Local publication and three consented visits produce a proposal. Starting it adds a single new change to Build even if submitted twice; following its origin reaches the proposal, publication receipt, release and Faster signup. The reviewer sees neither create nor start controls, and a member of another project gets not found for the proposal and both changes.

### PR-11. Let a room agent reach its model and keep its diff

Source: OR-1 and the founding product plan's room step, which asks for an egress allowlist and a terminal diff that becomes a release. A runner session MUST reach the network only through a runner-owned proxy that admits its supported adapter's model host on port 443 and nothing else; for Codex that host is `api.openai.com`. Any other host, port or address, the runner's own host included, MUST fail to connect. The model credential MUST come from a file the runner operator configures, mounted read-only into the session. It MUST NOT come from the host's home folder or an environment variable visible to container inspection, and its content MUST NOT appear in a terminal tail, a saved diff, a log or an error report. An owner or operator MAY bind the run to one of the project's changes in the brief stage. Save work, by an owner or operator, and finishing the implement stage while its session runs MUST diff the session's work area against the commit it started from. A diff of at most 1 MiB MUST be stored as an artifact of the bound change, with the usual 30-day expiry, and a review-thread message MUST carry it so the review stage shows it. A larger diff MUST be refused with a message and store nothing; saving without a bound change MUST be refused, and so MUST saving on a runner host whose swap is neither memory-backed nor encrypted. A save MUST answer within a bounded time, and one whose storage outcome is unknown MUST say so rather than report it stored or failed, and a retry MUST settle that save first, answering with it when it was stored, rather than store the work twice. Artifact reads stay project-scoped. The boundary is ADR 0001.

Acceptance: with a stand-in CLI that edits a file and prints the credential, an owner binds the run to a change and saves work. The artifact belongs to the bound change, the review stage shows the diff, a viewer can read it and a member of another project gets not found. Finishing the implement stage stores another diff. A diff over 1 MiB is refused with a message. Inside the session, every host but the model host fails to connect, a service on the runner's host included, and the model host completes a TLS handshake through the proxy. The credential's content appears in no terminal tail, agent reply, diff or log, also when it is split by a terminal escape, written in JSON escapes, placed in a binary file or rotated while another stage runs. A run's saves stay with the change selected when it started, or at its first save if none was, also when the runner lost that save's answer and it was stored, and only a diff of the room's current change satisfies review, wherever it is attached. A refused finish of the implement stage keeps no diff. A save or finish that outlasts its bound answers that its outcome is unknown; a retry while it is still stored is refused, after it failed stores once, and after it landed answers with it. A save on a host with plain swap, including zram writing back to a plain disk, is refused and stores nothing. A retry of a finish that needed no diff does not finish again. The end-to-end contract covers each step. Live, with the owner's consent and a model credential, real Codex edits one file in a sample repository and its diff appears in review.

### PR-12. Observe a live release by its commit

Source: the founding session's Gate C, which asks for a real release health check, and OR-2. An owner MAY set one HTTPS release URL per project. Its domain MUST carry the `_shipgro` TXT record `project=<tenant>/<project>` that Grow's live audit already checks, and every IPv4 and IPv6 address it resolves to MUST be public; a literal IP, a port, credentials, a domain without the record or one resolving to a private address MUST be refused when the URL is set. An owner or operator MAY then approve a promotion in live mode. Executing it MUST NOT probe within the request: it MUST mark the release as under observation, and the worker MUST probe the URL until it answers HTTP 200 with an `X-Release-Sha` header equal to the approved commit, or a bounded window ends; an answer after the window MUST NOT count. A match MUST record the status, the observed commit, the time and the environment live. A mismatch, a failed answer or an expired window MUST open an incident that records what was last observed. Retry and rollback MUST stay preview-only, and a release observed only live MUST NOT become a rollback target. Tend MUST NOT deploy anything; the owner deploys by other means. A ship receipt MUST say live only when its release was observed live, and sample otherwise. The Shipgro web app MUST send `X-Release-Sha` from its build commit. The boundary is ADR 0003 and ADR 0005.

Acceptance: with a loopback stand-in site and a stand-in DNS resolver, an owner sets the release URL and promotes in live mode. When the site answers with the approved commit, Tend shows healthy and live, and the published receipt says Live. When it answers with another commit, Tend opens an incident and publishing the receipt is refused. A domain without the TXT record, one resolving to a private address and a literal IP are refused when set; a reviewer and a member of another project are refused. The end-to-end contract covers each step.

#### Web acceptance example (PR-4, PR-5, PR-7, PR-8 and PR-12; ADR 0003)

In the private, synthetic, read-only walkthrough, follow Release 014 to Tend. Start with Match, then choose Mismatch by keyboard. Keep three passing sample checks and HTTP 200 in both cases. Changing only the returned commit explains why to hold the launch brief. No project read or action occurs. The original film, 42 completions and 18 stops out of 60, and proposed task 015 stay separate from the hypothetical response. Each open lane identifies the sample.

In a signed-in room, compare the active release's full approved commit with the last observed header above the existing forms. Show only checks for that commit in the comparison. Distinguish setup, unavailable evidence, no active release and local preview from live observation. Show the recorded URL, response, time, deadline while waiting, full identifiers, template digest and timeline. A missing or wrong header waits until expiry; an incident retains the last in-window evidence, even after acknowledgment or a late match. Refresh manually. A confirmed match offers Review in Grow, which only navigates. Explain known blocks beside the brief action without changing preview recovery, permissions, server checks or human approvals.

### PR-13. Let a private installation answer three public paths

Source: the founding session's Gate C, whose growth step asks to ingest a real test visit, and PR-5 and PR-12. An owner MAY set `PUBLIC_LINK_ORIGIN`, an HTTPS domain without a port, path or credentials. When it is set, campaign visit links, the visit form's Origin check and receipt URLs MUST use it; sign-in, its redirect URI, session cookies and the project room's Origin check MUST keep `PUBLIC_ORIGIN`. Unset, links fall back to `PUBLIC_ORIGIN`. An owner MAY set `PUBLIC_LISTEN_PORT` to open a second listener in the API process. It MUST answer only `POST /hooks/github`, `GET` and `POST /visit/<id>`, and `GET /r/<token>` with its picture, and MUST answer 404 to every other method and path, signed-in or not. The API MUST refuse to start when either setting is malformed. The self-host Compose file MAY bind that listener to loopback and MUST start a Grow publisher only in its `live` profile; without the new settings and the profile, the installation MUST behave as before. The boundary is ADR 0005.

Acceptance: with a separate link origin set, the campaign link and the receipt URL use it. A consent POST from the link origin counts; one from the sign-in origin is refused. The public listener serves the three paths and gives 404 for `/login`, `/callback`, `/readyz`, `/projects/…` and `/hooks/entitlements`. Sign-in at `PUBLIC_ORIGIN` still works with the link origin set. Without the new settings, the existing end-to-end tests pass unchanged. The end-to-end contract covers each step.

### PR-14. Open a draft pull request from an approved diff

Source: the website's Build claim that Ship it opens a pull request, and OR-2's fixes proposed as pull requests. An owner or operator MAY press Ship it on a saved diff in the project room. The API MUST then use the project's GitHub App, through an installation token limited to contents and pull requests write on the one repository Tend is configured for, to push one commit, the diff applied on the commit its run started from, to the branch `shipgro/<change>`, and open a draft pull request from it against the repository's default branch. The first Ship it of a change binds the diff's SHA-256; any later one for that change MUST name the same hash and MUST answer with the same pull request without a second push or pull request. A hash that differs from the approved one, or stored bytes that differ from it, MUST be refused before any request reaches GitHub. ShipGro MUST NOT merge, force-push or write to the default branch. Tend MUST read the pull request at the pushed head, and webhook deliveries MUST move its recorded state and head. The project room and the phone companion MUST show the pull request's number, state, head and Tend's check hold. The boundary is ADR 0007.

Acceptance: a reviewer's Ship it is refused, and so is an owner's with a hash other than the saved diff's, with no request to GitHub. An operator's Ship it pushes the branch with the expected commit and opens one draft pull request through a token that asked only contents and pull requests write for one repository. A retry answers with the same pull request and writes nothing; a different hash for the same change and a stored diff whose bytes differ are refused. The default branch is unchanged and no merge is requested. A passing check run on the head allows promotion; a new head holds it again. The phone lists the pull request with no action. The end-to-end contract covers each step against a local Git server and a recorded GitHub exchange.

### PR-15. Run a change through four agent roles

Source: OR-1 and the website's Build claim of a planner, builder, reviewer and tester. An owner or operator MAY start an engine run on one of the project's changes, choosing for each of the four roles an agent the paired runner reports as supported, Codex or Claude Code. A change MUST have at most one unfinished run. The planner's reply MUST reach the builder, and the builder's diff and reply MUST reach the reviewer and the tester, who MUST run side by side; each hop MUST travel the project room's message relay under its budget and depth limit, and a hop the relay refuses MUST fail the run. Runs of different changes MUST run at once up to the runner's slots, and no more. Every step MUST run in its own sandbox under ADR 0001, reaching only its agent's model host, and MUST end with a containment receipt naming the allowed host, each refused connection, each work-area file whose credential values were removed and the hash of the diff it saved. A builder's diff MUST be stored as an artifact of the change and posted to the review thread. A run MUST wait for an owner or operator's approval at its end. Its cursor and append-only timeline MUST live in Postgres. The boundary is ADR 0008.

## Non-functional requirements

- Local preview setup uses pinned Compose images and locked dependencies.
- External destinations, including Tend's live release URL, use HTTPS and reject private or literal-IP targets.
- Artifact reads are project-scoped and expire by default after 30 days.
- Recovery uses a new empty volume and a verified cold archive; startup does not upgrade an existing database.
- The current tree remains suitable for local typecheck and end-to-end verification without CI.

## Explicit boundaries

The current preview does not implement selective tenant erasure across immutable timelines, objects and backups. It does not qualify live connectors, production identity, public TLS, managed production credentials, billing, app-store distribution or public launch. Ship receipts, visit links and GitHub deliveries reach the internet only through the three-path listener of PR-13, when an owner opens it; hosting the whole installation for the internet is launch work. These are launch work items only when a future requirement defines them.

## Open requirements

Each entry below comes from the founding session's opening prompt. Only the parts each entry says a PR requirement covers have an acceptance example. A builder adds one before changing runtime behavior, as the checkpoint backlog requires. Further sources, such as later plans and drafts from the same private record, are tracked in the checkpoint.

### OR-1. Build: a shared room for several coding agents

The session asks for a chat-style project room in which several different coding agents run in visible terminals, follow predefined workflows, and coordinate with each other and with a human. PR-3 implements the room, its ordered stages and its sandboxed terminals. PR-11 lets the Codex adapter reach its model host and keeps a run's work as a diff on the change it is bound to. PR-15 adds Claude Code, runs a predefined four-role workflow with a different agent per role, and passes handoffs between agents through the room's relay. Adapters for further agents, workflows other than the four roles and repair loops are open.

### OR-2. Ship and tend: automated maintenance with an advisor

The session asks for scheduled automation, GitHub issue and pull-request observation, fixes proposed as pull requests, observability, and an advisor that recommends what to do and what to merge. PR-4 implements release approval and observation: Tend reads GitHub issue, pull-request and check-run events and recommends a promote, retry or rollback for approval. PR-14 turns an approved room diff into a draft pull request. An owner or operator MAY press Propose a fix on an open incident in the room's Tend lane. It MUST create one Build change through the change command, with `origin: { incident, digest, sha }` naming the incident and its release's digest and commit, and the command ID MUST be the incident's ID, so a second press by anyone MUST answer with the same change. The API MUST refuse an incident that is not the open one or a release other than the active one, and MUST write the change's brief itself from Tend's record: the last observation with its status and `X-Release-Sha`, the approved commit, the failing check runs on that commit and the probe text that opened the incident. The brief MUST reach the engine's planner beside the change title. The change MUST link back to its incident, and the incident timeline MUST record the proposal without changing the release decision. Proposing MUST NOT start an engine run, push, open a pull request or deploy: a person still starts the run and presses Ship it. The boundary is ADR 0003. Fix pull requests that Tend starts without a person, scheduled automation and a wider advisor are open.

Acceptance: with a loopback stand-in site and a stand-in DNS resolver, an owner promotes in live mode while the site answers HTTP 200 with another commit, and Tend opens an incident. A viewer's and a reviewer's Propose a fix are refused with 403, and one naming another commit or another incident is refused with 409. The owner's proposal creates one change whose brief names the incident, the live URL, HTTP 200, the observed and the approved commits, no failing check run and the probe text; pressing it again, or an operator pressing it, answers with the same change. The incident timeline's last entry names the change, the Tend version and active release are unchanged, and no pull request exists for the change. The end-to-end contract covers each step.

### OR-3. Grow: SEO, publishing and marketing insight

The session asks for SEO audits combined with scheduled posting and social-account management, methods for producing marketing material and video, and the resulting telemetry and insight in one place. Results feed the next build decision. PR-5 implements a one-page audit, a reviewed campaign draft and publication to one private destination. The wider set is open.

### OR-4. A website split into three parts

The session asks for a website split into three parts by a line from top to bottom, one color per part, with high-impact animation that shows the concept to investors quickly. PR-8 covers the split website, the project room and the phone app's three lanes with its acceptance example. Whether the animation is enough for investors has not been judged.

### OR-5. A phone app

The session asks for a mobile application alongside the website. The private phone companion in `apps/mobile` opens a project alert, shows its evidence and records a release decision on the shared timeline. Delivery to physical devices and the full cross-device flow need a configured private environment to verify.

### OR-6. A clean, tool-neutral history

The session requires that the repository hold only application code and data. It must not reveal which coding tools or agents built it, internal methods or workflows, or sensitive information, and every commit is the owner's. The ignore rules exclude private folders, contributors keep their own tool folders out through a local Git exclude file, and `npm run scan:publish` checks the tree; the README's distribution gates require auditing every reachable Git ref before release.

### OR-7. Name clearance

The session treats Shipgro as a working name and asks to check the domain, trademark, GitHub organization and npm package first. Until the owner approves a public name, previews use a neutral display name, as the README's distribution gates describe.
