// The demo's local Git server: it hosts the demo site's repository and answers the part of GitHub's REST API that
// Ship it uses (App installation tokens, the repository, pull requests), so a first run needs no GitHub account. It
// runs a commit check on each pull request's head and reports it to Tend as GitHub would, as a signed check_run
// delivery, merges a pull request when a person presses Merge on its page, which it reports the same way, and serves the
// release preview Tend and Grow read. It also hosts the demo site itself and, as GitHub and a domain's DNS would, tells
// Tend which commit is live there and that the project owns the domain. It runs in the API's network namespace
// (compose.demo.yaml), where the API reaches it on 127.0.0.1 as its loopback-only settings require. It imports only
// Node and Tend's preview pages, so it needs no installed packages.
import { createSocket } from "node:dgram";
import { createHash, createHmac, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { templates, type Template } from "../../../packages/tend/src/decisions.ts";

const env = process.env;
const root = env.FORGE_ROOT ?? "/forge",
  owner = "acme",
  name = "demo-site",
  full = `${owner}/${name}`,
  bare = join(root, owner, name + ".git"),
  page = (env.FORGE_PAGE_ORIGIN ?? "http://localhost:18083").replace(/\/$/, ""),
  app = env.SHIP_APP_ID ?? "",
  installation = Number(env.TEND_INSTALLATION_ID),
  repository = Number(env.TEND_REPOSITORY_ID),
  checkApp = Number(env.TEND_CHECK_APP),
  checkName = env.TEND_CHECK_NAME ?? "",
  secret = env.TEND_WEBHOOK_SECRET ?? "",
  domain = env.FORGE_SITE_DOMAIN ?? "",
  owned = `project=${env.TEND_TENANT}/${env.TEND_PROJECT}`,
  hook = env.FORGE_HOOK_URL ?? "http://127.0.0.1:8080/hooks/github",
  publicKey = createPublicKey(await readFile(env.FORGE_APP_PUBLIC_KEY ?? join(root, "app.pub"), "utf8"));
if (!app || !(installation > 0) || !(repository > 0) || !(checkApp > 0) || !checkName || secret.length < 32)
  throw Error("SHIP_APP_ID, TEND_INSTALLATION_ID, TEND_REPOSITORY_ID, TEND_CHECK_APP, TEND_CHECK_NAME and TEND_WEBHOOK_SECRET are required");

type Check = { id: number; conclusion: "success" | "failure"; summary: string; started: string; completed: string };
type Pull = { number: number; title: string; body: string; head: string; base: string; draft: boolean; created: string; check?: Check & { sha: string }; merged?: { at: string; commit: string; head: string } };
const store = join(root, "pulls.json");
const pulls: Pull[] = JSON.parse(await readFile(store, "utf8").catch(() => "[]"));
const persist = () => writeFile(store, JSON.stringify(pulls, null, 2));
// Tokens live only in this process: a restart voids them, as an hour does on GitHub.
const tokens = new Map<string, number>();

const git = async (...args: string[]) => (await promisify(execFile)("git", ["-C", bare, ...args], { maxBuffer: 1 << 20 })).stdout.trim();
const headOf = (branch: string) => git("rev-parse", "--verify", "refs/heads/" + branch).catch(() => null);
/** The commit the demo site serves: the last one a person deployed or merged, or else the default branch. */
const deployed = async () => (await git("rev-parse", "--verify", "refs/site/deployed").catch(() => null)) ?? git("rev-parse", "--verify", "refs/heads/master");
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const send = (res: ServerResponse, status: number, data: unknown) =>
  void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
async function body(req: IncomingMessage) {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part);
  return Buffer.concat(parts);
}
/** An App JWT, RS256, signed by the App's key and at most ten minutes long, as GitHub accepts them. */
function appJwt(header: string | undefined) {
  const [h, p, s] = (header?.replace(/^Bearer /, "") ?? "").split(".");
  if (!h || !p || !s) return false;
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  const now = Date.now() / 1000;
  return (
    JSON.parse(Buffer.from(h, "base64url").toString()).alg === "RS256" &&
    verify("sha256", Buffer.from(h + "." + p), publicKey, Buffer.from(s, "base64url")) &&
    claims.iss === app &&
    claims.exp > now &&
    claims.exp - claims.iat <= 600
  );
}
const authorized = (header: string | undefined) => {
  const token = header?.match(/^(?:Bearer|token) (.+)$/)?.[1] ?? (header?.startsWith("Basic ") ? Buffer.from(header.slice(6), "base64").toString().split(":")[1] : undefined);
  return !!token && (tokens.get(token) ?? 0) > Date.now();
};
async function view(p: Pull) {
  const sha = p.merged?.head ?? (await headOf(p.head)) ?? "0".repeat(40);
  return {
    number: p.number,
    title: p.title,
    html_url: `${page}/${full}/pull/${p.number}`,
    state: p.merged ? "closed" : "open",
    draft: p.draft && !p.merged,
    merged_at: p.merged?.at ?? null,
    merge_commit_sha: p.merged?.commit ?? null,
    updated_at: p.merged?.at ?? p.created,
    head: { ref: p.head, sha },
    base: { ref: p.base },
  };
}
/**
 * The commit check: the demo site's index.html at the pull request's head has a title and no empty description. It reads
 * the file from Git and never runs the change's code.
 */
async function runCheck(p: Pull) {
  const sha = await headOf(p.head);
  if (!sha) return;
  const started = new Date().toISOString();
  const html = await git("show", sha + ":index.html").catch(() => "");
  const faults = [!/<title>[^<]/.test(html) && "no title", /<meta name="description" content=""/.test(html) && "an empty description"].filter(Boolean);
  const check = {
    id: 1000 + p.number,
    sha,
    conclusion: faults.length ? ("failure" as const) : ("success" as const),
    summary: faults.length ? `index.html has ${faults.join(" and ")}` : "index.html has a title and no empty description",
    started,
    completed: new Date().toISOString(),
  };
  p.check = check;
  await persist();
  await deliver("check_run", {
    action: "completed",
    check_run: {
      id: check.id,
      name: checkName,
      app: { id: checkApp },
      head_sha: sha,
      status: "completed",
      conclusion: check.conclusion,
      started_at: check.started,
      completed_at: check.completed,
    },
  });
}
/** Reports one event to Tend as GitHub would: a signed webhook delivery. */
async function deliver(event: "check_run" | "pull_request", data: Record<string, unknown>) {
  const delivery = Buffer.from(JSON.stringify({ ...data, installation: { id: installation }, repository: { id: repository, full_name: full } }));
  const signature = "sha256=" + createHmac("sha256", secret).update(delivery).digest("hex");
  // Tend answers 404 until the project connects the repository; the demo connects it before it ships.
  for (let attempt = 0; attempt < 60; attempt++) {
    const r = await fetch(hook, {
      method: "POST",
      body: delivery,
      headers: { "content-type": "application/json", "x-github-event": event, "x-github-delivery": randomUUID(), "x-hub-signature-256": signature },
    }).catch(() => undefined);
    if (r?.ok) return console.log(`${event} delivered to Tend`);
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  console.error(`${event} was not delivered`);
}
/** Merges a pull request into the default branch as a merge commit; answers false when it conflicts. */
async function merge(p: Pull) {
  const [onto, head] = [await headOf(p.base), await headOf(p.head)];
  if (!onto || !head) return false;
  const tree = await git("merge-tree", "--write-tree", onto, head).catch(() => null);
  if (!tree) return false;
  const person = ["-c", "user.name=ShipGro demo", "-c", "user.email=demo@shipgro.invalid"];
  const commit = await git(...person, "commit-tree", tree, "-p", onto, "-p", head, "-m", `Merge pull request #${p.number}: ${p.title}`);
  // The old value guards against a push that landed since it was read.
  await git("update-ref", "refs/heads/" + p.base, commit, onto);
  await git("update-ref", "refs/site/deployed", commit);
  p.merged = { at: new Date().toISOString(), commit, head };
  await persist();
  await deliver("pull_request", { action: "closed", pull_request: await view(p) });
  return true;
}
/** Git's smart HTTP, through git http-backend; pushing and fetching both need an installation token. */
function smartHttp(req: IncomingMessage, res: ServerResponse, url: URL) {
  if (!authorized(req.headers.authorization)) return void res.writeHead(401, { "www-authenticate": 'Basic realm="git"' }).end();
  const cgi = spawn("git", ["http-backend"], {
    env: {
      PATH: env.PATH,
      GIT_PROJECT_ROOT: root,
      GIT_HTTP_EXPORT_ALL: "1",
      REMOTE_USER: "x-access-token",
      REQUEST_METHOD: req.method,
      PATH_INFO: url.pathname,
      QUERY_STRING: url.search.slice(1),
      CONTENT_TYPE: req.headers["content-type"] ?? "",
      HTTP_CONTENT_ENCODING: req.headers["content-encoding"] ?? "",
      GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""),
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  req.pipe(cgi.stdin);
  const out: Buffer[] = [];
  cgi.stdout.on("data", (b: Buffer) => out.push(b));
  cgi.on("close", () => {
    const all = Buffer.concat(out),
      end = all.indexOf("\r\n\r\n"),
      headers: Record<string, string> = {};
    let status = 200;
    for (const line of all.subarray(0, end).toString().split("\r\n")) {
      const i = line.indexOf(":"),
        k = line.slice(0, i),
        v = line.slice(i + 1).trim();
      if (k.toLowerCase() === "status") status = parseInt(v);
      else if (k) headers[k] = v;
    }
    res.writeHead(status, headers).end(all.subarray(end + 4));
  });
}
async function pullPage(p: Pull) {
  const v = await view(p);
  const diff = await git("diff", "--no-color", p.merged ? `${p.merged.commit}^1...${v.head.sha}` : `refs/heads/${p.base}...${v.head.sha}`).catch(() => "");
  const check = p.check && p.check.sha === v.head.sha ? `${checkName}: ${p.check.conclusion} - ${p.check.summary}` : `${checkName}: not run for this head`;
  return `<!doctype html><meta charset="utf-8"><title>${escape(p.title)} · #${p.number}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem}pre{background:#f4f4f4;padding:1rem;overflow:auto}.tag{border:1px solid #888;border-radius:1rem;padding:0 .5rem}</style>
<p><a href="/">${full}</a> · local Git server</p>
<h1>${escape(p.title)} <small>#${p.number}</small></h1>
<p><span class="tag">${p.merged ? "Merged" : "Draft"}</span> <code>${escape(p.head)}</code> into <code>${escape(p.base)}</code> at <code>${v.head.sha}</code></p>
<p>${escape(p.body)}</p><h2>Checks</h2><p>${escape(check)}</p><h2>Changes</h2><pre>${escape(diff)}</pre>
${p.merged ? `<p>Merged as <code>${p.merged.commit}</code>.</p>` : `<form method="post" action="/${full}/pull/${p.number}/merge"><button>Merge</button></form>
<form method="post" action="/${full}/pull/${p.number}/deploy"><button>Deploy this commit to the demo site</button></form>`}
<p>Only a person merges or deploys here; ShipGro never does.</p>`;
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://forge.local"),
      path = url.pathname;
    const preview = path.match(/^\/preview\/(sha256:[0-9a-f]{64})$/);
    if (req.method === "GET" && preview) {
      const t = (Object.keys(templates) as Template[]).find((k) => "sha256:" + createHash("sha256").update(templates[k]).digest("hex") === preview[1]);
      return void (t ? res.writeHead(200, { "content-type": "text/plain" }).end(templates[t]) : res.writeHead(404).end());
    }
    if (path.startsWith(`/${full}.git/`)) return smartHttp(req, res, url);
    if (req.method === "GET" && path === "/site") {
      const sha = await deployed();
      return void res.writeHead(200, { "content-type": "text/html;charset=utf-8", "cache-control": "no-store", "x-release-sha": sha }).end(await git("show", sha + ":index.html"));
    }
    if (req.method === "GET" && path === "/") {
      const rows = await Promise.all(pulls.map(async (p) => `<li><a href="/${full}/pull/${p.number}">#${p.number} ${escape(p.title)}</a> · ${p.merged ? "merged" : "draft"} · ${escape(p.check?.conclusion ?? "no check yet")}</li>`));
      return void res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>${full}</title><h1>${full}</h1><p>Pull requests on the demo's local Git server.</p><ul>${rows.join("") || "<li>None yet</li>"}</ul>`);
    }
    const pageMatch = path.match(new RegExp(`^/${full}/pull/(\\d+)$`));
    if (req.method === "GET" && pageMatch) {
      const p = pulls.find((x) => x.number === Number(pageMatch[1]));
      return void (p ? res.writeHead(200, { "content-type": "text/html" }).end(await pullPage(p)) : res.writeHead(404).end());
    }
    const deployMatch = path.match(new RegExp(`^/${full}/pull/(\\d+)/deploy$`));
    if (req.method === "POST" && deployMatch) {
      if (req.headers.origin && req.headers.origin !== page) return void res.writeHead(403).end();
      const p = pulls.find((x) => x.number === Number(deployMatch[1])),
        head = p && !p.merged && (await headOf(p.head));
      if (!head) return void res.writeHead(404).end();
      await git("update-ref", "refs/site/deployed", head);
      return void res.writeHead(303, { location: `/${full}/pull/${p!.number}` }).end();
    }
    const mergeMatch = path.match(new RegExp(`^/${full}/pull/(\\d+)/merge$`));
    if (req.method === "POST" && mergeMatch) {
      // A browser names the page a form came from; only this server's own page may merge.
      if (req.headers.origin && req.headers.origin !== page) return void res.writeHead(403).end();
      const p = pulls.find((x) => x.number === Number(mergeMatch[1]));
      if (!p) return void res.writeHead(404).end();
      if (!p.merged && !(await merge(p))) return void res.writeHead(409).end("This pull request conflicts with the default branch.");
      return void res.writeHead(303, { location: `/${full}/pull/${p.number}` }).end();
    }
    if (req.method === "POST" && path === `/app/installations/${installation}/access_tokens`) {
      if (!appJwt(req.headers.authorization)) return send(res, 401, { message: "A JSON web token could not be decoded" });
      const asked = JSON.parse((await body(req)).toString() || "{}");
      if (JSON.stringify(asked.repository_ids) !== JSON.stringify([repository])) return send(res, 422, { message: "Only the demo repository can be granted" });
      const token = "ghs_" + randomBytes(18).toString("hex");
      tokens.set(token, Date.now() + 3600000);
      return send(res, 201, {
        token,
        expires_at: new Date(Date.now() + 3600000).toISOString(),
        permissions: { contents: "write", metadata: "read", pull_requests: "write" },
        repository_selection: "selected",
        repositories: [{ id: repository, full_name: full }],
      });
    }
    if (!authorized(req.headers.authorization)) return send(res, 401, { message: "Bad credentials" });
    if (req.method === "GET" && path === `/repositories/${repository}`)
      return send(res, 200, { id: repository, full_name: full, private: true, default_branch: "master", owner: { login: owner } });
    if (req.method === "GET" && path === `/repos/${full}/pulls`) {
      const head = url.searchParams.get("head")?.replace(owner + ":", "");
      return send(res, 200, await Promise.all(pulls.filter((p) => !head || p.head === head).map(view)));
    }
    if (req.method === "POST" && path === `/repos/${full}/pulls`) {
      const asked = JSON.parse((await body(req)).toString());
      if (!(await headOf(asked.head)) || asked.base !== "master") return send(res, 422, { message: "Validation Failed" });
      if (pulls.some((p) => p.head === asked.head)) return send(res, 422, { message: "A pull request already exists" });
      const p: Pull = { number: pulls.length + 1, title: String(asked.title), body: String(asked.body ?? ""), head: asked.head, base: asked.base, draft: asked.draft === true, created: new Date().toISOString() };
      pulls.push(p);
      await persist();
      send(res, 201, await view(p));
      // The check starts once the pull request exists, as a check suite does on GitHub.
      void runCheck(p).catch((e) => console.error("check failed to run", e));
      return;
    }
    send(res, 404, { message: "Not Found" });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { message: "Server Error" });
  }
}).listen(Number(env.FORGE_PORT ?? 8137), "0.0.0.0", () => console.log(`local Git server for ${full} on port ${env.FORGE_PORT ?? 8137}`));

// The DNS answers Tend checks before it reads a live release: the demo site's domain has a public address, which Tend's
// loopback stand-in setting then replaces with this server, and its TXT record names the project that owns it.
const dns = createSocket("udp4");
dns.on("message", (query, from) => {
  const labels: string[] = [];
  let at = 12;
  while (query[at]) {
    labels.push(query.toString("latin1", at + 1, at + 1 + query[at]!));
    at += query[at]! + 1;
  }
  const asked = labels.join(".").toLowerCase(),
    type = query.readUInt16BE(at + 1),
    data =
      asked === domain && type === 1
        ? Buffer.from([93, 184, 215, 14])
        : asked === "_shipgro." + domain && type === 16
          ? Buffer.concat([Buffer.from([owned.length]), Buffer.from(owned)])
          : undefined;
  const header = Buffer.alloc(12);
  header.writeUInt16BE(query.readUInt16BE(0), 0);
  header.writeUInt16BE(asked.endsWith(domain) ? 0x8180 : 0x8183, 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(data ? 1 : 0, 6);
  // The answer's name points back at the question's, at byte 12; then type, class IN, 30 seconds and the length.
  const answer = data ? [Buffer.from([0xc0, 12, 0, type, 0, 1, 0, 0, 0, 30, 0, data.length]), data] : [];
  dns.send(Buffer.concat([header, query.subarray(12, at + 5), ...answer]), from.port, from.address);
});
if (domain) dns.bind(5300, "127.0.0.1");
