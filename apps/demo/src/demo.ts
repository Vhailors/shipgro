// `npm run demo`: from a clean clone to a first agent run with one command. It seeds a demo site's repository on a
// local Git server, starts the stack with a paired runner (compose.yaml and compose.demo.yaml), then drives one change
// through Build (a scripted agent as planner, builder, reviewer, tester and writer of the failure report), Ship it (a
// draft pull request on the local Git server), Tend (the pull request's commit check, then a promotion to the local
// preview) and Grow (the released page's audit and a campaign draft). That change goes out on loan, so the demo then
// merges it and three more and shows the engine keeping its removal working. A visitor whom the site's own fault stopped
// holds their place there, and their private link opens the step again once Tend sees the fix live. What the fix's failure
// report could not test then becomes a scheduled check with its stop signal. Last, the faulty commit is recalled from the
// installed copies that run it. It prints the project room's link. It imports only Node and
// the installed copy's own receipt keeper, which does the same, so the host needs no installed packages: Docker, Git and
// Node run it.
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { checkIn, keepReceipt, readNotice } from "../../../packages/tend/src/installation.ts";

const started = Date.now();
const source = resolve(import.meta.dirname, "../../.."),
  home = resolve(process.env.DEMO_HOME ?? join(source, ".runtime/demo")),
  settingsFile = join(home, "demo.json"),
  // Pull numbers restart at 1 in a new Git server. Keep its database with that server, not with the checkout name.
  priorSettings = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, "utf8")) as { pair: string; hook: string; stack?: string } : undefined,
  stack = priorSettings ? priorSettings.stack ?? "loop-demo" : `loop-demo-${randomUUID()}`,
  tenant = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
  project = "dddddddd-dddd-4ddd-addd-dddddddddddd",
  api = "http://localhost:18080",
  room = `http://localhost:18081/projects/${project}?tenant=${tenant}`,
  forgePages = "http://localhost:18083",
  // The same server by address: held places accept only a loopback address in place of a public site.
  site = "http://127.0.0.1:18083/site",
  composeArgs = ["compose", "-p", stack, "-f", join(source, "compose.yaml"), "-f", join(source, "compose.demo.yaml"), "--profile", "runner"];

const elapsed = () => `${Math.round((Date.now() - started) / 1000)}s`;
const say = (line: string) => console.log(`[demo ${elapsed().padStart(4)}] ${line}`);
function fail(message: string): never {
  console.error(`\nThe demo stopped: ${message}`);
  console.error(`Its services keep running for a look: docker compose -p ${stack} logs. Stop them with npm run demo -- stop.`);
  process.exit(1);
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: home,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "ShipGro demo",
      GIT_AUTHOR_EMAIL: "demo@shipgro.invalid",
      GIT_COMMITTER_NAME: "ShipGro demo",
      GIT_COMMITTER_EMAIL: "demo@shipgro.invalid",
    },
  }).trim();
const compose = (args: string[], env: NodeJS.ProcessEnv) => spawnSync("docker", [...composeArgs, ...args], { stdio: "inherit", env: { ...process.env, ...env } }).status;

if (stack !== "loop-demo" && !/^loop-demo-[0-9a-f-]{36}$/.test(stack)) fail("invalid demo project name in demo.json.");

if (process.argv[2] === "stop") {
  if (!priorSettings) process.exit(0);
  process.exit(compose(["down", "--remove-orphans"], { DEMO_HOME: home }) ?? 1);
}

// 1. What the host needs: Docker with Compose, Git, and the five local ports free.
for (const [tool, args] of [["docker", ["compose", "version", "--short"]], ["git", ["--version"]]] as const)
  if (spawnSync(tool, args, { stdio: "ignore" }).status !== 0) fail(`${tool} ${args[0]} did not answer; install it and run npm run demo again.`);
const busy = async (port: number) =>
  new Promise<boolean>((ok) => {
    const s = createConnection({ port, host: "127.0.0.1" }, () => (s.destroy(), ok(true)));
    s.on("error", () => ok(false));
  });
const running = spawnSync("docker", [...composeArgs, "ps", "-q", "api"], { encoding: "utf8", env: { ...process.env, DEMO_HOME: home } }).stdout?.trim();
if (!running)
  for (const port of [18080, 18081, 18082, 18083, 18181])
    if (await busy(port)) fail(`port ${port} is in use. Stop what uses it (npm run selfhost uses the same ports: docker compose down) and run npm run demo again.`);

// 2. The demo's own files, made once under .runtime/demo: settings, the App key, the Git server's repository, the
// runner's clone of it, the runner's state and the scripted agent.
mkdirSync(home, { recursive: true, mode: 0o700 });
const settings = priorSettings ?? { stack, pair: randomBytes(32).toString("hex"), hook: randomBytes(32).toString("hex") };
if (!priorSettings) writeFileSync(settingsFile, JSON.stringify(settings), { mode: 0o600, flag: "wx" });
if (!existsSync(join(home, "app.pem"))) {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  writeFileSync(join(home, "app.pem"), pair.privateKey.export({ type: "pkcs1", format: "pem" }), { mode: 0o600 });
  mkdirSync(join(home, "forge"), { recursive: true });
  writeFileSync(join(home, "forge", "app.pub"), pair.publicKey.export({ type: "spki", format: "pem" }));
}
const bare = join(home, "forge", "acme", "demo-site.git"),
  clone = join(home, "project");
if (!existsSync(bare)) {
  mkdirSync(bare, { recursive: true });
  git(bare, "init", "-q", "--bare", "-b", "master");
  // Ship it fetches its run's starting commit by id, as GitHub serves it, and pushes the change's branch.
  git(bare, "config", "uploadpack.allowAnySHA1InWant", "true");
  git(bare, "config", "http.receivepack", "true");
}
if (!existsSync(clone)) {
  git(home, "clone", "-q", bare, clone);
  for (const file of ["index.html", "check.sh"]) copyFileSync(join(source, "apps/demo/site", file), join(clone, file));
  chmodSync(join(clone, "check.sh"), 0o755);
  git(clone, "add", "index.html", "check.sh");
  git(clone, "commit", "-q", "-m", "Acme signup page");
  git(clone, "push", "-q", "origin", "HEAD:master");
}
// An earlier run merged and deployed its changes, so the site goes back to its first page. The engine then finds nothing
// left of the earlier loan and stops testing its removal.
git(clone, "pull", "-q", "--ff-only", "origin", "master");
for (const file of ["index.html", "check.sh"]) copyFileSync(join(source, "apps/demo/site", file), join(clone, file));
if (git(clone, "status", "--porcelain")) {
  git(clone, "commit", "-q", "-a", "-m", "Start the demo site over");
  git(clone, "push", "-q", "origin", "HEAD:master");
}
git(bare, "update-ref", "-d", "refs/site/deployed");
mkdirSync(join(home, "state"), { recursive: true, mode: 0o700 });
copyFileSync(join(source, "apps/demo/agent.sh"), join(home, "agent"));
chmodSync(join(home, "agent"), 0o755);

const uid = process.getuid?.() ?? 1000;
const env: NodeJS.ProcessEnv = {
  DEMO_HOME: home,
  DEMO_APP_ID: "1",
  RUNNER_HOME: home,
  RUNNER_UID: String(uid),
  DOCKER_GID: String(existsSync("/var/run/docker.sock") ? statSync("/var/run/docker.sock").gid : fail("the runner needs Docker's socket at /var/run/docker.sock, as on a standard Linux install.")),
  RUNNER_PAIR_KEY: settings.pair,
  RUNNER_TENANT: tenant,
  RUNNER_PROJECT: project,
  RUNNER_REPO: clone,
  RUNNER_STATE: join(home, "state"),
  RUNNER_SCRIPTED_AGENT: join(home, "agent"),
  RUNNER_MAX_SESSIONS: "2",
  TEND_TENANT: tenant,
  TEND_PROJECT: project,
  TEND_INSTALLATION_ID: "1",
  TEND_REPOSITORY_ID: "1",
  TEND_CHECK_APP: "1",
  TEND_CHECK_NAME: "page-meta",
  TEND_WEBHOOK_SECRET: settings.hook,
  GROW_TENANT: tenant,
  GROW_PROJECT: project,
  GROW_TEST_ACCOUNT: "demo",
  // Campaign visit links point at the API's public listener, on this machine only.
  PUBLIC_LINK_ORIGIN: "http://127.0.0.1:18082",
};

// 3. The stack: database, object store, identity, API, worker, web app, runner and the local Git server.
say(`Starting Docker Compose project ${stack}. A first start pulls images, installs packages and builds the web app.`);
if (compose(["up", "-d", "--build", "--wait", "--wait-timeout", "900"], env) !== 0) fail("Docker Compose could not start the stack.");
say("The stack is up.");

// 4. Sign in as the sample owner, through the local identity realm's demo client.
const grant = await fetch("http://localhost:18181/realms/loop/protocol/openid-connect/token", {
  method: "POST",
  body: new URLSearchParams({ grant_type: "password", client_id: "loop-demo", username: "preview", password: "local-preview-only" }),
}).catch(() => undefined);
const token = grant?.ok ? ((await grant.json()) as { access_token: string }).access_token : fail("the identity service gave no token for the sample owner.");
async function call<T>(route: string, data?: unknown): Promise<T> {
  const r = await fetch(`${api}/projects/${tenant}/${project}/${route}`, {
    method: data === undefined ? "GET" : "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!r.ok) fail(`${data === undefined ? "GET" : "POST"} ${route} answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return (await r.json()) as T;
}
async function until<T>(what: string, seconds: number, read: () => Promise<T | undefined>): Promise<T> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) {
    const value = await read();
    if (value !== undefined) return value;
  }
  fail(`${what} did not happen within ${seconds} seconds.`);
}

// 5. Build: one change through the engine's roles, each played by the scripted agent in its own sandbox, and then its removal.
const runner = await until("The runner pairing", 120, async () => {
  const r = await call<{ online: boolean; roster: Record<string, string> | null }>("room");
  return r.online && r.roster?.Scripted === "supported" ? r : undefined;
});
say(`The runner is paired and qualified the scripted agent in its sandbox (Codex: ${runner.roster!.Codex}, Claude Code: ${runner.roster!["Claude Code"]}).`);
await call("tend", { op: "connect", installation: 1, repository: 1 });
// The site's own Hold my place button, as its owner would add it: Tend learns the live address, the step gets a hold
// address, and that address goes into the page.
await call("tend", { op: "target", url: "https://demo-site.test/site" });
type Step = { key: string; hold: string; fix: string | null };
const step = await call<Step>("places", { op: "step", title: "Confirm your email", url: site });
writeFileSync(join(clone, "index.html"), readFileSync(join(clone, "index.html"), "utf8").replace("HOLD_ADDRESS", step.hold));
git(clone, "commit", "-q", "-a", "-m", "Let a stopped visitor hold their place");
git(clone, "push", "-q", "origin", "HEAD:master");
const agents = { planner: "scripted", builder: "scripted", reviewer: "scripted", tester: "scripted" };
type RunEvent = { sequence: number; type: string; data: Record<string, any> };
type RunState = { cursor: { status: string }; events: RunEvent[] };
type Saved = { artifact: string; sha256: string; bytes: number };
/** Creates a change, runs it through the engine and approves it at its gate; loud prints each step. */
async function build(title: string, loan: Record<string, unknown> | undefined, loud: boolean) {
  const change = (await call<{ subjectId: string }>("commands", { id: randomUUID(), type: "change.create", title, loan })).subjectId;
  say(`Created the change "${title}".`);
  const { id: run } = await call<{ id: string }>("engine", { change, agents });
  if (loud) say("Build: started the engine run: planner, then builder, then reviewer and tester side by side, then its failure report.");
  let shown = 0;
  const state = await until("The engine run reaching its approval gate", 300, async () => {
    const s = await call<RunState>("engine/" + run);
    for (const e of loud ? s.events.slice(shown) : []) {
      if (e.type === "attempt.started") say(`  ${e.data.node === "removal" ? "tester, on the page with the change taken out again," : e.data.role} started in its own sandbox`);
      if (e.type === "handoff.sent") say(`  ${e.data.from} handed to ${e.data.to}: ${String(e.data.text).split("\n")[0]}`);
      if (e.type === "repair.started") say(`  ${e.data.label}: ${e.data.verdicts[0].node === "forecaster" ? "a predicted failure came true" : e.data.verdicts.map((v: { node: string }) => v.node).join(" and ") + " failed"}, so the work went back to the builder`);
      if (e.type === "report.written") say(`  Incident report, dated ${e.data.date}: ${e.data.scenarios.length} predicted failures; their scripts now run in a sandbox without an agent`);
      if (e.type === "report.missing") fail(`the failure report was not written: ${e.data.reason}`);
      if (e.type === "report.run") {
        const { scenarios } = s.events.find((w) => w.type === "report.written")!.data;
        for (const [i, r] of e.data.results.entries()) say(`    ${({ happened: "Came true", held: "Did not come true", untested: "Could not be tested" } as Record<string, string>)[r.state]}: ${scenarios[i].failure}${r.state === "untested" ? ` Stop signal: ${scenarios[i].signal}` : ""}`);
      }
      if (e.type === "step.receipt") say(`  ${e.data.node} receipt: allowed hosts ${JSON.stringify(e.data.receipt.allowedHosts)}, refused ${e.data.receipt.refused.length}, diff ${e.data.receipt.diff ? e.data.receipt.diff.bytes + " bytes" : "none"}`);
    }
    shown = s.events.length;
    if (["failed", "interrupted", "succeeded"].includes(s.cursor.status)) fail(`the engine run ended ${s.cursor.status}: ${JSON.stringify(s.events.at(-1)?.data)}`);
    return s.cursor.status === "waiting" ? s : undefined;
  });
  // A repaired diff is the one that passed the checks and the report's scripts, so the newest is the one Ship it takes.
  const saved = state.events.findLast((e) => e.type === "diff.saved")!.data as Saved;
  const repairs = state.events.filter((e) => e.type === "repair.started").length;
  await call("engine/" + run, { decision: "approve" });
  say(`Build: the reviewer, the tester and the failure report's scripts passed after ${repairs} repair${repairs === 1 ? "" : "s"}; approved the run at its gate. The builder's diff is ${saved.bytes} bytes, sha256 ${saved.sha256.slice(0, 12)}.`);
  return { change, title, saved };
}
type Ship = { change: string; number: number | null; url: string | null; state: string | null; head: string | null; checks: string | null };
/** Ships an approved diff as a draft pull request and waits for its commit check. */
async function ship({ change, saved }: { change: string; saved: Saved }) {
  const pull = await call<Ship>("ship", { change, artifact: saved.artifact, sha256: saved.sha256 });
  say(`Ship it: opened draft pull request #${pull.number} at ${pull.head?.slice(0, 7)}: ${pull.url}`);
  const checked = await until("Tend observing the pull request's commit check", 90, async () => {
    const p = (await call<Ship[]>("ship")).find((x) => x.change === change);
    return p?.checks?.startsWith("Observed checks passed") ? p : undefined;
  });
  say(`Tend: the commit check page-meta passed on ${checked.head?.slice(0, 7)}. ${checked.checks}`);
  return pull;
}
type Check = { head: string | null; state: "passed" | "failed" | "gone"; artifact: string | null; sha256: string | null; added: number; removed: number; repairs: number; reason: string | null };
const checksOf = async (change: string) => (await call<{ change: string; checks: Check[] }[]>("loans")).find((l) => l.change === change)!.checks;
/** Presses a button of a pull request's page, as a person would. */
async function press(number: number | null, button: "merge" | "deploy") {
  const r = await fetch(`${forgePages}/acme/demo-site/pull/${number}/${button}`, { method: "POST", redirect: "manual" });
  if (r.status !== 303) fail(`the ${button} of pull request #${number} answered ${r.status}.`);
}
/** Merges a pull request, then brings the runner's clone up to date as its operator would. */
async function merge(number: number | null) {
  await press(number, "merge");
  git(clone, "pull", "-q", "--ff-only", "origin", "master");
  const head = git(clone, "rev-parse", "HEAD");
  say(`Merged pull request #${number}; the site is now at ${head.slice(0, 7)}.`);
  return head;
}
/** Waits for the engine's own test of the loaned change's removal at a commit; nothing here asks for it. */
async function removalAt(change: string, head: string, about: string) {
  const check = await until(`The removal's test at ${head.slice(0, 7)}`, 300, async () => (await checksOf(change)).find((c) => c.head === head));
  if (check.state !== "passed") fail(`the removal ended ${check.state} at ${head.slice(0, 7)}: ${check.reason}`);
  say(`Return date: ${about}, the removal ${check.repairs ? `no longer fitted, so the builder reworked it ${check.repairs === 1 ? "once" : check.repairs + " times"}; it now applies` : "still applies"} at ${head.slice(0, 7)} and passes the checks (${check.removed} line${check.removed === 1 ? "" : "s"} out, sha256 ${check.sha256!.slice(0, 12)}).`);
  return check;
}

const due = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const loan = { measure: "visits from search a week", target: 40, due, missed: "return" };
say(`The first change goes out on loan: it promises at least ${loan.target} ${loan.measure} by ${due}, or its owner is asked to return it.`);
const feature = await build("Describe the signup page for search results", loan, true);
const made = (await checksOf(feature.change)).find((c) => c.head === null)!;
say(`Return date: the removal was built with the change and passed the same checks (${made.removed} line out, sha256 ${made.sha256!.slice(0, 12)}).`);

// 6. Ship it: the approved diff becomes a draft pull request on the local Git server, whose commit check reaches Tend.
const pull = await ship(feature);

// 7. Tend: the passed check lets the release be promoted.
const tend = await call<{ version: number }>("tend");
const approved = await call<{ approval: { id: string } }>("tend", { op: "approve", version: tend.version, kind: "promote", change: `pulls/${pull.number}`, template: "signup" });
const released = await call<{ observation?: { status: number }; incident: boolean }>("tend", { op: "execute", id: approved.approval.id });
if (released.incident) fail(`Tend opened an incident: the local preview answered HTTP ${released.observation?.status}.`);
say(`Tend: promoted the pull request's head to the local preview, which answered HTTP ${released.observation?.status}.`);

// 8. Grow: an audit of the released page and a campaign draft that cites it.
const campaign = await call<{ id: string; audit: { url: string; title: string | null; scope: string; at: string }; brief: string; state: string }>("grow", { op: "brief" });
say(`Grow: audited the released page ${campaign.audit.url} (${campaign.audit.scope}); its title reads "${campaign.audit.title}".`);
say(`Grow: drafted a campaign brief: ${campaign.brief}`);

// 9. Return date: the change ships, then others merge on top of it. After each merge the engine tests the removal again by
// itself; the last one rewords the change's own line, so the removal no longer fits and the builder reworks it.
await removalAt(feature.change, await merge(pull.number), "with the change merged");
for (const [title, about] of [
  ["Fit the signup page to phones", "after one later change"],
  ["Say when the account is ready", "after two later changes"],
  ["Mention the free plan in search results", "after a third change reworded the same line"],
] as const)
  await removalAt(feature.change, await merge((await ship(await build(title, undefined, false))).number), about);
const newest = (await checksOf(feature.change)).at(-1)!;
const page = await fetch(`${api}/projects/${tenant}/${project}/artifacts/${newest.artifact}`, { headers: { authorization: "Bearer " + token } });
if (!page.ok) fail(`the removal's diff answered ${page.status}.`);
// The host's own Git confirms it: the stored diff applies exactly to the newest commit.
const removal = await page.text();
execFileSync("git", ["-C", clone, "apply", "--check", "-"], { input: removal });
say(`Return date: the diff that returns the change today, for an owner to approve by ${due}:`);
console.log(removal.trimEnd().replace(/^/gm, "    "));

// 10. Held place: the site's code field takes only five digits of a six-digit code, so its last step stops everyone. A
// visitor holds their place there, the fix is built, shipped and deployed, and the same link then opens the step.
const pageNow = await (await fetch(site)).text();
const button = pageNow.match(/action="([^"]+\/hold\/[^"]+)"/)?.[1] ?? fail("the demo site has no Hold my place button.");
const pressed = await fetch(button, { method: "POST", headers: { origin: new URL(site).origin }, redirect: "manual" });
const place = pressed.headers.get("location") ?? fail(`Hold my place answered ${pressed.status}.`);
const placeState = async () => (await (await fetch(place)).text()).match(/data-state="(\w+)"/)?.[1];
if ((await placeState()) !== "held") fail("the new place is not held.");
say(`Held place: the site's last step takes five digits of a six-digit code. A stopped visitor held their place there; their private link: ${place}`);
say(`  Be a visitor yourself: open ${site} now, sign up until you are stopped, and press Hold my place.`);
const fix = await build("Take all six digits of the code", undefined, false);
await call("places", { op: "fix", step: step.key, change: fix.change });
const fixPull = await ship(fix);
const before = await call<{ version: number }>("tend");
const live = await call<{ approval: { id: string } }>("tend", { op: "approve", version: before.version, kind: "promote", change: `pulls/${fixPull.number}`, projectChange: fix.change, template: "signup", live: true });
await call("tend", { op: "execute", id: live.approval.id });
if ((await placeState()) !== "held") fail("the place opened before its fix was live.");
say(`Tend: approved the fix at ${fixPull.head?.slice(0, 7)} and is watching the site for that commit; the place is still held.`);
await press(fixPull.number, "deploy");
await until("The held place opening", 60, async () => ((await placeState()) === "open" ? true : undefined));
const back = (await (await fetch(place)).text()).match(/class="button" href="([^"]+)"/)?.[1];
if (!back?.startsWith(site) || !(await (await fetch(back)).text()).includes('maxlength="6"')) fail("the open place does not lead to the fixed step.");
say(`Held place: Tend saw ${fixPull.head?.slice(0, 7)} live, and the same link now opens the fixed step: ${back}`);

// 11. Stop signal: the fix's failure report named one failure no sandbox could test. The observation that showed the fix
// live put it under Tend's scheduled checks, which ask a person for its stop signal every night.
type Monitor = { id: string; release: string; check: { kind: string; change?: string; failure?: string; signal?: string }; next: string; results: { result: { seen?: boolean } }[] };
const signals = async () => (await call<Monitor[]>("monitors")).filter((m) => m.check.kind === "signal" && m.check.change === fix.change);
const [untested, ...extra] = await signals();
if (!untested || extra.length || untested.release !== fixPull.head) fail(`Tend holds ${extra.length + (untested ? 1 : 0)} checks for the fix's one untested failure at ${fixPull.head?.slice(0, 7)}.`);
say(`Stop signal: the fix's report predicted "${untested.check.failure}" and no sandbox could test it. Now that the fix is live, Tend asks for its stop signal every night, first at ${untested.next}: ${untested.check.signal}`);
await call("monitors", { op: "answer", id: untested.id, seen: false });
if ((await signals())[0]?.results[0]?.result.seen !== false) fail("the answer to the stop signal was not recorded.");
say("Stop signal: the owner answered that nobody has seen it, so Tend asks again the next night.");

// 12. Commit recall: three installed copies of the site each keep a receipt. Two run the commit whose code field stops
// everyone and one already runs the fix. The owner recalls that commit; only the two are asked, and their owner updates
// them.
const faulty = git(clone, "rev-parse", "HEAD"),
  repaired = fixPull.head ?? fail("the fix has no commit.");
function install(folder: string, commit: string) {
  git(folder, "checkout", "-q", "--detach", commit);
  keepReceipt(folder, "Acme signup page", commit);
}
const copies: { name: string; folder: string; report: string }[] = [];
for (const [name, commit] of [["north", faulty], ["south", faulty], ["west", repaired]] as const) {
  const folder = join(home, "installations", name);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(join(home, "installations"), { recursive: true });
  git(home, "clone", "-q", bare, folder);
  install(folder, commit);
  const { report } = await call<{ report: string }>("recalls", { op: "installation" });
  copies.push({ name, folder, report });
  if (await checkIn(folder, report)) fail(`the ${name} copy heard of a recall before there was one.`);
}
say(`Commit recall: three installed copies keep a receipt and reported it: north and south run ${faulty.slice(0, 7)}, west runs ${repaired.slice(0, 7)}.`);
type Recalled = { id: string; called: number; asked: number; repaired: number; refused: number; silent: number };
const recall = await call<Recalled>("recalls", {
  op: "recall",
  commit: faulty,
  fixedBy: repaired,
  reason: "The code field takes five digits of a six-digit code, so nobody can finish signing up.",
  condition: "The code field takes all six digits.",
});
say(`Commit recall: the owner recalled ${faulty.slice(0, 7)}; ${recall.called} copies carry it.`);
const asked: typeof copies = [];
for (const copy of copies) if (await checkIn(copy.folder, copy.report)) asked.push(copy);
if (asked.map((c) => c.name).join() !== "north,south") fail(`the recall asked ${asked.map((c) => c.name).join(", ") || "no copy"} instead of north and south.`);
say(`Commit recall: north and south were asked and shown why; west heard nothing. No copy was changed.`);
for (const { name, folder, report } of asked) {
  install(folder, readNotice(folder)!.fixedBy);
  if (!readFileSync(join(folder, "index.html"), "utf8").includes('maxlength="6"')) fail(`the ${name} copy still takes five digits.`);
  if (await checkIn(folder, report)) fail(`the ${name} copy is still asked after its repair.`);
}
const closed = (await call<{ recalls: Recalled[] }>("recalls")).recalls.find((r) => r.id === recall.id);
if (closed?.asked !== 2 || closed.repaired !== 2 || closed.silent !== 0) fail(`the recall did not close: ${JSON.stringify(closed)}`);
say(`Commit recall: their owner updated both, and both reported ${repaired.slice(0, 7)}: 2 asked, 2 repaired, 0 silent.`);

console.log(`
First agent run finished in ${elapsed()}.

  Project room   ${room}
                 sign in first at ${api}/login as preview / local-preview-only
  Pull request   ${forgePages}/acme/demo-site/pull/${pull.number}
  Held place     ${place}
                 a place you held yourself opens from its own link, in the browser where you held it

The agent was scripted, ran no model and reached no host. To run Codex or Claude Code instead, see the README.
Stop the demo with: npm run demo -- stop
`);
