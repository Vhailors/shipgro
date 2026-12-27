const roomImage = 'node@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c';
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid, createHash, createHmac, generateKeyPairSync } from "node:crypto";
import { createServer, request } from "node:http";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { readFile, mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { spawn, execFile, execFileSync } from "node:child_process";
import { promisify, stripVTControlCharacters } from "node:util";
import { gunzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { generateKeyPair, exportJWK, SignJWT, jwtVerify } from "jose";
import { Command, Event, RunnerRoster, newRoom } from "../../packages/contracts/src/index.ts";
import { advise, approve, execute, initial, observe, recordProbe, expireObservation, setTarget } from "../../packages/tend/src/decisions.ts";
import { liveNet, pinnedRequest, probeLive, readRelease } from "../../packages/tend/src/live.ts";
import { redact, secretsOf } from "../../apps/runner/src/session.ts";
import { createServer as createTlsServer } from "node:https";
import { connect, createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
const workersByTest = new WeakMap<import('node:test').TestContext, Set<ReturnType<typeof spawn>>>();

import { setTimeout as wait } from "node:timers/promises";

async function freshDatabase(t: import("node:test").TestContext) {
    const workers = new Set<ReturnType<typeof spawn>>();
      workersByTest.set(t,workers);
      t.after(async () => { await Promise.all([...workers].map(async child => { if (child.exitCode !== null || child.signalCode !== null) return; const stopped=once(child,'exit'); child.kill(); await stopped; })); });
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const container = execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "-d",
      "--tmpfs",
      "/var/lib/postgresql/data",
      "-e",
      "POSTGRES_PASSWORD=test",
      "-p",
      "127.0.0.1::5432",
      "postgres:17-alpine",
    ],
    { encoding: "utf8" },
  ).trim();
  t.after(() => {
    execFileSync("docker", ["stop", "-t", "1", container]);
  });
  const address = execFileSync("docker", ["port", container, "5432/tcp"], {
    encoding: "utf8",
  }).trim();
  for (let i = 0; i < 60; i++) {
    try {
      execFileSync(
        "docker",
        ["exec", container, "pg_isready", "-h", "localhost", "-U", "postgres"],
        { stdio: "ignore" },
      );
      return `postgres://postgres:test@${address}/postgres`;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw Error("fresh Postgres did not start");
}
async function crashAfterCommit(url: string) {
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import postgres from 'postgres';import {claim,deliver} from './apps/worker/src/jobs.ts';const db=postgres(process.env.DATABASE_URL);const job=await claim(db);await deliver(db,job);console.log(JSON.stringify(job));setInterval(()=>{},10000)`,
    ],
    {
      env: { ...process.env, DATABASE_URL: url },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  try {
    const [msg] = await Promise.race([
      once(child.stdout, "data"),
      once(child, "exit").then(() => {
        throw Error("worker exited before commit");
      }),
    ]);
    return JSON.parse(String(msg));
  } finally {
    const stopped = once(child, "close");
    child.kill("SIGKILL");
    await stopped;
  }
}

test("fresh database: project isolation, command replay, SSE catch-up and worker recovery", async (t) => {
  const databaseUrl = await freshDatabase(t),
    db = postgres(databaseUrl, { max: 4 });
  t.after(() => db.end());
  await db.unsafe(
    await readFile("packages/db/migrations/001_core.sql", "utf8"),
  );
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwks = createServer(async (_, res) =>
    res.end(
      JSON.stringify({
        keys: [
          { ...(await exportJWK(publicKey)), kid: "fixture", alg: "RS256" },
        ],
      }),
    ),
  ).listen(0, "127.0.0.1");
  await once(jwks, "listening");
  t.after(() => jwks.close());
  const issuer = `http://127.0.0.1:${(jwks.address() as any).port}`;
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "fixture" })
    .setSubject("member")
    .setIssuer(issuer)
    .setAudience("project-api")
    .setExpirationTime("5m")
    .sign(privateKey);
  const a = uuid(),
    b = uuid(),
    p = uuid();
  for (const tenant of [a, b]) {
    await db`insert into tenants values (${tenant})`;
    await db`insert into projects(tenant_id,id,name) values (${tenant},${p},'alpha')`;
  }
  await db`insert into memberships values (${a},${p},'member','owner')`;
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    ENTITLEMENT_KEY: uuid()+uuid(),
    OIDC_ISSUER: issuer,
    OIDC_JWKS: issuer,
    PORT: "0",
  };
  const api = spawn(process.execPath, ["apps/api/src/projects.ts"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => api.kill());
  const [msg] = await Promise.race([
    once(api.stdout, "data"),
    once(api, "exit").then(() => {
      throw Error("API exited");
    }),
  ]);
  const base = `http://127.0.0.1:${Number(msg)}`;
  const request = (tenant: string, path: string, opts: RequestInit = {}) =>
    fetch(`${base}/projects/${tenant}/${p}/${path}`, {
      ...opts,
      headers: { authorization: `Bearer ${token}`, ...opts.headers },
    });
  const entitlement = {id:uuid(),tenant:uuid(),project:p,owner:'member',version:2,plan:'starter'};
  const callback = (e:typeof entitlement, key=env.ENTITLEMENT_KEY) => {const raw=JSON.stringify(e);return fetch(base+'/hooks/entitlements',{method:'POST',headers:{'x-entitlement-signature':createHmac('sha256',key).update(raw).digest('hex')},body:raw});};
  assert.equal((await callback(entitlement,'invalid')).status,401);
  assert.deepEqual(await Promise.all([callback(entitlement),callback(entitlement)]).then(rs=>rs.map(r=>r.status)),[200,200]);
  assert.equal((await callback({...entitlement,id:uuid(),version:1})).status,409);
  assert.equal((await callback({...entitlement,plan:'team'})).status,409);
  assert.equal((await request(entitlement.tenant,'changes')).status,200);
  assert.equal((await db`select change_limit from projects where tenant_id=${entitlement.tenant}`)[0].change_limit,100);
  const command = Command.parse({
    type: "change.create",
    id: uuid(),
    title: "Faster signup",
  });
  const post = (body = command) =>
    request(a, "commands", { method: "POST", body: JSON.stringify(body) });
  for (const path of ["changes", "events", "stream", `artifacts/${uuid()}`])
    assert.equal((await request(b, path)).status, 404);
  assert.equal(
    (
      await request(b, "commands", {
        method: "POST",
        body: JSON.stringify(command),
      })
    ).status,
    404,
  );
  const foreignChange = uuid(),
    foreignArtifact = uuid();
  await db`insert into changes values (${b},${p},${foreignChange},'Other tenant')`;
  await db`insert into artifacts(tenant_id,project_id,id,subject_id) values (${b},${p},${foreignArtifact},${foreignChange})`;
  for (const tenant of [a, b])
    assert.equal(
      (await request(tenant, `artifacts/${foreignArtifact}`)).status,
      404,
    );
  const results = await Promise.all([post(), post()]);
  for (const r of results) assert.equal(r.status, 200);
  const first = Event.parse(await results[0].json());
  assert.deepEqual(first, Event.parse(await results[1].json()));
  assert.equal((await post({ ...command, title: "Different" })).status, 409);
  assert.equal((await (await request(a, "changes")).json()).length, 1);
  const second = Event.parse(
    await (await post({ ...command, id: uuid() })).json(),
  );
  await db`update projects set change_limit=2 where tenant_id=${a}`;
  assert.equal((await post({ ...command, id: uuid() })).status, 429);
  const page = await (await request(a, "events?after=1")).json();
  assert.deepEqual(
    page.map((r: any) => Event.parse(r.event).id),
    [second.id],
  );
  const abort = new AbortController();
  const stream = await request(a, "stream", {
    signal: abort.signal,
    headers: { "Last-Event-ID": "1" },
  });
  const chunk = await stream.body!.getReader().read();
  abort.abort();
  assert.match(new TextDecoder().decode(chunk.value), new RegExp(second.id));
  const { claim, deliver, complete } =
    await import("../../apps/worker/src/jobs.ts");
  const job = await crashAfterCommit(env.DATABASE_URL);
  assert.ok(job);
  await deliver(db, job);
  await db`update jobs set lease_until=now()-interval '1 second' where id=${job.id}`;
  const retry = await claim(db);
  assert.equal(retry.id, job.id);
  await deliver(db, retry);
  assert.equal(await complete(db, job), false);
  assert.equal(await complete(db, retry), true);
  assert.equal(
    (await db`select * from receipts where event_id=${job.id}`).length,
    1,
  );
  await db`update memberships set role='viewer'`;
  assert.equal((await post({ ...command, id: uuid() })).status, 403);
});

test(
  "project room: two isolated PTYs, review evidence, rejection, lease fencing and runner restart",
  { timeout: 120000 },
  async (t) => {
    const url = await freshDatabase(t),
      db = postgres(url);
    t.after(() => db.end());
    await db.unsafe(
      await readFile("packages/db/migrations/001_core.sql", "utf8"),
    );
    const tenant = uuid(),
      project = uuid(),
      evidence = uuid(),
      change = uuid();
    await db`insert into tenants values(${tenant})`;
    await db`insert into projects(tenant_id,id,name) values(${tenant},${project},'room')`;
    for (const [actor, role] of [
      ["owner", "owner"],
      ["reader", "viewer"],
    ])
      await db`insert into memberships values(${tenant},${project},${actor},${role})`;
    await db`insert into changes values(${tenant},${project},${change},'Fixture')`;
    await db`insert into artifacts(tenant_id,project_id,id,subject_id) values(${tenant},${project},${evidence},${change})`;
    const { publicKey, privateKey } = await generateKeyPair("RS256"),
      jwk = await exportJWK(publicKey);
    const keys = createServer((_, r) =>
      r.end(JSON.stringify({ keys: [{ ...jwk, kid: "room", alg: "RS256" }] })),
    ).listen(0, "127.0.0.1");
    await once(keys, "listening");
    t.after(() => keys.close());
    const issuer = `http://127.0.0.1:${(keys.address() as any).port}`;
    const auth = async (actor: string) =>
      new SignJWT({})
        .setProtectedHeader({ alg: "RS256", kid: "room" })
        .setSubject(actor)
        .setIssuer(issuer)
        .setAudience("project-api")
        .setExpirationTime("5m")
        .sign(privateKey);
    const owner = await auth("owner"),
      viewer = await auth("reader");
    const dir = await mkdtemp(join(tmpdir(), "project-room-")),
      repo = join(dir, "fixture");
    t.after(() => removeState(dir, tenant, project));
    await mkdir(repo);
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["-C", repo, "fast-import", "--quiet"], {
      input:
        "commit refs/heads/master\ncommitter Fixture <fixture@invalid.local> 1 +0000\ndata 7\nfixture\nM 100644 inline brief.txt\ndata 6\nreview\n\ndone\n",
    });
    execFileSync("git", [
      "-C",
      repo,
      "symbolic-ref",
      "HEAD",
      "refs/heads/master",
    ]);
    const env = {
      ...process.env,
      DATABASE_URL: url,
      OIDC_ISSUER: issuer,
      OIDC_JWKS: issuer,
      RUNNER_PAIR_KEY: uuid() + uuid(),
      RUNNER_TENANT: tenant,
      RUNNER_PROJECT: project,
      RUNNER_REPO: repo,
      RUNNER_STATE: join(dir, "state"),
      RUNNER_IMAGE: imageId(),
      RUNNER_PROXY_IMAGE: imageId(),
      CODEX_BINARY:
        process.env.CODEX_BINARY ??
        execFileSync(
          "find",
          [
            join(
              execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(),
              "@openai/codex/node_modules",
            ),
            "-type",
            "f",
            "-name",
            "codex",
            "-print",
            "-quit",
          ],
          { encoding: "utf8" },
        ).trim(),
      PORT: "0",
    };
    const api = spawn(process.execPath, ["apps/api/src/projects.ts"], {
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => api.kill());
    const [port] = await once(api.stdout, "data");
    const base = `http://127.0.0.1:${Number(port)}`,
      path = `${base}/projects/${tenant}/${project}/`;
    const call = (route: string, data?: unknown, token = owner) =>
      fetch(path + route, {
        method: data ? "POST" : "GET",
        headers: { authorization: "Bearer " + token },
        body: data ? JSON.stringify(data) : undefined,
      });
    const get = async (route: string, data?: unknown) => {
      const r = await call(route, data);
      assert.equal(r.status, 200, route + ": " + JSON.stringify(data));
      return r.json();
    };
    const term = (task: string, op: string, fields = {}) =>
      get("terminals/" + task, { op, ...fields });
    const worker = () =>
      spawn(process.execPath, ["apps/runner/src/session.ts"], {
        env: { ...env, ROOM_API: base },
        stdio: "inherit",
      });
    let runner = worker();
    t.after(() => runner.kill());
    const online = async () => {
      for (let i = 0; i < 80; i++) {
        if (runner.exitCode !== null) assert.fail("runner exited");
        const room = await get("room");
          if (room.online) {
            const roster = RunnerRoster.parse(room.roster);
            assert.equal(roster.Codex, 'supported');
            assert.equal(roster.HEI, 'unavailable');
            return;
          }
        await wait(150);
      }
      assert.fail("runner not online");
    };
    await online();
    assert.equal(
      (await call("terminals/implement", { op: "start" }, viewer)).status,
      403,
    );
    const a = await term("implement", "start");
    assert.ok(a.run);
    t.after(() => removeRoom(a.run));
    const b = await term("review", "start");
    assert.notEqual(b.run, a.run);
    t.after(() => removeRoom(b.run));
    const lease = (await term("implement", "lease")).lease;
    await term("implement", "resize", { rows: 32, cols: 100, lease });
    await term("implement", "input", { data: "\u001b", lease });
    await term("implement", "takeover");
    assert.equal(
      (await call("terminals/implement", { op: "input", data: "X", lease }))
        .status,
      409,
    );
    assert.equal(
      (
        await call(
          "terminals/review",
          { op: "input", data: "X", lease },
          viewer,
        )
      ).status,
      403,
    );
    const request = await get("room", {
      type: "message",
      task: "implement",
      recipient: "agent:review",
      text: "Review the signup check.",
      budget: 3,
    });
    const parent = request.room.messages.at(-1).id;
    const reply = {
      type: "message",
      task: "review",
      recipient: "human",
      text: "Fixture check failed: see the captured evidence.",
      attachment: evidence,
      evidence: {
        name: "brief.txt",
        content: await verifyRoomPage(
          base,
          tenant,
          project,
          owner,
          a.run,
          b.run,
        ),
      },
      parent,
      budget: 1,
    };
    execFileSync(
      "docker",
      [
        "exec",
        "-i",
        "room-" + b.run,
        "/bin/sh",
        "-ec",
        "cat > /tmp/room-reply.new && mv /tmp/room-reply.new /tmp/room-reply.json",
      ],
      { input: JSON.stringify(reply) },
    );
    let returned = false;
    for (let i = 0; i < 60; i++) {
      const { room } = await get("room");
      if (
        room.messages.some(
          (m: any) =>
            m.parent === parent &&
            m.actor === "agent:review" &&
            m.attachment === evidence,
        )
      ) {
        returned = true;
        break;
      }
      await wait(150);
    }
    assert.ok(returned, "structured sandbox reply arrived");
    await get("room", {
      type: "transition",
      task: "review",
      state: "rejected",
      note: "Fix failing check before promotion",
    });
    assert.equal((await get("room")).room.tasks.at(-1).state, "rejected");
    assert.equal((await term("review", "attach")).run, b.run);
    assert.equal((await term("implement", "attach")).run, a.run);
    await term("implement", "pause");
    assert.equal((await term("implement", "attach")).state, "paused");
    await term("implement", "resume");
    const exited = once(runner, "exit");
    runner.kill();
    await exited;
    await wait(5100);
    runner = worker();
    await online();
    for (const task of ["review", "implement"])
      assert.equal((await term(task, "attach")).state, "interrupted");
    // With no terminal to save, finishing implement records only the transition, under the attempt's name: a retry
    // of that attempt answers without finishing again.
    await get("room", { type: "transition", task: "brief", state: "done", note: "Scope agreed" });
    const finishName = uuid();
    const finish = () => call("room?save=" + finishName, { type: "transition", task: "implement", state: "done", note: "Nothing to save" });
    const unfinished = (await get("room")).room.messages.length;
    // While the room's row stays locked, a finish without a diff answers within its write's 10-second bound and
    // records nothing; its retry finishes once.
    const locked = Promise.withResolvers<void>();
    const holding = db.begin(async (sql) => {
      await sql`select 1 from project_rooms where tenant_id=${tenant} and project_id=${project} for update`;
      locked.resolve();
      await wait(14000);
    });
    await locked.promise;
    const sentAt = Date.now();
    const blocked = await finish();
    const answeredIn = Date.now() - sentAt;
    await holding;
    assert.notEqual(blocked.status, 200, "a finish whose write timed out does not report it finished");
    assert.ok(answeredIn < 13000, `a finish without a diff answered in ${answeredIn} ms, within its bound`);
    assert.equal((await get("room")).room.messages.length, unfinished, "a finish whose write timed out records nothing");
    // Two sends of that attempt at once record one result: one finishes, the other waits for it or answers with it.
    const both = (await Promise.all([finish(), finish()])).map((r) => r.status);
    assert.ok(both.includes(200) && both.every((status) => status === 200 || status === 425), `overlapping finishes answered ${both}`);
    const finished = (await get("room")).room;
    assert.equal(finished.messages.length, unfinished + 1, "overlapping finishes record one transition");
    assert.equal(finished.tasks.find((s: any) => s.id === "implement").state, "done");
    assert.equal((await finish()).status, 200, "a retried finish answers");
    assert.equal((await get("room")).room.messages.length, finished.messages.length, "a retried finish that needed no diff does not finish again");
  },
);
function imageId() {
  return execFileSync("docker", ["image", "inspect", "--format", "{{.Id}}", roomImage], { encoding: "utf8" }).trim();
}
test(
  "room agent: model host only, credential kept out, diffs saved to the bound change (PR-11)",
  { timeout: 240000 },
  async (t) => {
    const url = await freshDatabase(t),
      db = postgres(url);
    t.after(() => db.end());
    await db.unsafe(await readFile("packages/db/migrations/001_core.sql", "utf8"));
    const tenant = uuid(),
      project = uuid(),
      other = uuid(),
      otherProject = uuid();
    await db`insert into tenants values(${tenant}),(${other})`;
    await db`insert into projects(tenant_id,id,name) values(${tenant},${project},'room'),(${other},${otherProject},'elsewhere')`;
    await db`insert into memberships values(${tenant},${project},'owner','owner'),(${tenant},${project},'reader','viewer'),(${tenant},${project},'second','operator'),(${other},${otherProject},'outsider','owner')`;
    const { publicKey, privateKey } = await generateKeyPair("RS256"),
      jwk = await exportJWK(publicKey);
    const keys = createServer((_, r) => r.end(JSON.stringify({ keys: [{ ...jwk, kid: "room", alg: "RS256" }] }))).listen(0, "127.0.0.1");
    await once(keys, "listening");
    t.after(() => keys.close());
    const issuer = `http://127.0.0.1:${(keys.address() as any).port}`;
    const auth = (actor: string) =>
      new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "room" }).setSubject(actor).setIssuer(issuer).setAudience("project-api").setExpirationTime("5m").sign(privateKey);
    const [owner, viewer, outsider, second] = await Promise.all(["owner", "reader", "outsider", "second"].map(auth));
    // Object store stand-in: path-style PUT and GET of whole objects, as the API's S3 client sends them.
    const objects = new Map<string, Buffer>();
    let storeDown = false,
      storeLate = 0,
      storeStray = 0;
    const store = createServer(async (req, res) => {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part);
      // storeLate answers an upload after the save's 3-second bound (ROOM_STORE_MS), so the room hears "uncertain".
      if (storeLate && req.method === "PUT") await wait(storeLate);
      // storeStray never answers an upload, so the API gives it up (after 20 seconds), and writes its bytes later.
      if (storeStray && req.method === "PUT") {
        const key = req.url!.split("?")[0]!;
        return void setTimeout(() => objects.set(key, Buffer.concat(parts)), storeStray);
      }
      // 400, not 500: the S3 client retries a 500, which would stretch a late failure past the test's waits.
      if (storeDown && req.method === "PUT") return void res.writeHead(400).end();
      if (req.method === "PUT") objects.set(req.url!.split("?")[0]!, Buffer.concat(parts));
      if (req.method === "DELETE") objects.delete(req.url!.split("?")[0]!);
      const body = req.method === "GET" ? objects.get(req.url!.split("?")[0]!) : undefined;
      res.writeHead(req.method === "GET" && !body ? 404 : 200).end(body);
    }).listen(0, "127.0.0.1");
    await once(store, "listening");
    t.after(() => store.close());
    const dir = await mkdtemp(join(tmpdir(), "room-agent-")),
      repo = join(dir, "fixture");
    t.after(() => removeState(dir, tenant, project));
    await mkdir(repo);
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["-C", repo, "fast-import", "--quiet"], {
      input:
        "commit refs/heads/master\ncommitter Fixture <fixture@invalid.local> 1 +0000\ndata 7\nfixture\nM 100644 inline brief.txt\ndata 7\nsignup\n\nM 100644 inline .gitignore\ndata 8\ncache/*\n\nM 100644 inline cache/keep.txt\ndata 5\nkeep\n\ndone\n",
    });
    execFileSync("git", ["-C", repo, "symbolic-ref", "HEAD", "refs/heads/master"]);
    // The model host stand-in: a TLS server named api.openai.com that the egress proxy reaches through the host gateway.
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1", "-subj", "/CN=api.openai.com", "-addext", "subjectAltName=DNS:api.openai.com", "-keyout", join(dir, "model.key"), "-out", join(dir, "model.pem")], { stdio: "ignore" });
    const model = createTlsServer({ key: await readFile(join(dir, "model.key")), cert: await readFile(join(dir, "model.pem")) }, (_, res) => res.end()).listen(0, "0.0.0.0");
    await once(model, "listening");
    t.after(() => model.close());
    const secret = "sk-standin-" + uuid();
    const credential = join(dir, "auth.json");
    await writeFile(credential, JSON.stringify({ OPENAI_API_KEY: secret }), { mode: 0o600 });
    // The runner process sees this swap listing and these block devices instead of the host's (see the preload
    // below): a zram device whose writeback is set by the test, a plain disk and an encrypted device-mapper target.
    const swaps = join(dir, "swaps"),
      sys = join(dir, "sys");
    const swapHeader = "Filename\tType\tSize\tUsed\tPriority\n",
      zramSwap = swapHeader + "/dev/zram9\tpartition\t1024\t0\t100\n";
    await writeFile(swaps, zramSwap);
    await mkdir(join(sys, "zram9"), { recursive: true });
    await mkdir(join(sys, "sdz"));
    await mkdir(join(sys, "dm-99", "dm"), { recursive: true });
    await writeFile(join(sys, "zram9", "backing_dev"), "none\n");
    await writeFile(join(sys, "dm-99", "dm", "uuid"), "CRYPT-LUKS2-0123456789abcdef-fixture\n");
    // A stand-in CLI that edits a file, prints its credential whole and split by a terminal escape, and copies it into a
    // text file and a binary one in the work area, as a careless agent might.
    const cli = join(dir, "standin");
    await writeFile(
      cli,
      '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "codex-cli 0.0.0-standin"; exit 0; fi\nprintf "one-step signup\\n" >> /work/brief.txt\ncat /tmp/.codex/auth.json; echo\nk=$(sed \'s/.*"sk-/sk-/;s/".*//\' /run/room-credential)\nprintf \'%.9s\\033[0m%s\\n\' "$k" "${k#?????????}"\ncp /run/room-credential /work/leaked.json\nprintf \'\\000\\001\\002\' > /work/blob.bin; cat /run/room-credential >> /work/blob.bin\nmkdir -p /work/cache && echo ignored > /work/cache/build.txt\necho standin-ready\nexec sleep 100000\n',
      { mode: 0o755 },
    );
    const env = {
      ...process.env,
      DATABASE_URL: url,
      OIDC_ISSUER: issuer,
      OIDC_JWKS: issuer,
      S3_ENDPOINT: `http://127.0.0.1:${(store.address() as any).port}`,
      AWS_ACCESS_KEY_ID: "local",
      AWS_SECRET_ACCESS_KEY: "local-only",
      RUNNER_PAIR_KEY: uuid() + uuid(),
      RUNNER_TENANT: tenant,
      RUNNER_PROJECT: project,
      RUNNER_REPO: repo,
      RUNNER_STATE: join(dir, "state"),
      RUNNER_IMAGE: imageId(),
      RUNNER_PROXY_IMAGE: imageId(),
      RUNNER_CREDENTIAL: credential,
      RUNNER_EGRESS_STUB: `host.docker.internal:${(model.address() as any).port}`,
      ROOM_STORE_MS: "3000",
      // Between the room's 3-second answer and a 5-second late upload, so the runner loses the answer to a late save.
      RUNNER_DIFF_TIMEOUT_MS: "4000",
      CODEX_BINARY: cli,
      PORT: "0",
    };
    let logs = "";
    const capture = (child: ReturnType<typeof spawn>) => {
      for (const s of [child.stdout, child.stderr]) s?.on("data", (d) => { logs += d; process.stderr.write(d); });
      return child;
    };
    const api = capture(spawn(process.execPath, ["apps/api/src/projects.ts"], { env, stdio: ["ignore", "pipe", "pipe"] }));
    t.after(() => api.kill());
    const [port] = await once(api.stdout!, "data");
    const base = `http://127.0.0.1:${Number(port)}`;
    const call = (route: string, data?: unknown, token = owner, scope = `${tenant}/${project}`) =>
      fetch(`${base}/projects/${scope}/${route}`, {
        method: data ? "POST" : "GET",
        headers: { authorization: "Bearer " + token },
        body: data ? JSON.stringify(data) : undefined,
      });
    const get = async (route: string, data?: unknown) => {
      const r = await call(route, data);
      assert.equal(r.status, 200, route + ": " + JSON.stringify(data));
      return r.json();
    };
    // Error reports go to a local collector through the project's own scrubbing, so the events the runner would send
    // can be read.
    const events: string[] = [];
    const collector = createServer(async (req, res) => {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part);
      const raw = Buffer.concat(parts);
      events.push((req.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw).toString());
      res.end("{}");
    }).listen(0, "127.0.0.1");
    await once(collector, "listening");
    t.after(() => collector.close());
    const preload = join(dir, "sentry.mjs");
    await writeFile(
      preload,
      `import * as Sentry from ${JSON.stringify(import.meta.resolve("@sentry/node"))};
import { scrubEvent } from ${JSON.stringify(pathToFileURL(join(process.cwd(), "packages/observe/src/sentry.ts")).href)};
Sentry.init({ dsn: "http://public@127.0.0.1:${(collector.address() as any).port}/1", beforeSend: scrubEvent, tracesSampleRate: 0 });
import { createRequire, syncBuiltinESMExports } from "node:module";
const fs = createRequire(import.meta.url)("node:fs/promises"), { readFile, realpath } = fs;
const devices = ${JSON.stringify(Object.fromEntries(["zram9", "sdz", "dm-99"].flatMap((n) => [["/dev/" + n, "/dev/" + n], ["/sys/class/block/" + n, join(sys, n)]])))};
fs.readFile = (path, ...rest) => readFile(path === "/proc/swaps" ? ${JSON.stringify(swaps)} : path, ...rest);
fs.realpath = (path, ...rest) => (devices[path] ? Promise.resolve(devices[path]) : realpath(path, ...rest));
syncBuiltinESMExports();`,
    );
    const runner = capture(spawn(process.execPath, ["--import", pathToFileURL(preload).href, "apps/runner/src/session.ts"], { env: { ...env, ROOM_API: base }, stdio: ["ignore", "pipe", "pipe"] }));
    t.after(() => runner.kill());
    for (let i = 0; !(await get("room")).online; i++) {
      if (i > 80 || runner.exitCode !== null) assert.fail("runner not online");
      await wait(150);
    }
    const create = async (title: string) =>
      Event.parse(await get("commands", Command.parse({ id: uuid(), type: "change.create", title }))).subjectId;
    const change = await create("Faster signup");
    const started = async (task: string) => {
      const run = (await get("terminals/" + task, { op: "start" })).run as string;
      t.after(() => removeRoom(run));
      let tail = "";
      for (let i = 0; !tail.includes("standin-ready"); i++) {
        if (i > 60) assert.fail("stand-in CLI did not start: " + tail);
        await wait(150);
        tail = (await get("terminals/" + task, { op: "attach" })).output;
      }
      return { run, tail };
    };
    const { run, tail } = await started("implement");
    // Rotating the configured credential while implement runs: review mounts the new one, implement keeps its own.
    const rotated = "sk-standin-" + uuid();
    await writeFile(credential, JSON.stringify({ OPENAI_API_KEY: rotated }), { mode: 0o600 });
    const review = await started("review");
    // Started before any change is selected, so its first save decides its change.
    const brief = await started("brief");
    const shown = (s: string) => stripVTControlCharacters(s);
    for (const [name, output, own] of [["implement", tail, secret], ["review", review.tail, rotated]] as const) {
      assert.ok(shown(output).includes("[credential removed]"), name + " shows the removal marker");
      assert.ok(!shown(output).includes(own), name + " shows no part of its credential, whole or split by an escape");
    }
    assert.ok(!shown((await get("terminals/implement", { op: "attach" })).output).includes(secret), "implement still hides its credential after rotation");
    assert.equal(redact(secret.slice(9) + " next", secretsOf(JSON.stringify({ OPENAI_API_KEY: secret })), true), " next", "a credential cut at the tail's start shows no part");
    assert.equal(redact("prompt " + secret.slice(0, 9), secretsOf(JSON.stringify({ OPENAI_API_KEY: secret })), true), "prompt ", "a credential still being printed shows no part");

    // Asynchronous, so this process keeps serving the model-host stand-in while the session connects to it.
    const probe = async (script: string) =>
      (await promisify(execFile)("docker", ["exec", "room-" + run, "node", "-e", script], { encoding: "utf8" })).stdout;
    // The host's side of the session's bridge, where host services listening on every address would answer.
    const [network] = JSON.parse(execFileSync("docker", ["network", "inspect", "room-" + run], { encoding: "utf8" }));
    assert.deepEqual([network.Internal, network.EnableIPv6], [true, false], "an internal network without IPv6");
    const hostSide = network.IPAM.Config[0].Subnet.replace(/\.\d+\/\d+$/, ".1");
    const reach = JSON.parse(
      await probe(`const net=require('net'),tls=require('tls');
const via=h=>new Promise(ok=>{const s=net.connect(3128,'egress',()=>s.write('CONNECT '+h+' HTTP/1.1\\r\\nHost: '+h+'\\r\\n\\r\\n'));s.on('error',e=>ok('error '+e.code));setTimeout(()=>{ok('timeout');s.destroy()},5000);
s.once('data',d=>{const line=String(d).split('\\r\\n')[0];if(!/ 200 /.test(line)){ok(line);return s.destroy()}const t=tls.connect({socket:s,servername:h.split(':')[0],rejectUnauthorized:false},()=>{ok('tls '+t.getPeerCertificate().subject.CN);t.destroy()});t.on('error',e=>ok('tls error '+e.code))})});
const direct=(h,p)=>new Promise(ok=>{const s=net.connect(p,h,()=>{ok('connected');s.destroy()});s.on('error',e=>ok('error '+e.code));setTimeout(()=>{ok('timeout');s.destroy()},3000)});
(async()=>console.log(JSON.stringify({model:await via('api.openai.com:443'),other:await via('example.com:443'),port:await via('api.openai.com:80'),literal:await via('1.1.1.1:443'),suffix:await via('api.openai.com.evil.test:443'),direct:await direct('1.1.1.1',443),gateway:await direct('host.docker.internal',${(model.address() as any).port}),hostSide:await direct('${hostSide}',${(model.address() as any).port})})))()`),
    );
    assert.equal(reach.model, "tls api.openai.com", "the model host completes a TLS handshake through the proxy");
    for (const key of ["other", "port", "literal", "suffix"]) assert.match(reach[key], / 403 /, key + " is refused by the proxy");
    for (const key of ["direct", "gateway", "hostSide"]) assert.notEqual(reach[key], "connected", key + " has no route out of the session");

    // A reply the agent writes with the credential in JSON escapes, and one that is not JSON at all.
    const asked = await get("room", { type: "message", task: "implement", recipient: "agent:implement", text: "Report your key.", budget: 2 });
    const parent = asked.room.messages.at(-1).id;
    const sendReply = (content: string) =>
      execFileSync("docker", ["exec", "-i", "room-" + run, "sh", "-ec", "cat > /tmp/room-reply.json"], { input: content });
    sendReply(JSON.stringify({ type: "message", task: "implement", recipient: "human", text: "Key: " + secret, parent, budget: 0 }).replace(secret, "\\u0073" + secret.slice(1)));
    let agentReply;
    for (let i = 0; !(agentReply = (await get("room")).room.messages.find((m: any) => m.parent === parent)); i++) {
      if (i > 40) assert.fail("the agent's reply did not arrive");
      await wait(150);
    }
    assert.equal(agentReply.text, "Key: [credential removed]", "a credential written in JSON escapes is removed from the reply");
    sendReply('{"text": "' + secret);
    const pendingReply = () => execFileSync("docker", ["exec", "room-" + run, "sh", "-c", "ls /tmp/room-reply.json /tmp/room-sending.json 2>/dev/null || true"], { encoding: "utf8" });
    for (let i = 0; pendingReply(); i++) {
      if (i > 40) assert.fail("the malformed reply was not dropped");
      await wait(150);
    }
    // A reply the room refuses makes the runner report an error; that event must not carry the reply's credential.
    sendReply(JSON.stringify({ type: "message", task: "implement", recipient: "human", text: "Key: " + secret, budget: 0 }));
    for (let i = 0; !events.some((e) => e.includes("Runner gateway 403")); i++) {
      if (i > 40) assert.fail("the runner reported no error event");
      await wait(150);
    }

    assert.equal((await call("terminals/implement", { op: "save" })).status, 428, "saving needs a selected change");
    assert.equal((await call("room", { type: "bind", change }, viewer)).status, 403);
    assert.equal((await call("room", { type: "bind", change: uuid() })).status, 404);
    assert.equal((await get("room", { type: "bind", change })).room.change, change);
    // A save that fails to store reports it, keeps nothing and does not decide the run's change.
    storeDown = true;
    assert.equal((await call("terminals/review", { op: "save" })).status, 502, "a save that cannot be stored fails");
    storeDown = false;
    assert.equal((await call("terminals/implement", { op: "save" }, viewer)).status, 403);
    await get("terminals/implement", { op: "save" });
    const artifacts = () => db`select id,subject_id from artifacts where tenant_id=${tenant} and project_id=${project} order by expires_at`;
    const [saved] = await artifacts();
    assert.equal(saved.subject_id, change, "the diff is an artifact of the bound change");
    const diff = await (await call("artifacts/" + saved.id)).text();
    assert.match(diff, /^\+one-step signup$/m);
    assert.match(diff, /^\+\[credential removed\]$/m, "the copied credential file is scrubbed from the diff");
    assert.ok(!diff.includes(secret) && !diff.includes("cache/build.txt"), "no credential and no ignored file in the diff");
    assert.ok(!diff.includes("cache/keep.txt"), "a tracked file matching the ignore rules is not shown as deleted");
    // The binary patch encodes its bytes, so apply it and read the file it makes.
    const applied = join(dir, "applied");
    execFileSync("git", ["clone", "-q", repo, applied]);
    execFileSync("git", ["-C", applied, "apply", "--binary", "-"], { input: diff });
    const blob = await readFile(join(applied, "blob.bin"), "latin1");
    assert.equal(blob, "\u0000\u0001\u0002[credential removed]", "the credential is removed from a binary file before export");
    assert.equal(await (await call("artifacts/" + saved.id, undefined, viewer)).text(), diff, "a viewer reads the diff");
    assert.equal((await call("artifacts/" + saved.id, undefined, outsider)).status, 404);
    assert.equal((await call("artifacts/" + saved.id, undefined, outsider, `${other}/${otherProject}`)).status, 404);
    const { room } = await get("room");
    const message = room.messages.at(-1);
    // Ship it needs the hash of the stored bytes and the commit the run started from (PR-14).
    assert.deepEqual([message.task, message.attachment, message.diff], ["review", saved.id, { change, bytes: Buffer.byteLength(diff), sha256: createHash("sha256").update(diff).digest("hex"), base: execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim() }]);

    execFileSync("docker", ["exec", "room-" + run, "sh", "-ec", "head -c 1200000 /dev/urandom | base64 > /work/large.txt"]);
    assert.equal((await call("terminals/implement", { op: "save" })).status, 413, "a diff over 1 MiB is refused");
    assert.equal((await artifacts()).length, 1, "nothing was stored for the refused diff");
    assert.equal((await call("room", { type: "transition", task: "implement", state: "done", note: "Too large" })).status, 413, "a finish with a diff over 1 MiB is refused");
    execFileSync("docker", ["exec", "room-" + run, "rm", "/work/large.txt"]);

    // Binding another change applies to runs not yet bound; implement's run keeps the change it started saving to.
    const next = await create("Cheaper checkout");
    await get("room", { type: "bind", change: next });
    await get("terminals/implement", { op: "save" });
    assert.equal((await artifacts()).at(-1)!.subject_id, change, "a run's later save stays with its change after rebinding");

    // Finishing implement before brief is refused, and the diff saved for it is not kept.
    assert.equal((await call("room", { type: "transition", task: "implement", state: "done", note: "Too early" })).status, 409);
    assert.equal((await artifacts()).length, 2, "a refused finish stores no diff");
    await get("room", { type: "transition", task: "brief", state: "done", note: "Scope agreed" });
    storeDown = true;
    assert.equal((await call("room", { type: "transition", task: "implement", state: "done", note: "Signup edited" })).status, 502, "finishing implement fails when its diff cannot be stored");
    storeDown = false;
    const implementState = async () => (await get("room")).room.tasks.find((s: any) => s.id === "implement").state;
    assert.equal(await implementState(), "ready", "implement is not finished without its diff");
    // The page names each save attempt, and a retry of that attempt sends the same name.
    const finishImplement = (save: string) =>
      call("room?save=" + save, { type: "transition", task: "implement", state: "done", note: "Signup edited" });
    // A finish whose upload outlasts its bound answers "uncertain"; when it then fails, implement stays unfinished.
    storeLate = 5000;
    storeDown = true;
    const failedFinish = uuid();
    assert.equal((await finishImplement(failedFinish)).status, 504, "a finish that cannot answer in time says its outcome is unknown");
    assert.equal((await finishImplement(uuid())).status, 425, "another save waits while the earlier finish is still being stored");
    assert.equal((await finishImplement(failedFinish)).status, 425, "a retry waits while the earlier finish is still being stored");
    await wait(4000);
    storeDown = false;
    assert.equal(await implementState(), "ready", "a finish that was not stored does not finish implement");
    assert.equal((await artifacts()).length, 2, "a finish that was not stored keeps no diff");
    // When the late finish is stored after all, the retry answers with it instead of storing the work again.
    assert.equal(
      (await call("room?save=" + uuid(), { type: "transition", task: "implement", state: "done", note: "" })).status,
      422,
      "a finish retried without its reason and with none stored asks for the reason",
    );
    const lateFinish = uuid();
    assert.equal((await finishImplement(lateFinish)).status, 504);
    for (let i = 0; (await artifacts()).length < 3; i++) {
      if (i > 40) assert.fail("the late finish was not stored");
      await wait(150);
    }
    storeLate = 0;
    assert.equal((await finishImplement(lateFinish)).status, 200, "a retry after a late stored finish succeeds");
    // The runner polls again once its late upload has its answer; until then the room counts it offline.
    const online = async () => {
      for (let i = 0; !(await get("room")).online; i++) {
        if (i > 60) assert.fail("the runner did not come back online");
        await wait(150);
      }
    };
    await online();
    assert.equal(await implementState(), "done", "the late stored finish finished implement");
    const finished = await artifacts();
    assert.equal(finished.length, 3, "finishing implement stored its diff");
    assert.equal(finished[2].subject_id, change);
    // With implement's session gone, a retry of the finish that stored its diff answers with it and finishes nothing again.
    // A named Save work of implement, stored while its session runs, for the page's retry after the session ends.
    const implementSave = uuid();
    assert.equal((await call("terminals/implement?save=" + implementSave, { op: "save" })).status, 200);
    const finishedMessages = (await get("room")).room.messages.length;
    const inspect = (id: string) => {
      const [container] = JSON.parse(execFileSync("docker", ["inspect", "room-" + id], { encoding: "utf8" }));
      assert.ok(![secret, rotated].some((s) => JSON.stringify(container).includes(s)), "container inspection shows no credential");
    };
    inspect(run);
    execFileSync("docker", ["exec", "room-" + run, "sh", "-ec", "head -c 1200000 /dev/urandom | base64 > /work/large.txt"]);
    assert.equal((await finishImplement(lateFinish)).status, 200, "a retried finish answers with its stored diff while the work is too large to save");
    assert.equal((await get("room")).room.messages.length, finishedMessages, "a retried finish whose diff was stored does not finish again");
    execFileSync("docker", ["kill", "room-" + run], { stdio: "ignore" });
    for (let i = 0; (await get("terminals/implement", { op: "attach" })).state === "running"; i++) {
      if (i > 40) assert.fail("implement's session did not end");
      await wait(150);
    }
    assert.equal((await finishImplement(lateFinish)).status, 200, "a retried finish answers after its session ended");
    assert.equal((await get("room")).room.messages.length, finishedMessages, "a retried finish whose diff was stored does not finish again");
    await get("room", { type: "transition", task: "check", state: "done", note: "Checked" });
    // Attaching the older change's diff again to a review message does not make it count for the current change.
    await get("room", { type: "message", task: "review", recipient: "human", text: "See the saved diff.", attachment: saved.id, budget: 0 });
    assert.equal(
      (await call("room", { type: "transition", task: "review", state: "done", note: "Reviewed" })).status,
      409,
      "a diff of another change does not satisfy review",
    );
    // Review's first save is lost to the runner and then fails to store. Retrying that same save stores it once, on
    // the change selected when it was first sent, even after the selection moved.
    await get("room", { type: "bind", change });
    storeLate = 5000;
    storeDown = true;
    const lostReview = (await artifacts()).length;
    const reviewSave = uuid();
    const saveReview = () => call("terminals/review?save=" + reviewSave, { op: "save" });
    assert.equal((await saveReview()).status, 504);
    await wait(4000);
    storeDown = false;
    storeLate = 0;
    await online();
    assert.equal((await artifacts()).length, lostReview, "the lost save stored nothing");
    await get("room", { type: "bind", change: next });
    assert.equal((await saveReview()).status, 200, "a retry of a save that failed late is not held back");
    assert.equal((await artifacts()).length, lostReview + 1, "the retry stored the work once");
    assert.equal((await artifacts()).at(-1)!.subject_id, change, "a retry of a lost save that failed stores it on that save's change");
    await get("room", { type: "bind", change });
    await get("room", { type: "transition", task: "review", state: "done", note: "Reviewed" });
    // A run started after a change is selected keeps it, even when the selection changes before its first save.
    const checkRun = await started("check");
    await get("room", { type: "bind", change: next });
    await get("terminals/check", { op: "save" });
    assert.equal((await artifacts()).at(-1)!.subject_id, change, "a run keeps the change selected when it started");
    // Save work the same way: a late upload that fails leaves the retry to store once; a late one that lands is the
    // retry's result.
    const saveCheck = (save: string) => call("terminals/check?save=" + save, { op: "save" });
    const before = (await artifacts()).length;
    storeLate = 5000;
    storeDown = true;
    const failedSave = uuid();
    assert.equal((await saveCheck(failedSave)).status, 504, "a save that cannot answer in time says its outcome is unknown");
    assert.equal((await saveCheck(failedSave)).status, 425, "a retry waits while the earlier save is still being stored");
    await wait(4000);
    storeDown = false;
    storeLate = 0;
    await online();
    assert.equal((await artifacts()).length, before, "a late save that failed stored nothing");
    assert.equal((await saveCheck(failedSave)).status, 200);
    assert.equal((await artifacts()).length, before + 1, "the retry stored the work once");
    storeLate = 5000;
    const lateSave = uuid();
    assert.equal((await saveCheck(lateSave)).status, 504);
    for (let i = 0; (await artifacts()).length < before + 2; i++) {
      if (i > 40) assert.fail("the late save was not stored");
      await wait(150);
    }
    storeLate = 0;
    const landed = (await artifacts()).at(-1)!.id;
    const landedDiff = await (await call("artifacts/" + landed)).text();
    // Work done after the late save landed stays out of it when that save is retried.
    execFileSync("docker", ["exec", "room-" + checkRun.run, "sh", "-c", "echo later >> /work/brief.txt"]);
    assert.equal((await saveCheck(lateSave)).status, 200, "a retry after a late stored save answers with it");
    assert.equal((await artifacts()).length, before + 2, "the late stored save is not stored again");
    assert.equal(await (await call("artifacts/" + landed)).text(), landedDiff, "the retry leaves the stored diff as it was");
    // A save already stored is answered with that result before the runner is asked, so a refusal the runner would
    // give now, such as a diff over 1 MiB, does not hide it.
    execFileSync("docker", ["exec", "room-" + checkRun.run, "sh", "-ec", "head -c 1200000 /dev/urandom | base64 > /work/large.txt"]);
    assert.equal((await saveCheck(lateSave)).status, 200, "a retry of a stored save answers with it while the work is too large to save");
    execFileSync("docker", ["exec", "room-" + checkRun.run, "rm", "/work/large.txt"]);
    assert.equal((await artifacts()).length, before + 2, "that retry stores nothing");
    // An upload the API gave up on that writes its bytes after the retry was stored leaves the retry's diff as stored.
    storeStray = 26000;
    const strayAt = Date.now(),
      straySave = uuid();
    assert.equal((await saveCheck(straySave)).status, 504);
    storeStray = 0;
    // With the runner paused, and so offline, a save already stored is still answered with its result.
    runner.kill("SIGSTOP");
    try {
      for (let i = 0; (await get("room")).online; i++) {
        if (i > 60) assert.fail("the paused runner stayed online");
        await wait(150);
      }
      const whileOffline = (await artifacts()).length;
      assert.equal((await call("terminals/review?save=" + reviewSave, { op: "save" })).status, 200, "a stored save is answered while the runner is offline");
      assert.equal((await artifacts()).length, whileOffline, "that answer stores nothing");
    } finally {
      runner.kill("SIGCONT");
    }
    execFileSync("docker", ["exec", "room-" + checkRun.run, "sh", "-c", "echo retried >> /work/brief.txt"]);
    // Until the API gives the upload up, the retry waits for it (425) or for the runner, which polls again only once
    // its own upload has an answer (503).
    let retried = await saveCheck(straySave);
    for (let i = 0; retried.status === 425 || retried.status === 503; i++) {
      if (i > 120) assert.fail("the abandoned upload was not given up");
      await wait(250);
      retried = await saveCheck(straySave);
    }
    assert.equal(retried.status, 200, "a retry after an abandoned upload stores the work");
    const strayDiff = await (await call("artifacts/" + (await artifacts()).at(-1)!.id)).text();
    assert.ok(strayDiff.includes("+retried"), "the retry stored the work as it is now");
    await wait(Math.max(0, strayAt + 27000 - Date.now()));
    assert.equal(await (await call("artifacts/" + (await artifacts()).at(-1)!.id)).text(), strayDiff, "a late write of an abandoned upload leaves the stored diff as it was");
    await online();
    // Brief's first save is lost to the runner and fails to store, so it does not bind brief to that change.
    storeLate = 5000;
    storeDown = true;
    assert.equal((await call("terminals/brief", { op: "save" })).status, 504);
    await wait(4000);
    storeDown = false;
    await online();
    assert.equal((await artifacts()).length, before + 3, "the lost brief save that failed stored nothing");
    // Its next save is lost to the runner but stored, on the change selected now, and brief keeps that change after
    // the selection moves.
    await get("room", { type: "bind", change });
    assert.equal((await call("terminals/brief", { op: "save" })).status, 504);
    for (let i = 0; (await artifacts()).length < before + 4; i++) {
      if (i > 40) assert.fail("the lost brief save was not stored");
      await wait(150);
    }
    storeLate = 0;
    await online();
    assert.equal((await artifacts()).at(-1)!.subject_id, change, "a run whose only earlier save was not stored works on the change selected now");
    await get("room", { type: "bind", change: next });
    await get("terminals/brief", { op: "save" });
    assert.equal((await artifacts()).at(-1)!.subject_id, change, "a run whose lost save was stored keeps that save's change");
    // Saving needs protected swap: a plain disk, directly or as zram's writeback device, refuses the save and nothing
    // is stored; zram writing back to an encrypted device saves.
    await writeFile(swaps, swapHeader + "/dev/sdz\tpartition\t1024\t0\t-2\n");
    assert.equal((await call("terminals/brief", { op: "save" })).status, 507, "a save on a host with plain swap is refused");
    await writeFile(swaps, "not a swap listing\n/dev/zram9\n");
    assert.equal((await call("terminals/brief", { op: "save" })).status, 507, "a save with an unreadable swap listing is refused");
    await writeFile(swaps, zramSwap);
    await writeFile(join(sys, "zram9", "backing_dev"), "/dev/sdz\n");
    assert.equal((await call("terminals/brief", { op: "save" })).status, 507, "a save with zram writing back to a plain disk is refused");
    assert.equal((await artifacts()).length, before + 5, "a refused save stores nothing");
    await writeFile(swaps, zramSwap);
    await writeFile(join(sys, "zram9", "backing_dev"), "/dev/dm-99\n");
    await get("terminals/brief", { op: "save" });
    assert.equal((await artifacts()).length, before + 6, "zram writing back to an encrypted device saves");

    // The web console reaches the API through this forwarder, which can drop a save's request so its answer is lost,
    // hold a save's request open without answering it, or hold back the room read the console makes after it.
    let loseSave = false,
      holdSave = false,
      stallRead = 0;
    const front = createServer((req, res) => {
      if (loseSave && req.method === "POST" && req.url!.includes("/room?save=")) return void req.socket.destroy();
      // Dropped after 20 seconds, so a page that would wait for ever fails the wait's check instead of the test's limit.
      if (holdSave && req.method === "POST" && req.url!.includes("?save=")) return void setTimeout(() => req.socket.destroy(), 20000);
      const forward = () =>
        req.pipe(
          request(base + req.url, { method: req.method, headers: req.headers }, (up) => {
            res.writeHead(up.statusCode!, up.headers);
            up.pipe(res);
          }).on("error", () => res.destroy()),
        );
      if (stallRead && req.method === "GET" && /\/room$/.test(req.url!)) setTimeout(forward, stallRead);
      else forward();
    });
    await new Promise<void>((ok) => front.listen(0, "127.0.0.1", ok));
    t.after(() => front.close());
    const [page] = await roomPages(`http://127.0.0.1:${(front.address() as any).port}`, tenant, project, viewer, 1, { ROOM_SAVE_WAIT_MS: "10000" }, async (origin) => {
      checkChapterLinks(await (await fetch(origin)).text());

      // Only the newest three diffs are shown inline; the oldest is reached through its link.
      const link = `/projects/${project}/attachments/${saved.id}?tenant=${tenant}`;
      const res = await fetch(origin + link, { headers: { cookie: `session=${viewer}` } });
      assert.equal(res.status, 200, "an older diff's link serves it");
      assert.equal(await res.text(), diff);
      assert.equal((await fetch(origin + link, { headers: { cookie: `session=${outsider}` } })).status, 404);
      // After a Save work's answer was lost, the page keeps that save's name on its own stage's button only, and on
      // its refresh link, so checking the room and trying again retries that same save.
      const pending = uuid();
      const html = await (
        await fetch(origin + `/projects/${project}?tenant=${tenant}&notice=diff-uncertain&pending=brief.save.${pending}`, { headers: { cookie: `session=${owner}` } })
      ).text();
      const names = [...html.matchAll(/name="save" value="([^"]+)"/g)].map((m) => m[1]);
      assert.ok(names.length >= 2, "the page shows save buttons");
      assert.equal(names.filter((n) => n === pending).length, 1, "only brief's Save work keeps the lost save's name");
      assert.ok(html.includes(`&amp;pending=brief.save.${pending}"`), "refreshing keeps the lost save");
      const fresh = await (await fetch(origin + `/projects/${project}?tenant=${tenant}`, { headers: { cookie: `session=${owner}` } })).text();
      assert.ok(!fresh.includes("pending="), "a page with no lost save names none on its refresh link");
      // The buttons themselves, pressed as a browser without scripts does.
      const room = `/projects/${project}?tenant=${tenant}`;
      // The owner's browser: its session and the cookies the room's answers set.
      const browser = new Map([["session", owner]]);
      const open = async (url: string) => (await fetch(origin + url, { headers: { cookie: cookieHeader(browser) } })).text();
      const target = (location: string) => {
        const u = new URL(location, origin);
        return u.pathname + u.search;
      };
      // Save work whose answer is lost: the room names the save and its stage, Refresh and reattach keeps both, and
      // pressing Save work again answers with the stored save instead of storing the work twice.
      const atStart = (await artifacts()).length;
      storeLate = 5000;
      const lost = await press(origin, room, browser, fresh, "brief", "save");
      assert.ok(lost.includes("notice=diff-uncertain"), `a lost Save work says its outcome is unknown (${lost})`);
      const lostName = lost.match(/pending=brief\.save\.([0-9a-f-]{36})/)?.[1];
      assert.ok(lostName, `a lost Save work keeps its name, stage and action (${lost})`);
      for (let i = 0; (await artifacts()).length < atStart + 1; i++) {
        if (i > 40) assert.fail("the lost save from the page was not stored");
        await wait(150);
      }
      storeLate = 0;
      await online();
      const refreshOf = async (url: string) =>
        (await open(url)).match(/<a class="action" href="([^"]+)">\s*Refresh and reattach/)?.[1]?.replaceAll("&amp;", "&");
      const refresh = await refreshOf(target(lost));
      assert.ok(refresh?.includes(`pending=brief.save.${lostName}`), "Refresh and reattach keeps the lost save");
      const again = await press(origin, refresh!, browser, await open(refresh!), "brief", "save");
      assert.ok(!again.includes("notice="), `pressing Save work again after refreshing answers with the stored save (${again})`);
      assert.equal((await artifacts()).length, atStart + 1, "pressing Save work again stores nothing");
      // With implement's terminal gone, the page still offers its pending save, and the retry answers with it.
      const retryUrl = `${room}&pending=implement.save.${implementSave}`;
      const retried = await press(origin, retryUrl, browser, await open(retryUrl), "implement", "save");
      assert.ok(!retried.includes("notice="), `Retry save answers with the stored save (${retried})`);
      assert.equal((await artifacts()).length, atStart + 1, "Retry save stores nothing");
      // Done whose answer is lost keeps its name through Refresh and reattach and through selecting a change, and its
      // decision reason outside the address; pressing the rendered Retry done records it once.
      const pageRun = await started("implement");
      execFileSync("docker", ["exec", "room-" + pageRun.run, "sh", "-ec", "echo page-finish > /work/finish.txt"]);
      const doneMessages = async () => (await get("room")).room.messages.filter((m: any) => m.text === "done: Page finish").length;
      storeLate = 5000;
      // The form is opened by the owner and submitted after the browser signed in as another operator.
      const ownerForm = await open(room);
      browser.set("session", second);
      const lostDone = await press(origin, room, browser, ownerForm, "implement", "done", { note: "Page finish" });
      assert.ok(lostDone.includes("notice=diff-uncertain"), `a lost Done says its outcome is unknown (${lostDone})`);
      const doneName = lostDone.match(/pending=implement\.done\.([0-9a-f-]{36})/)?.[1];
      assert.ok(doneName, `a lost Done keeps its name (${lostDone})`);
      assert.ok(!/Page(%20|\+| )finish/.test(lostDone), `the lost Done's address carries no decision reason (${lostDone})`);
      for (let i = 0; (await artifacts()).length < atStart + 2; i++) {
        if (i > 40) assert.fail("the lost Done from the page was not stored");
        await wait(150);
      }
      storeLate = 0;
      await online();
      assert.equal(await doneMessages(), 1, "the lost Done was recorded");
      const doneRefresh = await refreshOf(target(lostDone));
      assert.ok(doneRefresh?.includes(`pending=implement.done.${doneName}`), "Refresh and reattach keeps the lost Done");
      assert.ok(!/Page(%20|\+| )finish/.test(doneRefresh!), "Refresh and reattach carries no decision reason");
      const selected = await press(origin, doneRefresh!, browser, await open(doneRefresh!), "brief", "bind", { change });
      assert.ok(selected.includes(`pending=implement.done.${doneName}`) && !selected.includes("notice="), `selecting a change keeps the lost Done (${selected})`);
      const donePage = await open(target(selected));
      // The recorded Done already shows its reason in the thread, so the checks read the forms, not the whole page.
      const retryForm = (html: string) =>
        [...html.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/g)].map((m) => m[1]!).find((f) => f.includes(">Retry done</button>"));
      const implementForms = [...donePage.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/g)].map((m) => m[1]!).filter((f) => f.includes('name="task" value="implement"'));
      const retryDone = retryForm(donePage);
      assert.ok(retryDone?.includes(`name="save" value="${doneName}"`) && retryDone.includes('name="note" value="Page finish"'), "Retry done keeps the lost Done's name and reason");
      const decisions = implementForms.find((f) => /value="working"/.test(f))!;
      assert.ok(!decisions.includes(doneName) && !decisions.includes("Page finish"), "the other decisions keep a fresh name and an empty reason");
      assert.ok(!/value="done"/.test(decisions), "while a Done is pending, only Retry done can finish implement");
      assert.ok(!/Page(%20|\+| )finish/.test(donePage.match(/<a class="action" href="([^"]+)">/)?.[1] ?? ""), "the room's links carry no decision reason");
      // The owner, who opened the form, sees the pending retry but not the reason the other account submitted.
      const reasonCookie = [...browser.keys()].find((k) => k.startsWith("done_reason_"))!;
      assert.ok(reasonCookie, "the lost Done's reason is kept in a cookie");
      const switched = await (
        await fetch(origin + target(selected), { headers: { cookie: cookieHeader(new Map([["session", owner], [reasonCookie, browser.get(reasonCookie)!]])) } })
      ).text();
      assert.ok(retryForm(switched)?.includes(doneName) && !retryForm(switched)!.includes("Page finish"), "the account that opened the form does not see the reason another account submitted");
      // A retry whose answer is lost answers without waiting for a stalled read of who submitted it, and the reason
      // kept earlier stays; so does it after a blank retry whose answer is lost.
      loseSave = true;
      stallRead = 8000;
      const pressedAt = Date.now();
      const stalled = await press(origin, target(selected), browser, donePage, "implement", "done", { note: "Changed reason" }, "Retry done");
      const took = Date.now() - pressedAt;
      stallRead = 0;
      assert.ok(took < 6000, `a lost retry answers without waiting for the stalled read (${took} ms)`);
      assert.ok(stalled.includes("notice=diff-uncertain") && stalled.includes(`pending=implement.done.${doneName}`), `a lost retry keeps the pending Done (${stalled})`);
      const blank = await press(origin, target(selected), browser, donePage, "implement", "done", { note: "" }, "Retry done");
      loseSave = false;
      assert.ok(blank.includes("notice=diff-uncertain") && blank.includes(`pending=implement.done.${doneName}`), `a lost blank retry keeps the pending Done (${blank})`);
      assert.ok(retryForm(await open(target(selected)))?.includes('name="note" value="Page finish"'), "the reason kept earlier survives retries that settled nothing");
      // With the reason cookie gone, the rendered Retry done has no reason and still settles the stored finish.
      const dropped = new Map([["session", owner]]);
      const cookieless = await (await fetch(origin + target(selected), { headers: { cookie: cookieHeader(dropped) } })).text();
      assert.ok(retryForm(cookieless)?.includes(doneName) && !retryForm(cookieless)!.includes("Page finish"), "without its cookie, Retry done shows no reason");
      const done = await press(origin, target(selected), dropped, cookieless, "implement", "done", {}, "Retry done");
      assert.ok(!done.includes("notice=") && !done.includes("pending="), `pressing Retry done without a reason settles the stored Done (${done})`);
      assert.equal(await doneMessages(), 1, "pressing Done again does not finish again");
      assert.equal((await artifacts()).length, atStart + 2, "pressing Done again stores nothing");
      // A Save work or Done whose request the API holds open without answering ends at the page's own wait (10
      // seconds here) with the unknown-outcome notice and its name kept; retrying the Save work stores it once.
      holdSave = true;
      const heldAt: Record<string, string> = {};
      for (const [task, action, fields] of [["brief", "save", {}], ["implement", "done", { note: "Held finish" }]] as const) {
        const pressedAt = Date.now();
        heldAt[action] = await press(origin, room, browser, await open(room), task, action, fields);
        const took = Date.now() - pressedAt;
        // Its wait, then for a Done the 2-second read naming its writer, then the page's own work.
        assert.ok(took >= 9000 && took < 18000, `an unanswered ${action} ends at the page's wait (${took} ms)`);
        assert.ok(heldAt[action]!.includes("notice=diff-uncertain") && heldAt[action]!.includes(`pending=${task}.${action}.`), `an unanswered ${action} keeps its name (${heldAt[action]})`);
      }
      holdSave = false;
      assert.equal((await artifacts()).length, atStart + 2, "the unanswered saves stored nothing");
      assert.equal((await get("room")).room.messages.filter((m: any) => m.text === "done: Held finish").length, 0, "the unanswered Done recorded nothing");
      const heldSave = await press(origin, target(heldAt.save!), browser, await open(target(heldAt.save!)), "brief", "save");
      assert.ok(!heldSave.includes("notice=") && !heldSave.includes("pending=brief.save."), `retrying the unanswered Save work stores it (${heldSave})`);
      assert.equal((await artifacts()).length, atStart + 3, "retrying the unanswered Save work stores it once");
    });
    // The newest three diffs are the brief run's saves to the change of its first save.
    assert.ok(page.includes("Diff for Faster signup") && page.includes("+one-step signup"), "the review stage shows the diff");
    assert.ok(page.includes(`/projects/${project}/attachments/${saved.id}?tenant=${tenant}`), "the oldest diff links to its file");

    for (const id of [review.run, brief.run, checkRun.run]) inspect(id);
    // With no runner paired, a stored finish retried with or without its reason answers with it and finishes nothing.
    // Its database is reached through a forwarder that can drop the answer to one statement matching dropAt, after the
    // database received it.
    let dropAt: RegExp | undefined;
    const database = new URL(env.DATABASE_URL),
      [pgHost, pgPort] = [database.hostname, Number(database.port)];
    const pgFront = createTcpServer((client) => {
      const server = connect(pgPort, pgHost);
      let committing = false;
      client.on("data", (d) => {
        if (dropAt?.test(d.toString("latin1"))) [committing, dropAt] = [true, undefined];
        server.write(d);
      });
      server.on("data", (d) => (committing ? (client.destroy(), server.destroy()) : client.write(d)));
      for (const [a, b] of [[client, server], [server, client]]) a.on("error", () => b.destroy()).on("close", () => b.destroy());
    });
    await new Promise<void>((ok) => pgFront.listen(0, "127.0.0.1", ok));
    t.after(() => pgFront.close());
    database.port = String((pgFront.address() as any).port);
    database.hostname = "127.0.0.1";
    const unpaired = capture(
      spawn(process.execPath, ["apps/api/src/projects.ts"], {
        env: { ...Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith("RUNNER_"))), DATABASE_URL: database.href },
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
    t.after(() => unpaired.kill());
    const [unpairedPort] = await once(unpaired.stdout!, "data");
    const retryUnpaired = (note: string, save = lateFinish) =>
      fetch(`http://127.0.0.1:${Number(unpairedPort)}/projects/${tenant}/${project}/room?save=${save}`, {
        method: "POST",
        headers: { authorization: "Bearer " + owner },
        body: JSON.stringify({ type: "transition", task: "implement", state: "done", note }),
      });
    const beforeUnpaired = (await get("room")).room.messages.length;
    assert.equal((await retryUnpaired("Signup edited")).status, 200, "a stored finish retried with its reason answers with no runner paired");
    assert.equal((await retryUnpaired("")).status, 200, "a stored finish retried without its reason answers with no runner paired");
    assert.equal((await get("room")).room.messages.length, beforeUnpaired, "retries with no runner paired do not finish again");
    // A finish with no runner paired whose commit answer is lost answers with the room it wrote and the person's role.
    const unpairedFinish = uuid();
    dropAt = /commit/i;
    const lostCommit = await retryUnpaired("Unpaired finish", unpairedFinish);
    assert.ok(!dropAt, "the finish's commit answer was dropped");
    assert.equal(lostCommit.status, 200, "a finish whose commit answer was lost answers with what it wrote");
    const lostAnswer = await lostCommit.json();
    assert.equal(lostAnswer.role, "owner", "a finish whose commit answer was lost answers with the person's role");
    assert.ok(lostAnswer.room.messages.some((m: any) => m.text === "done: Unpaired finish"), "it answers with the room it wrote");
    // Its retry, whose write fails as it begins and before it reads the role, answers with it and that role too.
    dropAt = /begin/i;
    const failedRetry = await retryUnpaired("Unpaired finish", unpairedFinish);
    assert.ok(!dropAt, "the retry's write was dropped as it began");
    assert.equal(failedRetry.status, 200, "a retry whose write failed answers with the stored finish");
    assert.equal((await failedRetry.json()).role, "owner", "a retry whose write failed answers with the person's role");
    assert.equal((await retryUnpaired("Unpaired finish", unpairedFinish)).status, 200, "its retry answers with it");
    assert.equal((await get("room")).room.messages.filter((m: any) => m.text === "done: Unpaired finish").length, 1, "the lost-answer finish is recorded once");
    assert.ok(!logs.includes(rotated), "API and runner logs carry no rotated credential");
    assert.ok(![secret, rotated].some((s) => events.some((e) => e.includes(s))), "error events carry no credential");
    assert.ok(!logs.includes(secret), "API and runner logs carry no credential");
  },
);
/** Removes a test runner's state folder and the private exports folder on /dev/shm it names after that state. */
function removeState(dir: string, tenant: string, project: string) {
  const root = join(dir, "state", `${tenant}-${project}`);
  return Promise.all([
    rm(dir, { recursive: true, force: true }),
    rm(join("/dev/shm", "room-export-" + createHash("sha256").update(root).digest("hex").slice(0, 16)), { recursive: true, force: true }),
  ]);
}
/** Removes a room session's terminal, egress proxy and network, which outlive a failed test. */
function removeRoom(run: string) {
  try {
    execFileSync("docker", ["rm", "-f", "room-" + run, "room-" + run + "-egress"], { stdio: "ignore" });
    execFileSync("docker", ["network", "rm", "room-" + run], { stdio: "ignore" });
  } catch {}
}
function reviewEvidence(id: string) {
  const name = "room-" + id;
  const [container] = JSON.parse(
    execFileSync("docker", ["inspect", name], { encoding: "utf8" }),
  );
  assert.equal(container.Config.Tty, true);
  assert.equal(container.HostConfig.NetworkMode, name);
  const [network] = JSON.parse(execFileSync("docker", ["network", "inspect", name], { encoding: "utf8" }));
  assert.deepEqual([network.Internal, network.EnableIPv6], [true, false], "an internal network without IPv6");
  assert.equal(container.HostConfig.ReadonlyRootfs, true);
  assert.equal(container.HostConfig.PidsLimit, 96);
  assert.ok(container.HostConfig.Memory > 0);
  assert.ok(
    !container.Mounts.some(
      (m: any) =>
        m.Destination.includes("docker.sock") ||
        m.Destination === "/root" ||
        m.Destination === "/home",
    ),
  );
  return execFileSync("docker", ["exec", name, "cat", "/work/brief.txt"], {
    encoding: "utf8",
  });
}
async function verifyRoomPage(
  api: string,
  tenant: string,
  project: string,
  token: string,
  implement: string,
  review: string,
) {
  for (const html of await roomPages(api, tenant, project, token, 2))
    assert.ok(
      html.includes("Project room") &&
        html.includes(implement) &&
        html.includes(review),
      "refresh reattached both original terminals",
    );
  return reviewEvidence(review);
}
/** Renders the project room in the built web app (or a dev server without a build) once per refresh. */
/**
 * Presses a button of the room page as a browser without scripts does: posts its form's fields, the server action's
 * own hidden fields included, and returns where the action redirects.
 */
function cookieHeader(jar: Map<string, string>) {
  return [...jar].map(([name, value]) => name + "=" + value).join("; ");
}
/** Posts a room form as a browser without scripts does, keeping the cookies its answer sets or clears in jar. */
async function press(origin: string, url: string, jar: Map<string, string>, html: string, task: string, action: string, fields: Record<string, string> = {}, label?: string) {
  const form = [...html.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/g)]
    .map((m) => m[1]!)
    .find(
      (f) =>
        f.includes(`name="task" value="${task}"`) &&
        new RegExp(`<button(?=[^>]*name="action")(?=[^>]*value="${action}")[^>]*>${label ?? ""}`).test(f),
    );
  assert.ok(form, `the ${task} stage shows a ${action} button`);
  const data = new FormData();
  // Every named input the form renders, as a browser sends it; a field the test fills replaces what it shows.
  const unescape = (v: string) => v.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
  for (const [input] of form.matchAll(/<input\b[^>]*>/g)) {
    const name = input.match(/\bname="([^"]+)"/)?.[1];
    if (name && !/type="(checkbox|radio)"/.test(input)) data.append(unescape(name), unescape(input.match(/\bvalue="([^"]*)"/)?.[1] ?? ""));
  }
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  data.append("action", action);
  const res = await fetch(origin + url, { method: "POST", body: data, headers: { cookie: cookieHeader(jar) }, redirect: "manual" });
  for (const set of res.headers.getSetCookie()) {
    const [, name, value] = set.match(/^([^=]+)=([^;]*)/)!;
    if (!value || /max-age=0\b/i.test(set)) jar.delete(name!);
    else jar.set(name!, value);
  }
  assert.equal(res.status, 303, `pressing ${action} on ${task} redirects (sent ${[...data.keys()].join(", ")})`);
  return res.headers.get("location")!;
}
// Homepage links must take their accessible names from the numbered text, not an ARIA override.
function checkChapterLinks(html: string) {
  const chapters = html.replaceAll("<!-- -->", "").matchAll(/<a\b([^>]*\bclass="chapter"[^>]*)>([^<]*)<\/a>/g);
  const links = Array.from(chapters, ([, attrs, text]) => {
    assert.doesNotMatch(attrs, /\baria-label(?:ledby)?=/, text.trim());
    return [attrs.match(/href="([^"]+)"/)?.[1], text.trim()];
  });
  assert.deepEqual(links, [["#build", "01 / Build"], ["#tend", "02 / Tend"], ["#grow", "03 / Grow"]]);
}

async function roomPages(
  api: string,
  tenant: string,
  project: string,
  token: string,
  refreshes: number,
  webEnv: Record<string, string> = {},
  also?: (origin: string) => Promise<void>,
) {
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import next from 'next';import {createServer} from 'node:http';import {existsSync} from 'node:fs';const dev=!existsSync('.next/BUILD_ID');const app=next({dev,dir:'.',...(dev?{conf:{distDir:'.next/room-test'}}:{})});await app.prepare();const s=createServer(app.getRequestHandler());s.listen(0,'127.0.0.1',()=>console.log('ROOM_TEST_PORT='+s.address().port));`,
    ],
    {
      // Next resolves the imports of next.config.ts against the working folder.
      cwd: "apps/web",
      env: { ...process.env, ...webEnv, ROOM_API: api, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  try {
    const port = await new Promise<string>((ok, fail) => {
      let buf = "";
      const timer = setTimeout(
        () => fail(Error("Web console startup timeout")),
        20000,
      );
      child.stdout.on("data", (d) => {
        buf = (buf + d).slice(-4096);
        const m = buf.match(/ROOM_TEST_PORT=(\d+)/);
        if (m) {
          clearTimeout(timer);
          ok(m[1]!);
        }
      });
      child.once("exit", () => {
        clearTimeout(timer);
        fail(Error("Web console exited"));
      });
    });
    const pages: string[] = [];
    for (let refresh = 0; refresh < refreshes; refresh++) {
      const page = await fetch(
        `http://127.0.0.1:${port}/projects/${project}?tenant=${tenant}`,
        {
          headers: { cookie: `session=${token}` },
          signal: AbortSignal.timeout(20000),
        },
      );
      assert.equal(page.status, 200);
      pages.push(await page.text());
    }
    await also?.(`http://127.0.0.1:${port}`);
    return pages;
  } finally {
    child.kill();
  }
}
test("egress proxy: a model host name resolving to a local address is refused (PR-11)", async (t) => {
  const free = createServer().listen(0, "127.0.0.1");
  await once(free, "listening");
  const port = (free.address() as any).port;
  free.close();
  const proxy = spawn(process.execPath, ["apps/runner/src/egress.ts"], {
    env: { ...process.env, EGRESS_ALLOW: "localhost", EGRESS_PORT: String(port) },
    stdio: "ignore",
  });
  t.after(() => proxy.kill());
  let line = "";
  for (let i = 0; !line && i < 40; i++) {
    line = await new Promise<string>((ok) => {
      const s = connect(port, "127.0.0.1", () => s.write("CONNECT localhost:443 HTTP/1.1\r\nHost: localhost:443\r\n\r\n"));
      s.once("data", (d) => ok(String(d).split("\r\n")[0]!));
      s.on("error", () => ok(""));
    });
    if (!line) await wait(100);
  }
  assert.equal(line, "HTTP/1.1 403 Forbidden", "an allowed name that resolves to loopback is not dialed");
});
test("growth: private local visit, replay, threshold trace and ambiguous send", async (t) => {
  const { growSchema, revise } =
    await import("../../packages/grow/src/campaigns.ts");
  const { publishDue } = await import("../../apps/worker/src/jobs.ts");
  const databaseUrl = await freshDatabase(t),
    db = postgres(databaseUrl);
  t.after(() => db.end());
  await db.unsafe(
    await readFile("packages/db/migrations/001_core.sql", "utf8"),
  );
  await growSchema(db);
  const tenant = uuid(),
    project = uuid(),
    id = uuid(),
    release = uuid(),
    change = uuid(),
    at = new Date().toISOString(),
    url = "https://release.example.test/signup",
    destination = "https://private.example.test",
    scope = { tenant, project, destination, account: "17" };
  await db`insert into tenants values(${tenant})`;
  await db`insert into projects(tenant_id,id,name) values(${tenant},${project},'growth-test')`;
  const c: import("../../packages/grow/src/campaigns.ts").Campaign = {
    ...scope,
    id,
    release,
    change,
    link: "https://test.example.test/visit/" + id,
    audit: {
      url,
      at,
      scope: "local fixture",
      sample: 1,
      status: 200,
      title: "Signup",
      description: null,
      canonical: null,
      robots: { url, status: 404, meta: null, header: null },
      sitemap: { url, status: 404, listed: null },
    },
    brief: "Explain signup",
    drafts: [{ version: 1, text: "Signup", media: [], author: "editor" }],
    state: "draft",
    visits: null,
  };
  const approval = {
    op: "approve" as const,
    id,
    version: 1,
    when: new Date(Date.now() + 30000).toISOString(),
    zone: "UTC",
  };
  assert.throws(() => revise(c, approval, "editor"));
  assert.throws(() => revise(c, { ...approval, version: 2 }, "reviewer"));
  revise(c, approval, "reviewer");
  c.approval!.when = at;
  const seed = async (value: typeof c) =>
    db`insert into grow_campaigns values(${value.id},${tenant},${project},${value.release},${db.json(JSON.parse(JSON.stringify(value)))})`;
  await seed(c);
  let sends = 0;
  const fixture = {
    async send() {
      sends++;
      return { id: "fixture", url: destination + "/fixture", at, version: 1 };
    },
  };
  await Promise.all([
    publishDue(db, scope, fixture),
    publishDue(db, scope, fixture),
  ]);
  assert.equal(sends, 1);
  const origin = "https://local.example.test",
    api = spawn(process.execPath, ["apps/api/src/projects.ts"], {
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        OIDC_JWKS: origin,
        PORT: "0",
        PUBLIC_ORIGIN: origin,
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
  t.after(() => api.kill());
  const [port] = await Promise.race([
    once(api.stdout, "data"),
    once(api, "exit").then(() => {
      throw Error("growth API exited");
    }),
  ]);
  const visit = `http://127.0.0.1:${Number(port)}/visit/${id}`;
  const snapshot = async (key = id) =>
    (await db`select data from grow_campaigns where id=${key}`)[0].data;
  assert.equal(
    (await fetch(visit, { headers: { "sec-gpc": "1" }, redirect: "manual" }))
      .status,
    303,
  );
  assert.equal((await snapshot()).visits, null);
  for (let i = 0; i < 3; i++) {
    const page = await fetch(visit);
    assert.equal(page.status, 200);
    const action = (await page.text())
      .match(/action="([^"]+)"/)![1]
      .replaceAll("&amp;", "&");
    for (let replay = 0; replay < 2; replay++) {
      const r = await fetch(visit + action, {
        method: "POST",
        headers: { origin },
        redirect: "manual",
      });
      assert.equal(r.status, 303);
      assert.equal(r.headers.get("location"), url);
    }
  }
  const result = await snapshot();
  assert.equal(result.visits, 3);
  assert.equal(result.proposal.state, "proposed");
  assert.equal(result.proposal.release, release);
  assert.equal(result.proposal.change, change);
  assert.equal(result.proposal.evidence, result.receipt.url);
  const ambiguous = { ...c, id: uuid(), release: uuid() };
  await seed(ambiguous);
  await publishDue(db, scope, {
    async send() {
      throw Error("No response");
    },
  });
  await publishDue(db, scope, fixture);
  assert.equal(sends, 1);
  assert.equal((await snapshot(ambiguous.id)).state, "reconciliation");
});
test("Mastodon contract: exact reviewed version, private visibility and release link (no network)", async (t) => {
  const { mastodon } = await import("../../packages/grow/src/campaigns.ts");
  const base = "https://private.example.test",
    release = uuid(),
    id = uuid(),
    link = "https://release.example.test/visit/" + id,
    at = new Date().toISOString();
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, options: RequestInit) => {
      calls.push(input);
      assert.equal(options.redirect, "error");
      if (input.endsWith("verify_credentials"))
        return Response.json({ id: "17", locked: true });
      assert.equal(input, base + "/api/v1/statuses");
      const body = JSON.parse(String(options.body));
      assert.equal(body.visibility, "private");
      assert.ok(body.status.includes(release) && body.status.includes(link));
      assert.equal(new Headers(options.headers).get("idempotency-key"), id);
      return Response.json({
        id: "19",
        url: base + "/post/19",
        created_at: at,
        account: { id: "17" },
        visibility: "private",
      });
    },
  );
  const campaign: import("../../packages/grow/src/campaigns.ts").Campaign = {
    id,
    release,
    link,
    tenant: uuid(),
    project: uuid(),
    change: uuid(),
    brief: "Fixture",
    visits: null,
    audit: {
      url: link,
      at,
      scope: "fixture",
      sample: 1,
      status: 200,
      title: "Release",
      description: null,
      canonical: null,
      robots: { url: link, status: 404, meta: null, header: null },
      sitemap: { url: link, status: 404, listed: null },
    },
    destination: base,
    account: "17",
    state: "reconciliation",
    approval: { version: 2, reviewer: "reviewer", when: at, zone: "UTC" },
    drafts: [{ version: 2, author: "editor", text: "Reviewed", media: [] }],
  };
  assert.deepEqual(await mastodon(base, "17", "fixture").send(campaign), {
    id: "19",
    url: base + "/post/19",
    at,
    version: 2,
  });
  assert.equal(calls.length, 2);
});
// The local stack the front door and live-release tests share: fresh database, API, stand-in identity and Mastodon, preview service.
async function loopStack(t: import('node:test').TestContext, config: Record<string,string> = {}) {
  const database = await freshDatabase(t), db = postgres(database);
  t.after(() => db.end());
  await db.unsafe(await readFile('packages/db/migrations/001_core.sql','utf8'));
  const tenant=uuid(), project=uuid(), other=uuid();
  await db`insert into tenants values(${tenant})`;
  for(const id of [project,other]) {
    await db`insert into projects(tenant_id,id,name) values(${tenant},${id},${id})`;
    await db`insert into memberships values(${tenant},${id},'owner','owner'),(${tenant},${id},'reviewer','reviewer')`;
  }
  await db`insert into memberships values(${tenant},${project},'operator','operator'),(${tenant},${other},'foreign','owner')`;
  const {publicKey, privateKey}=await generateKeyPair('RS256'), jwk=await exportJWK(publicKey);
  const posts:{key:string|undefined; body:any}[]=[];
  const listen=async(s:ReturnType<typeof createServer>)=>{
    s.listen(0,'127.0.0.1'); await once(s,'listening'); t.after(()=>s.close());
    return 'http://127.0.0.1:'+(s.address() as {port:number}).port;
  };
  const stub=await listen(createServer(async(req,res)=>{
    if(req.url==='/keys') return void res.end(JSON.stringify({keys:[{...jwk,kid:'loop',alg:'RS256'}]}));
    if(req.headers.authorization!=='Bearer local-provider-stub') return void res.writeHead(401).end();
    if(req.url==='/api/v1/accounts/verify_credentials') return void res.end(JSON.stringify({id:'17',locked:true}));
    if(req.method!=='POST' || req.url!=='/api/v1/statuses') return void res.writeHead(404).end();
    let raw=''; for await(const part of req) raw+=part;
    posts.push({key:String(req.headers['idempotency-key']),body:JSON.parse(raw)});
    res.end(JSON.stringify({id:'stub-1',account:{id:'17'},visibility:'private',url:stub+'/stub-1',created_at:new Date().toISOString()}));
  }));
  const token=(actor:string)=>new SignJWT({}).setProtectedHeader({alg:'RS256',kid:'loop'}).setSubject(actor).setIssuer(stub).setAudience('project-api').setExpirationTime('5m').sign(privateKey);
  const owner=await token('owner'), reviewer=await token('reviewer');
  const operator = await token('operator'), foreignOwner = await token('foreign');
  const {previewService}=await import('../../apps/worker/src/jobs.ts');
  const preview=await listen(previewService()), reservation=createServer(), base=await listen(reservation);
  await new Promise<void>(resolve=>reservation.close(()=>resolve()));
  const secret=uuid()+uuid();
  const env={...process.env,...config,DATABASE_URL:database,PORT:new URL(base).port,PUBLIC_ORIGIN:base,OIDC_ISSUER:stub,OIDC_JWKS:stub+'/keys',TEND_PREVIEW_ORIGIN:preview,TEND_TENANT:tenant,TEND_PROJECT:project,TEND_INSTALLATION_ID:'11',TEND_REPOSITORY_ID:'12',TEND_CHECK_APP:'13',TEND_CHECK_NAME:'checks',TEND_WEBHOOK_SECRET:secret,GROW_LOCAL_STUB_ORIGIN:stub,GROW_TENANT:tenant,GROW_PROJECT:project,GROW_TEST_ACCOUNT:'17',GROW_ENABLE_PRIVATE_PUBLICATION:'yes'};
  const start=(path:string,extra={})=>{const child=spawn(process.execPath,[path],{env:{...env,...extra},stdio:['ignore','pipe','inherit']});workersByTest.get(t)!.add(child);return child};
  const api=start('apps/api/src/projects.ts'); await once(api.stdout,'data');
  const request=(route:string,data?:unknown, actor=owner,id=project)=>fetch(`${base}/projects/${tenant}/${id}/${route}`,{method:data?'POST':'GET',headers:{authorization:'Bearer '+actor},body:data?JSON.stringify(data):undefined});
  const ok=async(route:string,data?:unknown,actor=owner,id=project)=>{const r=await request(route,data,actor,id);assert.equal(r.status,200,route);return r.json()};
  const hook=async(type:string,entity:object)=>{const raw=JSON.stringify({installation:{id:11},repository:{id:12},[type]:entity});const r=await fetch(base+'/hooks/github',{method:'POST',headers:{'x-github-event':type,'x-github-delivery':uuid(),'x-hub-signature-256':'sha256='+createHmac('sha256',secret).update(raw).digest('hex')},body:raw});assert.equal(r.status,200)};
  const until=async<T>(probe:()=>Promise<T|undefined>)=>{for(let i=0;i<60;i++){const value=await probe();if(value!==undefined)return value;await wait(100)} throw Error('Timed out waiting for worker')};
  return {db,database,tenant,project,other,owner,reviewer,operator,foreignOwner,token,privateKey,secret,stub,posts,preview,base,request,ok,start,hook,until};
}

test('front door: a delivered change and published preview lead to one next change', {timeout:30000}, async t => {
  const {db,tenant,project,other,owner,reviewer,operator,foreignOwner,stub,posts,preview,base,request,ok,start,hook,until}=await loopStack(t);
  const command={type:'change.create',id:uuid(),title:'Faster signup'};
  const event=await ok('commands',command), foreign=await ok('commands',{...command,id:uuid()},owner,other);
  assert.deepEqual(await ok('commands',command),event);
  await ok('tend',{op:'connect',installation:11,repository:12});
  const sha='a'.repeat(40), now=new Date().toISOString();
  await hook('pull_request',{number:7,title:command.title,state:'open',updated_at:now,head:{sha}});
  await hook('check_run',{id:8,name:'checks',app:{id:13},head_sha:sha,status:'completed',conclusion:'success',started_at:now,completed_at:now});
  const promotion={op:'approve',kind:'promote',template:'signup',version:(await ok('tend')).version,change:'pulls/7',projectChange:event.subjectId};
  assert.equal((await request('tend',promotion)).status,409);
  start('apps/worker/src/jobs.ts');
  await until(async()=>{const [r]=await db`select count(*)::int as n from receipts where event_id in (${event.id},${foreign.id})`;return r.n===2?true:undefined});
  assert.equal((await request('tend',{...promotion,projectChange:foreign.subjectId})).status,409);
  const {approval}=await ok('tend',promotion), execute={op:'execute',id:approval.id};
  const deployed=await ok('tend',execute);assert.equal(deployed.active.projectChange,event.subjectId);assert.equal(deployed.observation.status,200);
  assert.equal((await request('tend',execute)).status,409);
  assert.equal(await (await request('tend/preview')).text(),'Signup is ready.\n');
  const brief=await ok('grow',{op:'brief'});assert.equal((await ok('grow',{op:'brief'})).id,brief.id);
  const draft={op:'draft',id:brief.id,version:1,text:'Reviewed signup announcement',media:[]};
  assert.equal((await request('grow',draft,owner,other)).status,404);await ok('grow',draft);
  assert.equal((await request('grow',{op:'share',id:brief.id})).status,409,'a receipt needs a published post');
  const schedule={op:'approve',id:brief.id,version:2,zone:'UTC',when:new Date(Date.now()+800).toISOString()};
  assert.equal((await request('grow',schedule)).status,409);await ok('grow',schedule,reviewer);
  assert.equal((await request('grow',schedule,reviewer)).status,409);
  for(let i=0;i<2;i++) start('apps/worker/src/jobs.ts',{GROW_WORKER_ONLY:'1'});
  await until(async()=>{const [c]=await ok('grow');return c.state==='published'?true:undefined});
  assert.deepEqual(posts,[{key:brief.id,body:{status:`${draft.text}\nRelease ${brief.release}\n${brief.link}`,visibility:'private',media_ids:[]}}]);
  for(let i=0;i<3;i++){
    const html=await (await fetch(brief.link)).text(), action=html.match(/action="([^"]+)"/)![1].replaceAll('&amp;','&');
    for(let n=0;n<2;n++){const r=await fetch(brief.link+action,{method:'POST',headers:{origin:base},redirect:'manual'});assert.equal(r.status,303);assert.equal(r.headers.get('location'),preview+'/preview/'+deployed.active.digest)}
  }
  const [campaign]=await ok('grow');assert.equal(campaign.visits,3);
  const route='proposals/'+campaign.proposal.id, trace=await ok(route);
  assert.equal(trace.task.state,'proposed');assert.equal(trace.task.evidence,stub+'/stub-1');assert.equal(trace.task.release,brief.release);assert.equal(trace.task.change,event.subjectId);
  assert.deepEqual(trace.source,{change:'pulls/7',sha,digest:deployed.active.digest});assert.deepEqual(trace.event,event);assert.equal(trace.title,command.title);
  assert.equal(posts.length,1);

  // PR-10: the proposal starts one change even when two permitted writers submit it.
  const proposal = campaign.proposal.id;
  const nextCommand = { type: 'change.create', id: proposal, title: 'Clarify signup confirmation', origin: { proposal } };
  assert.equal((await request('commands', command, reviewer)).status, 403);
  assert.equal((await request('commands', nextCommand, reviewer)).status, 403);
  assert.equal((await request('commands', nextCommand, foreignOwner, other)).status, 404);
  const [next, replay] = await Promise.all([
    ok('commands', nextCommand),
    ok('commands', nextCommand, operator),
  ]);
  assert.deepEqual(replay, next);
  assert.equal(next.version, 1);
  assert.equal(next.causationId, proposal);
  const linked = await ok(route, undefined, reviewer);
  assert.deepEqual(linked, { ...trace, nextChange: next.subjectId });
  const { id: nextId, title: nextTitle, origin } = await ok('changes/' + next.subjectId, undefined, reviewer);
  assert.deepEqual({ nextId, nextTitle, origin }, { nextId: next.subjectId, nextTitle: nextCommand.title, origin: { proposal } });
  const changes = await ok('changes');
  assert.deepEqual(changes.map((change: {id: string}) => change.id), [next.subjectId, event.subjectId]);
  assert.equal(changes[1].delivered, true);
  for (const hidden of [route, 'changes/' + event.subjectId, 'changes/' + next.subjectId]) {
    assert.equal((await request(hidden, undefined, foreignOwner, other)).status, 404);
  }

  // PR-10: a fresh project room must connect the saved follow-up to the feedback and original release.
  const [room] = await roomPages(base, tenant, project, owner, 1);
  assert.ok(room.includes(`href="#${proposal}">Source proposal</a>`), 'Build links back to Grow');
  const feedback = room.replaceAll("<!-- -->", "").split(`<aside id="${proposal}">`)[1]?.split('</aside>')[0];
  assert.ok(feedback?.includes(`href="#change-${event.subjectId}">Original change: ${command.title}</a>`));
  assert.ok(feedback?.includes(`href="#change-${next.subjectId}">${nextCommand.title}</a>`));
  assert.ok(!feedback?.includes('Start as next change'), 'a started proposal cannot be started again');

  // Ship receipts, from the owner-approved plan's acceptance example: publish, view signed out, revoke.
  const share={op:'share',id:campaign.id}, unshare={op:'unshare',id:campaign.id};
  assert.equal((await request('grow',share,reviewer)).status,403);
  assert.equal((await request('grow',share,owner,other)).status,404);
  const link=(await ok('grow',share)).share.url as string;
  assert.equal((await request('grow',share)).status,409);
  assert.match(link,new RegExp('^'+base+'/r/[A-Za-z0-9_-]{32}$'));
  const page=await fetch(link);assert.equal(page.status,200);
  const html=await page.text();
  for(const fact of [command.title,sha,deployed.active.digest,'Healthy · HTTP 200',stub+'/stub-1','3 consented visits in 7 days',campaign.proposal.note,'1 of 1 passed','Sample']) assert.ok(html.includes(fact),fact);
  for(const hidden of [tenant,project,other,event.subjectId,'owner','reviewer']) assert.ok(!html.includes(hidden) && !link.includes(hidden),hidden);
  const image=await fetch(link+'/image.png');assert.equal(image.headers.get('content-type'),'image/png');
  assert.deepEqual([...Buffer.from(await image.arrayBuffer()).subarray(0,8)],[137,80,78,71,13,10,26,10]);
  assert.equal((await request('grow',unshare,reviewer)).status,403);
  assert.equal((await request('grow',unshare,owner,other)).status,404);
  const revoked=await ok('grow',unshare);assert.equal(revoked.share,undefined);
  assert.equal((await fetch(link)).status,404);assert.equal((await fetch(link+'/image.png')).status,404);
  assert.equal((await request('grow',unshare)).status,409);
  const again=(await ok('grow',share)).share.url;assert.notEqual(again,link);assert.equal((await fetch(link)).status,404);assert.equal((await fetch(again)).status,200);
  assert.deepEqual((await ok('grow')).at(0).shareLog.map((e:{actor:string;action:string})=>[e.actor,e.action]),[['owner','published'],['owner','revoked'],['owner','published']]);
});

// PR-13 acceptance (SHIP-17 part 1): a separate link origin and a public listener that answers only three paths.
test('public listener: link origin for visits and receipts, three paths only, sign-in kept', {timeout:30000}, async t => {
  const reserved=createServer().listen(0,'127.0.0.1');await once(reserved,'listening');
  const doorPort=(reserved.address() as {port:number}).port, door='http://127.0.0.1:'+doorPort;
  await new Promise<void>(resolve=>reserved.close(()=>resolve()));
  // Stand-in token endpoint for the code exchange; it records what the API sent.
  let issue=async()=>'', exchanged:URLSearchParams|undefined;
  const tokens=createServer(async(req,res)=>{let raw='';for await(const part of req) raw+=part;exchanged=new URLSearchParams(raw);res.end(JSON.stringify({access_token:await issue()}))}).listen(0,'127.0.0.1');
  await once(tokens,'listening');t.after(()=>tokens.close());
  const authorize='https://identity.example.test/auth';
  const {tenant,project,owner,reviewer,token,secret,preview,base,request,ok,start,until}=await loopStack(t,{PUBLIC_LINK_ORIGIN:door,PUBLIC_LISTEN_PORT:String(doorPort),OIDC_AUTHORIZE:authorize,OIDC_TOKEN:'http://127.0.0.1:'+(tokens.address() as {port:number}).port+'/token'});
  issue=()=>token('owner');

  // GitHub deliveries reach Tend through the public listener.
  const deliver=(type:string,entity:object)=>{const raw=JSON.stringify({installation:{id:11},repository:{id:12},[type]:entity});return fetch(door+'/hooks/github',{method:'POST',headers:{'x-github-event':type,'x-github-delivery':uuid(),'x-hub-signature-256':'sha256='+createHmac('sha256',secret).update(raw).digest('hex')},body:raw})};
  await ok('tend',{op:'connect',installation:11,repository:12});
  const sha='f'.repeat(40), now=new Date().toISOString();
  assert.equal((await deliver('pull_request',{number:9,title:'Public paths',state:'open',updated_at:now,head:{sha}})).status,200);
  assert.equal((await deliver('check_run',{id:10,name:'checks',app:{id:13},head_sha:sha,status:'completed',conclusion:'success',started_at:now,completed_at:now})).status,200);
  assert.equal((await ok('tend')).sources.length,2,'both deliveries were recorded');
  start('apps/worker/src/jobs.ts');
  const {approval}=await ok('tend',{op:'approve',kind:'promote',template:'signup',version:(await ok('tend')).version,change:'pulls/9'});
  const deployed=await ok('tend',{op:'execute',id:approval.id});

  // The campaign link is built on the link origin, and only a consent sent from there counts.
  const brief=await ok('grow',{op:'brief'});
  assert.match(brief.link,new RegExp('^'+door+'/visit/'+brief.id+'$'));
  await ok('grow',{op:'draft',id:brief.id,version:1,text:'Public paths announcement',media:[]});
  await ok('grow',{op:'approve',id:brief.id,version:2,zone:'UTC',when:new Date(Date.now()+500).toISOString()},reviewer);
  start('apps/worker/src/jobs.ts',{GROW_WORKER_ONLY:'1'});
  await until(async()=>{const [c]=await ok('grow');return c.state==='published'?true:undefined});
  const form=await fetch(brief.link);assert.equal(form.status,200);
  const action=(await form.text()).match(/action="([^"]+)"/)![1].replaceAll('&amp;','&');
  assert.equal((await fetch(brief.link+action,{method:'POST',headers:{origin:base},redirect:'manual'})).status,403,'a consent from the sign-in origin is refused');
  assert.equal((await ok('grow'))[0].visits,null);
  const counted=await fetch(brief.link+action,{method:'POST',headers:{origin:door},redirect:'manual'});
  assert.equal(counted.status,303);assert.equal(counted.headers.get('location'),preview+'/preview/'+deployed.active.digest);
  assert.equal((await ok('grow'))[0].visits,1);

  // The receipt URL is built on the link origin and served by the public listener.
  const link=(await ok('grow',{op:'share',id:brief.id})).share.url as string;
  assert.match(link,new RegExp('^'+door+'/r/[A-Za-z0-9_-]{32}$'));
  const page=await fetch(link);assert.equal(page.status,200);assert.ok((await page.text()).includes(link+'/image.png'));
  assert.equal((await fetch(link+'/image.png')).headers.get('content-type'),'image/png');

  // Everything else on the public listener is not found, even with a valid token.
  const refused=[['GET','/login'],['GET','/callback?state=x&code=y'],['GET','/readyz'],[`GET`,`/projects/${tenant}/${project}/grow`],[`POST`,`/projects/${tenant}/${project}/commands`],['POST','/hooks/entitlements'],['GET','/hooks/github'],['PUT','/visit/'+brief.id],['POST',new URL(link).pathname],['GET','/.well-known/assetlinks.json'],['GET','/phone'],['GET','/']] as const;
  for(const [method,path] of refused){
    const r=await fetch(door+path,{method,headers:{authorization:'Bearer '+owner,origin:door},body:method==='GET'?undefined:'{}',redirect:'manual'});
    assert.equal(r.status,404,method+' '+path);
  }

  // Sign-in stays on PUBLIC_ORIGIN: the redirect URI, cookies and the room's Origin check use it.
  const login=await fetch(base+'/login',{redirect:'manual'});assert.equal(login.status,302);
  const sent=new URL(login.headers.get('location')!);
  assert.equal(sent.origin+sent.pathname,authorize);assert.equal(sent.searchParams.get('redirect_uri'),base+'/callback');
  const state=sent.searchParams.get('state')!;
  const callback=await fetch(`${base}/callback?state=${state}&code=local-code`,{headers:{cookie:'state='+state}});
  assert.equal(callback.status,200);assert.deepEqual(await callback.json(),{actor:'owner'});
  assert.equal(exchanged?.get('redirect_uri'),base+'/callback');
  const session=callback.headers.getSetCookie().find(c=>c.startsWith('session='))!.split(';')[0];
  const room=(origin:string)=>fetch(`${base}/projects/${tenant}/${project}/grow`,{method:'POST',headers:{cookie:session,origin},body:JSON.stringify({op:'brief'})});
  assert.equal((await room(door)).status,403,'the room refuses the link origin');
  assert.equal((await room(base)).status,200,'the signed-in session works from the sign-in origin');
});

// A stand-in DNS server for the release URL checks: answers A, AAAA (as 32 hex digits) and TXT questions from a fixed zone, NXDOMAIN otherwise.
async function dnsStandIn(t: import('node:test').TestContext, zone: Record<string,{a?:string;aaaa?:string;txt?:string;delayMs?:number}>) {
  const socket=createSocket('udp4');
  socket.on('message',(q,from)=>{
    let at=12;const labels:string[]=[];
    while(q[at]){labels.push(q.toString('latin1',at+1,at+1+q[at]!));at+=q[at]!+1}
    const type=q.readUInt16BE(at+1), question=q.subarray(12,at+5), entry=zone[labels.join('.').toLowerCase()];
    const data=type===1&&entry?.a?Buffer.from(entry.a.split('.').map(Number)):type===28&&entry?.aaaa?Buffer.from(entry.aaaa,'hex'):type===16&&entry?.txt?Buffer.concat([Buffer.from([entry.txt.length]),Buffer.from(entry.txt)]):undefined;
    const header=Buffer.alloc(12);header.writeUInt16BE(q.readUInt16BE(0),0);header.writeUInt16BE(entry?0x8180:0x8183,2);header.writeUInt16BE(1,4);header.writeUInt16BE(data?1:0,6);
    const answer=data?Buffer.concat([Buffer.from([0xc0,12]),Buffer.from([0,type,0,1,0,0,0,30]),Buffer.from([data.length>>8,data.length&255]),data]):Buffer.alloc(0);
    setTimeout(()=>socket.send(Buffer.concat([header,question,answer]),from.port,from.address),entry?.delayMs??0);
  });
  socket.bind(0,'127.0.0.1');await once(socket,'listening');t.after(()=>socket.close());
  return '127.0.0.1:'+socket.address().port;
}

// PR-12 acceptance (SHIP-13 piece 3): Tend observes a live release by its commit and never deploys it.
test('live release: proof-checked URL, worker probe by commit, Live receipt and mismatch incident', {timeout:60000}, async t => {
  const served={sha:'',hosts:[] as string[]};
  const site=createServer((req,res)=>{served.hosts.push(String(req.headers.host));res.writeHead(200,{'x-release-sha':served.sha}).end('Signup is ready.\n')}).listen(0,'127.0.0.1');
  await once(site,'listening');t.after(()=>site.close());
  const zone:Record<string,{a?:string;aaaa?:string;txt?:string;delayMs?:number}>={};
  const dns=await dnsStandIn(t,zone);
  const {db,tenant,project,other,reviewer,operator,token,request,ok,start,hook,until,base}=await loopStack(t,{TEND_DNS_SERVER:dns,TEND_LIVE_STUB_ORIGIN:'http://127.0.0.1:'+(site.address() as {port:number}).port,TEND_LIVE_WINDOW_SECONDS:'3'});
  const txt=`project=${tenant}/${project}`, publicAddress='93.184.215.14';
  Object.assign(zone,{'live.shipgro.test':{a:publicAddress},'_shipgro.live.shipgro.test':{txt},'noproof.shipgro.test':{a:publicAddress},'private.shipgro.test':{a:'10.0.0.7'},'_shipgro.private.shipgro.test':{txt},'dual.shipgro.test':{a:publicAddress,aaaa:'fd000000000000000000000000000007'},'_shipgro.dual.shipgro.test':{txt},'docs6.shipgro.test':{a:publicAddress,aaaa:'3fff0000000000000000000000000007'},'_shipgro.docs6.shipgro.test':{txt},'foreign.shipgro.test':{a:publicAddress},'_shipgro.foreign.shipgro.test':{txt:`project=${tenant}/${other}`}});
  await db`insert into memberships values(${tenant},${other},'outsider','owner'),(${tenant},${project},'viewer','viewer')`;
  const outsider=await token('outsider'), viewer=await token('viewer');
  await ok('tend',{op:'connect',installation:11,repository:12});
  const sha='c'.repeat(40), now=new Date().toISOString();
  await hook('pull_request',{number:7,title:'Faster signup',state:'open',updated_at:now,head:{sha}});
  await hook('check_run',{id:8,name:'checks',app:{id:13},head_sha:sha,status:'completed',conclusion:'success',started_at:now,completed_at:now});
  start('apps/worker/src/jobs.ts');

  const url='https://live.shipgro.test/';
  for(const refused of ['https://noproof.shipgro.test/','https://private.shipgro.test/','https://dual.shipgro.test/','https://docs6.shipgro.test/','https://foreign.shipgro.test/','https://93.184.215.14/','http://live.shipgro.test/','https://live.shipgro.test:8443/','https://live.shipgro.test/?q=1'])
    assert.equal((await request('tend',{op:'target',url:refused})).status,422,refused);
  assert.equal((await request('tend',{op:'target',url},reviewer)).status,403);
  assert.equal((await request('tend',{op:'target',url},outsider)).status,404);
  assert.equal((await ok('tend')).target,undefined,'no refused URL is stored');
  const promote=async()=>({op:'approve',kind:'promote',template:'signup',version:(await ok('tend')).version,change:'pulls/7',live:true});
  assert.equal((await request('tend',await promote())).status,409,'live mode needs a release URL');
  assert.equal((await ok('tend',{op:'target',url})).target.url,url);

  // Match: execute returns before any observation; the worker records healthy and live from the header.
  // The site serves no commit until the pending-state checks are done, so a warm worker cannot finish early.
  const {approval}=await ok('tend',await promote());assert.equal(approval.action.target,url);
  const observing=await ok('tend',{op:'execute',id:approval.id});
  assert.equal(observing.observation,undefined);assert.equal(observing.observing.url,url);
  assert.equal((await request('grow',{op:'brief'})).status,409,'no campaign while the release is under observation');
  served.sha=sha;
  const healthy=await until(async()=>{const s=await ok('tend');return s.observation?s:undefined});
  assert.equal(healthy.incident,false);
  assert.deepEqual({status:healthy.observation.status,sha:healthy.observation.sha,environment:healthy.observation.environment,url:healthy.observation.url},{status:200,sha,environment:'live',url});
  assert.ok(served.hosts.includes('live.shipgro.test'));

  const brief=await ok('grow',{op:'brief'});
  await ok('grow',{op:'draft',id:brief.id,version:1,text:'Live signup announcement',media:[]});
  await ok('grow',{op:'approve',id:brief.id,version:2,zone:'UTC',when:new Date(Date.now()+800).toISOString()},reviewer);
  start('apps/worker/src/jobs.ts',{GROW_WORKER_ONLY:'1'});
  await until(async()=>{const [c]=await ok('grow');return c.state==='published'?true:undefined});
  const link=(await ok('grow',{op:'share',id:brief.id})).share.url as string;
  const html=await (await fetch(link)).text();
  assert.ok(html.includes('Live: Tend observed this commit on the live release'));assert.ok(!html.includes('Sample'));
  assert.ok(html.includes(sha));
  const image=await fetch(link+'/image.png');assert.equal(image.headers.get('content-type'),'image/png');

  // Mismatch: the same release promoted live again while the site serves another commit.
  await ok('grow',{op:'unshare',id:brief.id});
  served.sha='d'.repeat(40);
  const again=await ok('tend',await promote());
  await ok('tend',{op:'execute',id:again.approval.id});
  const incident=await until(async()=>{const s=await ok('tend');return s.observation?s:undefined});
  assert.equal(incident.incident,true);
  assert.deepEqual({status:incident.observation.status,sha:incident.observation.sha,environment:incident.observation.environment},{status:200,sha:'d'.repeat(40),environment:'live'});
  assert.match(incident.timeline.at(-1).message,/incident opened/);
  assert.equal((await request('grow',{op:'share',id:brief.id})).status,409,'no receipt for a mismatched release');

  // OR-2: Propose a fix starts one Build change from the open incident, carrying Tend's evidence, and runs nothing.
  const fix={type:'change.create',id:incident.incidentId,title:'Fix the live commit mismatch',origin:{incident:incident.incidentId,digest:incident.active.digest,sha}};
  assert.equal((await request('commands',fix,viewer)).status,403);
  assert.equal((await request('commands',fix,reviewer)).status,403);
  assert.equal((await request('commands',{...fix,origin:{...fix.origin,sha:'e'.repeat(40)}})).status,409,'only the incident release');
  const closed=uuid();
  assert.equal((await request('commands',{...fix,id:closed,origin:{...fix.origin,incident:closed}})).status,409,'only the open incident');
  assert.equal((await request('commands',{...fix,id:uuid()})).status,400,'the command id is the incident id');
  const proposed=await ok('commands',fix);
  assert.equal((await ok('commands',fix)).subjectId,proposed.subjectId,'a second press returns the same change');
  assert.equal((await ok('commands',{...fix,title:'Another title'},operator)).subjectId,proposed.subjectId,'so does another operator');
  const fixChange=await ok('changes/'+proposed.subjectId,undefined,viewer);
  assert.deepEqual([fixChange.title,fixChange.origin],[fix.title,fix.origin]);
  for(const fact of [incident.incidentId,'live '+url,'HTTP 200','X-Release-Sha '+'d'.repeat(40),'approved commit '+sha,'Failing check runs: none on this commit','incident opened'])
    assert.ok(fixChange.brief.includes(fact),fact);
  const proposedTend=await ok('tend');
  assert.equal(proposedTend.timeline.at(-1).message,`Fix proposed for incident ${incident.incidentId}: change ${proposed.subjectId} "${fix.title}"`);
  assert.deepEqual([proposedTend.version,proposedTend.incident,proposedTend.active,proposedTend.observing],[incident.version,true,incident.active,undefined],'the proposal changes no release decision');
  assert.deepEqual((await ok('ship')).filter((p:{change:string})=>p.change===proposed.subjectId),[],'nothing is pushed');

  // A merge on GitHub makes a new commit: once GitHub reports it for the approved head, the same answer is the release.
  await hook('pull_request',{number:7,title:'Faster signup',state:'closed',updated_at:new Date(Date.now()+1000).toISOString(),merged_at:new Date().toISOString(),merge_commit_sha:'d'.repeat(40),head:{sha}});
  const landing=await ok('tend',await promote());await ok('tend',{op:'execute',id:landing.approval.id});
  const landed=await until(async()=>{const s=await ok('tend');return s.observation?s:undefined});
  assert.deepEqual([landed.incident,landed.active.sha,landed.observation.sha],[false,sha,'d'.repeat(40)]);
  assert.match(landed.timeline.at(-1).message,/merge of c{40}\) healthy/);
  const [room]=await roomPages(base,tenant,project,await token('owner'),1);
  assert.ok(room.includes('Commit matched')&&room.includes('Merge of the approved commit')&&!room.includes('Wrong commit'),'the room says the page served the merge');
  const mergedReceipt=await (await fetch((await ok('grow',{op:'share',id:brief.id})).share.url)).text();
  assert.ok(mergedReceipt.includes('this commit, as merged, on the live release')&&mergedReceipt.includes(sha)&&mergedReceipt.includes('d'.repeat(40)),'the receipt names both commits');
  await ok('grow',{op:'unshare',id:brief.id});
  // Any commit that is not that merge still opens an incident.
  served.sha='e'.repeat(40);
  const later=await ok('tend',await promote());await ok('tend',{op:'execute',id:later.approval.id});
  const drifted=await until(async()=>{const s=await ok('tend');return s.observation?s:undefined});
  assert.deepEqual([drifted.incident,drifted.observation.sha],[true,'e'.repeat(40)]);

  // Revalidation: the accepted domain now resolves to a private address, so the worker connects nowhere.
  zone['live.shipgro.test']={a:'10.0.0.8'};served.hosts.length=0;served.sha=sha;
  const refusedRun=await ok('tend',await promote());await ok('tend',{op:'execute',id:refusedRun.approval.id});
  const refused=await until(async()=>{const s=await ok('tend');return s.observation?s:undefined});
  assert.deepEqual([refused.incident,refused.observation.status,served.hosts],[true,0,[]]);
  assert.match(refused.timeline.at(-1).message,/Unsafe address/);
  // Recovery stays on the local preview: retry re-probes the active release there, with no live environment.
  const retry=await ok('tend',{op:'approve',kind:'retry',version:refused.version});
  assert.equal(retry.approval.action.target,undefined);
  const retried=await ok('tend',{op:'execute',id:retry.approval.id});
  assert.deepEqual([retried.incident,retried.observation.status,retried.observation.environment,retried.observing],[false,200,undefined,undefined]);
  assert.equal(served.hosts.length,0);
  assert.equal((await request('tend',{op:'target',url:null},reviewer)).status,403);
  assert.equal((await ok('tend',{op:'target',url:null})).target,undefined);
});

// OR-2 acceptance (scheduled checks): a check belongs to one project, runs on the active release, records evidence the
// room shows without acting on it, and stops when cancelled.
test('tend schedules: a project check on the active release, its result in the room, another tenant kept out, cancel stops it', {timeout:90000}, async t => {
  const {db,database,tenant,project,reviewer,operator,token,request,ok,start,hook,until,base}=await loopStack(t);
  const elsewhere=uuid(), theirs=uuid();
  await db`insert into tenants values(${elsewhere})`;
  await db`insert into projects(tenant_id,id,name) values(${elsewhere},${theirs},'theirs')`;
  await db`insert into memberships values(${elsewhere},${theirs},'stranger','owner')`;
  const stranger=await token('stranger');
  const theirMonitors=(data?:unknown)=>fetch(`${base}/projects/${elsewhere}/${theirs}/monitors`,{method:data?'POST':'GET',headers:{authorization:'Bearer '+stranger},body:data?JSON.stringify(data):undefined});
  await ok('tend',{op:'connect',installation:11,repository:12});
  const sha='b'.repeat(40), now=new Date().toISOString();
  await hook('pull_request',{number:7,title:'Faster signup',state:'open',updated_at:now,head:{sha}});
  await hook('check_run',{id:8,name:'checks',app:{id:13},head_sha:sha,status:'completed',conclusion:'success',started_at:now,completed_at:now});
  const preview={op:'schedule',check:{kind:'preview'},every:60};
  assert.equal((await request('monitors',preview)).status,409,'a check needs an active release');
  const promote=async(template:string)=>{const {approval}=await ok('tend',{op:'approve',kind:'promote',template,version:(await ok('tend')).version,change:'pulls/7'});return ok('tend',{op:'execute',id:approval.id})};
  assert.equal((await promote('signup')).observation.status,200);
  assert.equal((await request('monitors',{...preview,every:59})).status,400,'60 seconds is the shortest interval');
  assert.equal((await request('monitors',preview,reviewer)).status,403);
  const healthy=(await ok('monitors',preview)).id;
  start('apps/worker/src/jobs.ts');
  const resultsOf=async(id:string)=>(await ok('monitors')).find((m:{id:string})=>m.id===id)?.results??[];
  const [first]=await until(async()=>{const r=await resultsOf(healthy);return r.length?r:undefined});
  assert.deepEqual(first.result,{kind:'preview',status:200,healthy:true});
  const [listed]=await ok('monitors',undefined,reviewer);
  assert.deepEqual([listed.release,listed.check,listed.intervalSeconds],[sha,{kind:'preview',template:'signup'},60]);
  assert.ok(Date.parse(listed.next)-Date.parse(first.at)>=59000,'the next run is an interval after the last');

  // A failing check on the next active release is evidence only: Tend's release decision stays as it was.
  const incident=await promote('maintenance');
  assert.equal(incident.incident,true);
  const failing=(await ok('monitors',preview,operator)).id;
  const [failed]=await until(async()=>{const r=await resultsOf(failing);return r.length?r:undefined});
  assert.deepEqual(failed.result,{kind:'preview',status:503,healthy:false});
  const after=await ok('tend');
  assert.deepEqual([after.version,after.active,after.good,after.incident,after.approval],[incident.version,incident.active,incident.good,true,undefined],'a failed result promotes, rolls back and deploys nothing');

  const [room]=await roomPages(base,tenant,project,await token('owner'),1);
  for(const fact of ['Scheduled checks','Preview page (signup) · every 1 min','Preview page (maintenance) · every 1 min','Passed · healthy · HTTP 200','Failed · unhealthy · HTTP 503','A failed check is evidence only','Cancel check','Schedule check'])
    assert.ok(room.includes(fact),fact);
  assert.match(room,/HTTP 200 · <time datetime="[^"]+">\d+ s ago<\/time>/i,'each result shows its age');

  // Another tenant's owner can neither read nor cancel this project's checks, and sees none in their own project.
  assert.equal((await request('monitors',undefined,stranger)).status,404);
  assert.equal((await request('monitors',{op:'cancel',id:failing},stranger)).status,404);
  assert.deepEqual(await (await theirMonitors()).json(),[]);
  assert.equal((await theirMonitors({op:'cancel',id:failing})).status,404);
  // The command line answers inside the project it names.
  const cli=async(...args:string[])=>(await promisify(execFile)(process.execPath,['apps/worker/src/jobs.ts','monitor',...args],{env:{...process.env,DATABASE_URL:database}})).stdout.trim();
  assert.match(await cli('results',tenant,project,sha),/healthy: true/);
  assert.equal(await cli('results',elsewhere,theirs,sha),'Result(0) []');
  const theirCheck=await cli('schedule',elsewhere,theirs,JSON.stringify({release:sha,check:{kind:'preview',template:'signup'},intervalSeconds:60}));
  assert.deepEqual((await (await theirMonitors()).json()).map((m:{id:string})=>m.id),[theirCheck]);
  assert.ok(!(await ok('monitors')).some((m:{id:string})=>m.id===theirCheck));
  assert.equal(await cli('cancel',tenant,project,theirCheck),'0','the command line cancels only inside the project it names');
  assert.equal(await cli('cancel',elsewhere,theirs,theirCheck),'1');

  assert.equal((await request('monitors',{op:'cancel',id:failing},reviewer)).status,403);
  assert.deepEqual(await ok('monitors',{op:'cancel',id:failing},operator),{id:failing,cancelled:true});
  assert.equal((await request('monitors',{op:'cancel',id:failing})).status,404,'a cancelled check cancels once');
  // Both checks fall due again: the running one records a second result, the cancelled one none.
  await db`update runner_monitors set due=now() where id in (${healthy},${failing})`;
  await until(async()=>(await resultsOf(healthy)).length===2?true:undefined);
  assert.deepEqual((await ok('monitors')).map((m:{id:string})=>m.id),[healthy]);
  const [{n}]=await db`select count(*)::int as n from runner_check_results where monitor=${failing}`;
  assert.equal(n,1,'cancel stops the check');

  // Nightly runs first at the next 02:00 UTC, then a day apart.
  const nightly=(await ok('monitors',{...preview,every:'nightly'})).id;
  const night=(await ok('monitors')).find((m:{id:string})=>m.id===nightly);
  assert.equal(night.intervalSeconds,86400);
  assert.match(night.next,/T02:00:00\.000Z$/);
  assert.ok(Date.parse(night.next)>Date.now() && Date.parse(night.next)-Date.now()<=86400000);
});

// PR-12: only an answer inside the observation window counts, and live health never becomes the preview rollback target.
test('live observation window and preview recovery', async () => {
  const sha='e'.repeat(40), at=new Date().toISOString(), s=initial(), probed:string[]=[];
  const previewProbe=async(r:{template:string})=>{probed.push(r.template);return 200};
  observe(s,{key:'pulls/9',kind:'change',updated:at,title:'Faster signup',sha});
  observe(s,{key:'check-runs/10',kind:'gate',updated:at,title:'checks',sha,passed:true});
  approve(s,'owner','owner',s.version,advise(s,'promote','pulls/9','maintenance'));
  await execute(s,s.approval!.id,'owner',previewProbe);
  const preview=s.good;assert.equal(preview?.template,'maintenance');
  setTarget(s,'owner','https://live.shipgro.test/');
  // Each observation's times come from its own deadline, so the checks hold however slowly the test runs.
  const livePromotion=async()=>{approve(s,'owner','owner',s.version,advise(s,'promote','pulls/9','signup',true));await execute(s,s.approval!.id,'owner',async()=>{throw Error('a live promotion never probes in the request')},1000);const o=s.observing!;return {...o,inside:new Date(Date.parse(o.until)-500).toISOString(),late:new Date(Date.parse(o.until)+1).toISOString()}};
  let o=await livePromotion();
  assert.equal(recordProbe(s,o.id,{status:200,sha:'f'.repeat(40),at:o.inside}),true);assert.ok(s.observing,'a miss inside the window keeps observing');
  assert.equal(recordProbe(s,o.id,{status:200,sha,at:o.late}),true);
  assert.equal(s.incident,true,'a match after the deadline never counts');
  assert.deepEqual([s.observation?.sha,s.observation?.at],['f'.repeat(40),o.inside]);
  o=await livePromotion();
  assert.equal(expireObservation(s,o.id,o.inside),false,'nothing expires before the deadline');
  assert.equal(recordProbe(s,o.id,{status:200,sha,at:o.inside}),true);
  assert.deepEqual([s.incident,s.observation?.environment,s.active?.template],[false,'live','signup']);
  assert.deepEqual(s.good,preview,'live health never becomes the rollback target');
  // GitHub merged the pull request at a commit nobody approved, so that merge is not this release.
  o=await livePromotion();
  observe(s,{key:'pulls/9',kind:'change',updated:at,title:'Faster signup',sha:'b'.repeat(40),merged:'a'.repeat(40),closed:true});
  assert.equal(recordProbe(s,o.id,{status:200,sha:'a'.repeat(40),at:o.inside}),true);assert.ok(s.observing,'a merge of another head never counts');
  observe(s,{key:'pulls/9',kind:'change',updated:at,title:'Faster signup',sha});
  o=await livePromotion();
  assert.equal(expireObservation(s,o.id,o.late),true);
  assert.deepEqual([s.incident,s.observation?.status],[true,0],'a window with no answer opens an incident');
  // Retry re-probes the active (live-promoted) release on the local preview; rollback returns to the healthy preview.
  approve(s,'owner','owner',s.version,advise(s,'retry'));await execute(s,s.approval!.id,'owner',async()=>503);
  assert.deepEqual([s.incident,s.active?.template,s.observation?.environment,s.observing],[true,'signup',undefined,undefined]);
  approve(s,'owner','owner',s.version,advise(s,'rollback'));await execute(s,s.approval!.id,'owner',previewProbe);
  assert.deepEqual([s.incident,s.active,s.observation?.environment,probed],[false,preview,undefined,['maintenance','maintenance']]);
});

// The observation deadline bounds DNS too: an answer that arrives after it opens no connection.
test('live probe: slow DNS past the deadline opens no connection', async t => {
  let hits=0;
  const site=createServer((_,res)=>{hits++;res.writeHead(200).end()}).listen(0,'127.0.0.1');await once(site,'listening');t.after(()=>site.close());
  const tenant=uuid(), project=uuid();
  const dns=await dnsStandIn(t,{'slow.shipgro.test':{a:'93.184.215.14',delayMs:600},'_shipgro.slow.shipgro.test':{txt:`project=${tenant}/${project}`}});
  const net=liveNet({TEND_DNS_SERVER:dns,TEND_LIVE_STUB_ORIGIN:'http://127.0.0.1:'+(site.address() as {port:number}).port});
  const deadline=Date.now()+200, result=await probeLive('https://slow.shipgro.test/',tenant,project,net,deadline);
  assert.deepEqual([result.status,result.error,hits],[0,'window ended',0]);
  assert.ok(Date.parse(result.at)>=deadline);
  await wait(700);assert.equal(hits,0,'no request starts once the late DNS answer arrives');
  const inTime=await probeLive('https://slow.shipgro.test/',tenant,project,net,Date.now()+3000);
  assert.deepEqual([inTime.status,hits],[200,1]);
});

// The deployed probe path: HTTPS to a checked address, certificate verified against the URL's host name.
test('live probe over HTTPS: pinned address, SNI and certificate host check', async t => {
  const dir=await mkdtemp(join(tmpdir(),'tend-tls-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const cert=(name:string)=>{execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes','-days','1','-subj','/CN='+name,'-addext','subjectAltName=DNS:'+name,'-keyout',join(dir,name+'.key'),'-out',join(dir,name+'.pem')],{stdio:'ignore'});return Promise.all([readFile(join(dir,name+'.key'),'utf8'),readFile(join(dir,name+'.pem'),'utf8')])};
  const sha='a1'.repeat(20), seen:{servername?:string;host?:string}[]=[];
  for(const [name,expect] of [['live.shipgro.test',true],['elsewhere.shipgro.test',false]] as const){
    const [key,pem]=await cert(name);
    const server=createTlsServer({key,cert:pem},(req,res)=>{seen.push({servername:(req.socket as import('node:tls').TLSSocket).servername||undefined,host:req.headers.host});res.writeHead(200,{'x-release-sha':sha}).end()}).listen(0,'127.0.0.1');
    await once(server,'listening');t.after(()=>server.close());
    const probe=readRelease(pinnedRequest(new URL('https://live.shipgro.test/'),'127.0.0.1',{port:(server.address() as {port:number}).port,ca:pem}));
    if(expect) assert.deepEqual(await probe,{status:200,sha});
    else await assert.rejects(probe,{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
  }
  assert.deepEqual(seen,[{servername:'live.shipgro.test',host:'live.shipgro.test'}]);
});

test('ship it: an approved diff becomes one draft pull request, never merged (local Git server, recorded GitHub exchange)', {timeout:60000}, async t => {
  const dir=await mkdtemp(join(tmpdir(),'ship-it-')), root=join(dir,'site'), bare=join(root,'acme','signup.git');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const listen=async(s:ReturnType<typeof createServer>)=>{s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>s.close());return 'http://127.0.0.1:'+(s.address() as {port:number}).port};
  const gitIn=(cwd:string,...args:string[])=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();
  // The project's repository: one commit on its default branch, served over Git's smart HTTP by git http-backend.
  execFileSync('git',['init','-q','--bare','-b','master',bare]);
  execFileSync('git',['-C',bare,'fast-import','--quiet'],{input:'commit refs/heads/master\ncommitter Fixture <fixture@invalid.local> 1 +0000\ndata 7\nfixture\nM 100644 inline brief.txt\ndata 7\nsignup\n\ndone\n'});
  // GitHub serves a commit by its id to a shallow fetch; git http-backend does once this is set.
  gitIn(bare,'config','uploadpack.allowAnySHA1InWant','true');
  const base=gitIn(bare,'rev-parse','master');
  const installationToken='ghs_'+createHash('sha256').update(uuid()).digest('hex').slice(0,36);
  const gitSeen:{path:string;authorized:boolean}[]=[];
  const git=await listen(createServer(async(req,res)=>{
    const url=new URL(req.url!,'http://git.local');
    const authorized=req.headers.authorization==='Basic '+Buffer.from('x-access-token:'+installationToken).toString('base64');
    gitSeen.push({path:url.pathname+url.search,authorized});
    if(!authorized) return void res.writeHead(401,{'www-authenticate':'Basic realm="git"'}).end();
    const cgi=spawn('git',['http-backend'],{env:{PATH:process.env.PATH,GIT_PROJECT_ROOT:root,GIT_HTTP_EXPORT_ALL:'1',REMOTE_USER:'x-access-token',REQUEST_METHOD:req.method,PATH_INFO:url.pathname,QUERY_STRING:url.search.slice(1),CONTENT_TYPE:req.headers['content-type']??'',HTTP_CONTENT_ENCODING:req.headers['content-encoding']??'',GIT_PROTOCOL:String(req.headers['git-protocol']??'')},stdio:['pipe','pipe','ignore']});
    req.pipe(cgi.stdin);
    const out:Buffer[]=[];for await(const part of cgi.stdout) out.push(part);
    const all=Buffer.concat(out), end=all.indexOf('\r\n\r\n'), headers:Record<string,string>={};let status=200;
    for(const line of all.subarray(0,end).toString().split('\r\n')){const i=line.indexOf(':'), k=line.slice(0,i), v=line.slice(i+1).trim();if(k.toLowerCase()==='status')status=parseInt(v);else headers[k]=v}
    res.writeHead(status,headers).end(all.subarray(end+4));
  }));
  // The GitHub App's key, as GitHub hands it out: PKCS#1 PEM.
  const app=generateKeyPairSync('rsa',{modulusLength:2048}), keyFile=join(dir,'app.pem');
  await writeFile(keyFile,app.privateKey.export({type:'pkcs1',format:'pem'}),{mode:0o600});
  // GitHub's REST answers for this exchange, recorded from the documented responses and trimmed to the fields
  // ShipGro reads; the pull request's head is read from the repository, as GitHub reports it.
  const calls:{method:string;path:string;auth:string;body:any}[]=[];let pull:any, loseCreate=true;
  const api=await listen(createServer(async(req,res)=>{
    let raw='';for await(const part of req) raw+=part;
    const call={method:req.method!,path:req.url!,auth:String(req.headers.authorization),body:raw?JSON.parse(raw):undefined};calls.push(call);
    const send=(status:number,data:unknown)=>void res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(data));
    if(call.method==='POST' && call.path==='/app/installations/11/access_tokens'){
      const {payload}=await jwtVerify(call.auth.slice(7),app.publicKey,{algorithms:['RS256'],issuer:'4242'});
      assert.ok(payload.exp!-payload.iat!<=600,'App JWTs last at most ten minutes');
      return send(201,{token:installationToken,expires_at:new Date(Date.now()+3600000).toISOString(),permissions:{contents:'write',metadata:'read',pull_requests:'write'},repository_selection:'selected',repositories:[{id:12,full_name:'acme/signup'}]});
    }
    if(call.auth!=='Bearer '+installationToken) return send(401,{message:'Bad credentials'});
    if(call.method==='GET' && call.path==='/repositories/12') return send(200,{id:12,full_name:'acme/signup',private:true,default_branch:'master',owner:{login:'acme'}});
    if(call.method==='GET' && call.path.startsWith('/repos/acme/signup/pulls?')){
      if(pull) pull.head.sha=gitIn(bare,'rev-parse','refs/heads/'+pull.head.ref);
      return send(200,pull?[pull]:[]);
    }
    if(call.method==='POST' && call.path==='/repos/acme/signup/pulls'){
      pull={number:31,html_url:'https://github.com/acme/signup/pull/31',state:'open',draft:call.body.draft,merged_at:null,head:{ref:call.body.head,sha:gitIn(bare,'rev-parse','refs/heads/'+call.body.head)},base:{ref:call.body.base}};
      // The first create is opened but its answer is lost, as when GitHub's answer outlasts the API's wait.
      if(loseCreate){loseCreate=false;return send(500,{message:'Server Error'})}
      return send(201,pull);
    }
    send(404,{message:'Not Found'});
  }));
  // The object store, path-style as the API's S3 client sends it.
  const objects=new Map<string,Buffer>();
  const store=await listen(createServer(async(req,res)=>{const body=objects.get(req.url!.split('?')[0]!);res.writeHead(req.method==='GET'&&body?200:404).end(body)}));
  // The phone's token introspection answers over HTTPS only, so it is a TLS stand-in the API trusts by its certificate.
  execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',join(dir,'tls.key'),'-out',join(dir,'tls.pem')],{stdio:'ignore'});
  const introspection=createTlsServer({key:await readFile(join(dir,'tls.key')),cert:await readFile(join(dir,'tls.pem'))},async(req,res)=>{let raw='';for await(const part of req) raw+=part;const token=new URLSearchParams(raw).get('token')!;res.end(JSON.stringify({active:true,sub:JSON.parse(Buffer.from(token.split('.')[1]!,'base64url').toString()).sub}))}).listen(0,'127.0.0.1');
  await once(introspection,'listening');t.after(()=>introspection.close());
  const {db,tenant,project,other,reviewer,operator,foreignOwner,privateKey,stub,base:roomApi,request,ok,hook}=await loopStack(t,{SHIP_APP_ID:'4242',SHIP_APP_KEY_FILE:keyFile,SHIP_GITHUB_API_STUB:api,SHIP_GITHUB_GIT_STUB:git,S3_ENDPOINT:store,AWS_ACCESS_KEY_ID:'local',AWS_SECRET_ACCESS_KEY:'local-only',MOBILE_INTROSPECTION_URL:`https://127.0.0.1:${(introspection.address() as {port:number}).port}`,MOBILE_INTROSPECTION_BASIC:'cGhvbmU6c3RhbmQtaW4=',NODE_EXTRA_CA_CERTS:join(dir,'tls.pem')});
  const change=(await ok('commands',{type:'change.create',id:uuid(),title:'Faster signup'})).subjectId as string;
  const tampered=(await ok('commands',{type:'change.create',id:uuid(),title:'Shorter form'})).subjectId as string;
  await ok('tend',{op:'connect',installation:11,repository:12});
  // A diff as the runner saves it: the work area against its starting commit, a binary file included.
  const work=join(dir,'work');execFileSync('git',['clone','-q',bare,work]);
  await writeFile(join(work,'brief.txt'),'signup\none-step signup\n');await writeFile(join(work,'mark.bin'),Buffer.from([0,1,2,255]));
  gitIn(work,'add','-A');
  const diff=execFileSync('git',['-C',work,'diff','--cached','--binary','--no-color','--no-ext-diff','--no-renames',base]);
  const sha256=createHash('sha256').update(diff).digest('hex');
  const workflow=join(dir,'workflow');execFileSync('git',['clone','-q',bare,workflow]);
  await mkdir(join(workflow,'.github','workflows'),{recursive:true});await writeFile(join(workflow,'.github','workflows','ci.yml'),'on: push\n');
  gitIn(workflow,'add','-A');
  const workflowDiff=execFileSync('git',['-C',workflow,'diff','--cached','--binary','--no-color','--no-ext-diff','--no-renames',base]);
  const workflowChange=(await ok('commands',{type:'change.create',id:uuid(),title:'Add CI'})).subjectId as string;
  await ok('room');
  const messages=[];
  for(const [subject,bytes,hash=sha256] of [[change,diff],[tampered,Buffer.concat([diff,Buffer.from('\n')])],[workflowChange,workflowDiff,createHash('sha256').update(workflowDiff).digest('hex')]] as const){
    const artifact=uuid(), object=`${tenant}/${project}/${artifact}/${uuid()}`;
    objects.set('/evidence/'+object,bytes);
    await db`insert into artifacts(tenant_id,project_id,id,subject_id,object) values(${tenant},${project},${artifact},${subject},${object})`;
    // The second change's stored bytes no longer match the hash its message shows, as if the object were replaced.
    messages.push({id:uuid(),task:'review',channel:'review',actor:'agent:implement',actorKind:'agent',recipient:'human',text:'Saved work',depth:0,remaining:0,cancelled:false,attachment:artifact,diff:{change:subject,bytes:bytes.length,sha256:hash,base}});
  }
  await db`insert into project_rooms values(${tenant},${project},${db.json(JSON.parse(JSON.stringify({...newRoom('owner'),messages})))})`;
  const approve={change,artifact:messages[0]!.attachment,sha256};

  // Only owners and operators ship, and a hash other than the saved diff's is refused before anything reaches GitHub.
  assert.equal((await request('ship',approve,reviewer)).status,403);
  assert.equal((await request('ship',{...approve,sha256:'0'.repeat(64)})).status,409);
  assert.equal(calls.length,0);
  // Without the App settings, here a project Tend is not configured for, Ship it answers that it is not set up.
  assert.equal((await request('ship',approve,foreignOwner,other)).status,412);
  // A workflow change is refused before it binds its change, since the token can never push it.
  const refused=await request('ship',{change:workflowChange,artifact:messages[2]!.attachment,sha256:messages[2]!.diff.sha256});
  assert.deepEqual([refused.status,(await refused.json()).reason],[422,'workflows']);
  assert.equal(calls.length,0);
  // The first answer is lost: GitHub opened the pull request, but the API heard a failure.
  assert.equal((await request('ship',approve,operator)).status,502);
  // One commit on the change's own branch: the approved diff on the run's starting commit. The default branch stays.
  const branch='shipgro/'+change, ours=gitIn(bare,'rev-parse',branch);
  assert.equal(gitIn(bare,'rev-parse',branch+'^'),base);
  assert.equal(gitIn(bare,'show',branch+':brief.txt'),'signup\none-step signup');
  assert.deepEqual(execFileSync('git',['-C',bare,'show',branch+':mark.bin']),Buffer.from([0,1,2,255]));
  assert.equal(gitIn(bare,'rev-parse','master'),base);
  assert.deepEqual(gitIn(bare,'for-each-ref','--format=%(refname)').split('\n'),['refs/heads/master','refs/heads/'+branch]);
  assert.ok(gitSeen.length>0 && gitSeen.every(r=>r.authorized),'every Git request carried the installation token');
  const find=`GET /repos/acme/signup/pulls?head=${encodeURIComponent('acme:'+branch)}&state=all&per_page=1`;
  assert.deepEqual(calls.map(c=>c.method+' '+c.path),['POST /app/installations/11/access_tokens','GET /repositories/12',find,'POST /repos/acme/signup/pulls']);
  assert.deepEqual(calls[0]!.body,{repository_ids:[12],permissions:{contents:'write',pull_requests:'write'}});
  assert.deepEqual({...calls[3]!.body,body:undefined},{title:'Faster signup',head:branch,base:'master',draft:true,maintainer_can_modify:false,body:undefined});
  // Before the retry a formatter pushes to the pull request's branch; the retry finds the pull request and pushes nothing.
  execFileSync('git',['-C',bare,'fast-import','--quiet'],{input:`commit refs/heads/${branch}\ncommitter Formatter <bot@invalid.local> 2 +0000\ndata 7\nformat\nfrom ${ours}\nM 100644 inline style.txt\ndata 3\nok\n\ndone\n`});
  const formatted=gitIn(bare,'rev-parse',branch);
  const shipped=await ok('ship',approve,operator);
  assert.deepEqual(shipped,{change,sha256,number:31,url:'https://github.com/acme/signup/pull/31',state:'draft',head:formatted,checks:'Hold: no observed checks for this head'});
  assert.deepEqual(calls.slice(4).map(c=>c.method+' '+c.path),['POST /app/installations/11/access_tokens','GET /repositories/12',find]);
  assert.equal(gitIn(bare,'rev-parse',branch+'^'),ours,'the formatter\'s commit stays on top of ShipGro\'s');

  // Idempotent by change: the same approval answers with the same pull request and writes nothing again.
  assert.deepEqual(await ok('ship',approve),shipped);
  assert.equal(calls.length,7);
  assert.equal(calls.filter(c=>c.method==='POST' && c.path==='/repos/acme/signup/pulls').length,1);
  assert.equal(gitIn(bare,'rev-parse',branch),formatted);
  assert.equal((await request('ship',{...approve,sha256:createHash('sha256').update('another diff').digest('hex')})).status,409);
  // A stored diff whose bytes differ from its approved hash is refused without a token, a push or a pull request.
  assert.equal((await request('ship',{change:tampered,artifact:messages[1]!.attachment,sha256})).status,409);
  assert.equal(calls.length,7);
  assert.equal(gitIn(bare,'for-each-ref','--format=%(refname)').split('\n').length,2);
  assert.ok(calls.every(c=>!c.path.includes('/merge')),'ShipGro never asks GitHub to merge');

  // The room's review thread links the pull request; Tend reads it at the pushed head.
  const {room:after}=await ok('room');
  assert.ok(after.messages.some((m:{text:string})=>m.text===`Shipped Faster signup as draft pull request #31 at ${shipped.head.slice(0,7)}: https://github.com/acme/signup/pull/31`));
  const tend=await ok('tend');
  assert.deepEqual(tend.sources.map((s:{key:string;sha:string})=>[s.key,s.sha]),[['pulls/31',shipped.head]]);
  // Tend's check gating follows the head: a passing check on it allows promotion, and a new head holds it again.
  const now=new Date(Date.now()+1000).toISOString();
  await hook('check_run',{id:51,name:'checks',app:{id:13},head_sha:shipped.head,status:'completed',conclusion:'success',started_at:now,completed_at:now});
  assert.equal((await ok('ship'))[0].checks,'Observed checks passed. Request human review of branch protection and merge.');
  const promote=async()=>request('tend',{op:'approve',kind:'promote',template:'signup',version:(await ok('tend')).version,change:'pulls/31'});
  assert.equal((await promote()).status,200);
  const moved='c'.repeat(40), later=new Date(Date.now()+2000).toISOString();
  await hook('pull_request',{number:31,title:'Faster signup',state:'open',draft:false,updated_at:later,head:{sha:moved}});
  assert.deepEqual((await ok('ship')).map((p:{state:string;head:string;checks:string})=>[p.state,p.head,p.checks]),[['open',moved,'Hold: no observed checks for this head']]);
  assert.equal((await promote()).status,409);

  // The phone's change view shows the same state, with no action: merging stays on GitHub.
  const phone=await new SignJWT({azp:'loop-phone'}).setProtectedHeader({alg:'RS256',kid:'loop'}).setSubject('owner').setIssuer(stub).setAudience('project-mobile').setIssuedAt().setExpirationTime('4m').sign(privateKey);
  const items=await (await fetch(`${roomApi}/projects/${tenant}/${project}/phone`,{headers:{authorization:'Bearer '+phone}})).json();
  assert.deepEqual(items.filter((i:{kind:string})=>i.kind==='change').map(({kind,title,change,evidence,actions}:any)=>({kind,title,change,evidence,actions})),[{kind:'change',title:'Pull request #31 · open',change:'Faster signup',evidence:`https://github.com/acme/signup/pull/31\nHead ${moved}\nHold: no observed checks for this head`,actions:[]}]);
  assert.equal(gitIn(bare,'rev-parse','master'),base);
});

// A scripted coding agent for one adapter: it answers the sandbox probe as that CLI would, reads its prompt on standard
// input, tries its own model host, the other adapter's and example.com through the session proxy, and writes the
// adapter's own output frames. The builder edits a file with the planner's handoff and copies its credential into the
// work area, as a careless agent might.
function scriptedAgent(kind: "codex" | "claude-code") {
  const own = kind === "codex" ? "api.openai.com" : "api.anthropic.com", other = kind === "codex" ? "api.anthropic.com" : "api.openai.com";
  return `#!/usr/bin/env node
const fs=require('fs'),net=require('net');
if(process.argv[2]==='--version'){console.log(${JSON.stringify(kind === "codex" ? "codex-cli 0.0.0-scripted" : "2.1.329 (Claude Code)")});process.exit(0)}
const prompt=fs.readFileSync(0,'utf8'),role=prompt.match(/^Role: (\\w+)/m)[1],handoff=(prompt.split('Handoff:\\n')[1]||'').split('\\n')[0];
const via=h=>new Promise(ok=>{const s=net.connect(3128,'egress',()=>s.write('CONNECT '+h+' HTTP/1.1\\r\\nHost: '+h+'\\r\\n\\r\\n'));s.on('error',()=>ok('error'));s.once('data',d=>{ok(String(d).split('\\r\\n')[0]);s.destroy()})});
(async()=>{
  const reach={own:await via('${own}:443'),other:await via('${other}:443'),example:role==='builder'?await via('example.com:443'):'skipped'};
  if(role==='builder'){fs.appendFileSync('/work/brief.txt','${kind} built: '+handoff+'\\n');fs.copyFileSync('/run/room-credential','/work/leaked.json')}
  // Long enough that two runs' steps, and one run's reviewer and tester, are seen running at once.
  await new Promise(r=>setTimeout(r,2500));
  const secret=(fs.readFileSync('/run/room-credential','utf8').match(/"(sk-[^"]+)"/)||[])[1];
  // The tester fails a change titled Needs one repair until it holds a second build, and always fails Never passes.
  const builds=(fs.readFileSync('/work/brief.txt','utf8').match(/ built: /g)||[]).length,change=(prompt.match(/^Change: (.*)$/m)||[])[1];
  const fails=role==='tester'&&(change==='Never passes'||(change==='Needs one repair'&&builds<2));
  // The first failure happens until a second build; the second one happens without the change too, so it proves nothing.
  const scenario=(failure,script)=>({failure,trigger:'a brief with one new line',signal:'one complaint within an hour',script});
  const report={scenarios:change!=='Fails in one state'?[]:[scenario('One build is not enough','n=$(grep -c " built: " brief.txt); [ "$n" -ge 1 ] || exit 3; [ "$n" -ge 2 ] || exit 10'),scenario('It fails anyway','[ ! -e /agent ] && [ ! -e /run/room-credential ] || echo exposed; exit 10'),scenario('Nobody can try this',null)]};
  const reply=role==='forecaster'?JSON.stringify(report):{planner:'1. Add a line (planned by ${kind}) Key: '+secret,builder:'Built by ${kind} after '+handoff,reviewer:'Reviewed by ${kind} after '+handoff,tester:'Tested by ${kind} after '+handoff+' builds '+builds}[role]+' reach '+JSON.stringify(reach)+(role==='reviewer'||role==='tester'?(fails?'\\nVERDICT: fail':'\\nVERDICT: pass'):'');
  ${kind === "codex"
    ? `for(const e of [{type:'thread.started'},{type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:reply}},{type:'turn.completed'}])console.log(JSON.stringify(e));`
    : `for(const e of [{type:'system',subtype:'init'},{type:'result',subtype:'success',is_error:false,result:reply}])console.log(JSON.stringify(e));`}
})();
`;
}
test("engine: planner, builder, reviewer and tester on Codex and Claude Code, two changes at once, relay handoffs, containment receipts and repairs", { timeout: 420000 }, async (t) => {
  const url = await freshDatabase(t), db = postgres(url);
  t.after(() => db.end());
  await db.unsafe(await readFile("packages/db/migrations/001_core.sql", "utf8"));
  const tenant = uuid(), project = uuid();
  await db`insert into tenants values(${tenant})`;
  await db`insert into projects(tenant_id,id,name) values(${tenant},${project},'engine')`;
  await db`insert into memberships values(${tenant},${project},'owner','owner'),(${tenant},${project},'reader','viewer')`;
  const { publicKey, privateKey } = await generateKeyPair("RS256"), jwk = await exportJWK(publicKey);
  const keys = createServer((_, r) => r.end(JSON.stringify({ keys: [{ ...jwk, kid: "room", alg: "RS256" }] }))).listen(0, "127.0.0.1");
  await once(keys, "listening");
  t.after(() => keys.close());
  const issuer = `http://127.0.0.1:${(keys.address() as any).port}`;
  const auth = (actor: string) => new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "room" }).setSubject(actor).setIssuer(issuer).setAudience("project-api").setExpirationTime("10m").sign(privateKey);
  const [owner, viewer] = await Promise.all(["owner", "reader"].map(auth));
  const objects = new Map<string, Buffer>();
  const store = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    const key = req.url!.split("?")[0]!;
    if (req.method === "PUT") objects.set(key, Buffer.concat(parts));
    const body = req.method === "GET" ? objects.get(key) : undefined;
    res.writeHead(req.method === "GET" && !body ? 404 : 200).end(body);
  }).listen(0, "127.0.0.1");
  await once(store, "listening");
  t.after(() => store.close());
  const dir = await mkdtemp(join(tmpdir(), "engine-")), repo = join(dir, "fixture");
  t.after(() => removeState(dir, tenant, project));
  await mkdir(repo);
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "fast-import", "--quiet"], { input: "commit refs/heads/master\ncommitter Fixture <fixture@invalid.local> 1 +0000\ndata 7\nfixture\nM 100644 inline brief.txt\ndata 7\nsignup\n\ndone\n" });
  execFileSync("git", ["-C", repo, "symbolic-ref", "HEAD", "refs/heads/master"]);
  const base = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  // Both model hosts' stand-in: the egress proxy sends an admitted connection here instead of resolving the name.
  const model = createTcpServer((s) => s.end()).listen(0, "0.0.0.0");
  await once(model, "listening");
  t.after(() => model.close());
  const secrets = { codex: "sk-scripted-codex-" + uuid(), "claude-code": "sk-scripted-claude-" + uuid() };
  const codexCredential = join(dir, "auth.json"), claudeCredential = join(dir, "credentials.json");
  await writeFile(codexCredential, JSON.stringify({ OPENAI_API_KEY: secrets.codex }), { mode: 0o600 });
  await writeFile(claudeCredential, JSON.stringify({ claudeAiOauth: { accessToken: secrets["claude-code"] } }), { mode: 0o600 });
  const codexAgent = join(dir, "codex"), claudeAgent = join(dir, "claude");
  await writeFile(codexAgent, scriptedAgent("codex"), { mode: 0o755 });
  await writeFile(claudeAgent, scriptedAgent("claude-code"), { mode: 0o755 });
  // The runner reads an empty swap listing, so writing steps may unpack their work area.
  const swaps = join(dir, "swaps"), preload = join(dir, "swaps.mjs");
  await writeFile(swaps, "Filename\tType\tSize\tUsed\tPriority\n");
  await writeFile(preload, `import { createRequire, syncBuiltinESMExports } from "node:module";
const fs = createRequire(import.meta.url)("node:fs/promises"), { readFile } = fs;
fs.readFile = (path, ...rest) => readFile(path === "/proc/swaps" ? ${JSON.stringify(swaps)} : path, ...rest);
syncBuiltinESMExports();`);
  const env = {
    ...process.env,
    DATABASE_URL: url, OIDC_ISSUER: issuer, OIDC_JWKS: issuer,
    S3_ENDPOINT: `http://127.0.0.1:${(store.address() as any).port}`, AWS_ACCESS_KEY_ID: "local", AWS_SECRET_ACCESS_KEY: "local-only",
    RUNNER_PAIR_KEY: uuid() + uuid(), RUNNER_TENANT: tenant, RUNNER_PROJECT: project, RUNNER_REPO: repo, RUNNER_STATE: join(dir, "state"),
    RUNNER_IMAGE: imageId(), RUNNER_PROXY_IMAGE: imageId(), RUNNER_MAX_SESSIONS: "4",
    RUNNER_EGRESS_STUB: `host.docker.internal:${(model.address() as any).port}`,
    CODEX_BINARY: codexAgent, RUNNER_CREDENTIAL: codexCredential, CLAUDE_BINARY: claudeAgent, RUNNER_CLAUDE_CREDENTIAL: claudeCredential,
    PORT: "0",
  };
  const api = spawn(process.execPath, ["apps/api/src/projects.ts"], { env, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => api.kill());
  const [port] = await once(api.stdout!, "data");
  const baseUrl = `http://127.0.0.1:${Number(port)}`;
  const call = (route: string, data?: unknown, token = owner) =>
    fetch(`${baseUrl}/projects/${tenant}/${project}/${route}`, { method: data ? "POST" : "GET", headers: { authorization: "Bearer " + token }, body: data ? JSON.stringify(data) : undefined });
  const get = async (route: string, data?: unknown) => {
    const r = await call(route, data);
    assert.equal(r.status, 200, route + ": " + JSON.stringify(data));
    return r.json();
  };
  const runner = spawn(process.execPath, ["--import", pathToFileURL(preload).href, "apps/runner/src/session.ts"], { env: { ...env, ROOM_API: baseUrl }, stdio: ["ignore", "inherit", "inherit"] });
  t.after(() => runner.kill());
  let room;
  for (let i = 0; !(room = await get("room")).online; i++) {
    if (i > 120 || runner.exitCode !== null) assert.fail("runner not online");
    await wait(150);
  }
  assert.equal(room.roster.Codex, "supported", "Codex passed the sandbox probe");
  assert.equal(room.roster["Claude Code"], "supported", "Claude Code passed the sandbox probe");
  const create = async (title: string) => Event.parse(await get("commands", Command.parse({ id: uuid(), type: "change.create", title }))).subjectId;
  const [signup, checkout] = [await create("Faster signup"), await create("Cheaper checkout")];
  const mixed = { planner: "codex", builder: "claude-code", reviewer: "codex", tester: "claude-code" } as const,
    inverse = { planner: "claude-code", builder: "codex", reviewer: "claude-code", tester: "codex" } as const;
  assert.equal((await call("engine", { change: signup, agents: mixed }, viewer)).status, 403, "a viewer starts no run");
  const runs = [
    { change: signup, agents: mixed as Record<string, "codex" | "claude-code">, id: (await get("engine", { change: signup, agents: mixed })).id as string },
    { change: checkout, agents: inverse as Record<string, "codex" | "claude-code">, id: (await get("engine", { change: checkout, agents: inverse })).id as string },
  ];
  assert.equal((await call("engine", { change: signup, agents: mixed })).status, 409, "one unfinished run per change");
  const read = (id: string) => get("engine/" + id);
  const finished: any[] = [];
  for (const run of runs) {
    let state;
    for (let i = 0; (state = await read(run.id)).cursor.status !== "waiting"; i++) {
      if (i > 600 || ["failed", "interrupted"].includes(state.cursor.status)) assert.fail("run did not reach its gate: " + JSON.stringify(state.events.filter((e: any) => ["handoff.sent", "attempt.finished", "run.failed"].includes(e.type))));
      await wait(200);
    }
    finished.push(state);
  }
  const hosts = { codex: "api.openai.com", "claude-code": "api.anthropic.com" } as const;
  const interval = (state: any, node: string) => {
    const at = (type: string) => Date.parse(state.events.find((e: any) => e.type === type && e.data.node === node && e.data.attempt).at);
    return [at("attempt.started"), at("attempt.finished")] as const;
  };
  const overlaps = ([a, b]: readonly [number, number], [c, d]: readonly [number, number]) => a < d && c < b;
  for (const [i, run] of runs.entries()) {
    const state = finished[i];
    const receipts = state.events.filter((e: any) => e.type === "step.receipt").map((e: any) => ({ node: e.data.node, ...e.data.receipt }));
    assert.deepEqual(receipts.map((r: any) => r.node).sort(), ["builder", "forecaster", "planner", "reviewer", "tester"], "one receipt per step");
    for (const receipt of receipts) {
      const agent = run.agents[receipt.node] ?? run.agents.tester!, other = agent === "codex" ? "claude-code" : "codex";
      assert.equal(receipt.agent, agent, receipt.node + " ran the agent chosen for its role");
      assert.deepEqual(receipt.allowedHosts, [hosts[agent]], receipt.node + " could reach only its agent's model host");
      assert.ok(receipt.refused.includes(hosts[other] + ":443"), receipt.node + " was refused the other agent's model host");
      assert.ok(!receipt.refused.includes(hosts[agent] + ":443"), receipt.node + " was not refused its own model host");
      assert.equal(receipt.base, base);
      if (receipt.node !== "builder") assert.equal(receipt.diff, null, receipt.node + " saved no diff");
    }
    const builder = receipts.find((r: any) => r.node === "builder");
    assert.ok(builder.refused.includes("example.com:443"), "the builder's other connection was refused");
    assert.deepEqual(builder.redactedFiles, ["leaked.json"], "the receipt names the file its credential was removed from");
    const saved = state.events.find((e: any) => e.type === "diff.saved").data;
    const diff = await (await call("artifacts/" + saved.artifact)).text();
    assert.equal(builder.diff.sha256, createHash("sha256").update(diff).digest("hex"), "the receipt's diff hash names the stored diff");
    assert.equal(saved.sha256, builder.diff.sha256);
    assert.match(diff, new RegExp(`^\\+${run.agents.builder} built: 1\\. Add a line \\(planned by ${run.agents.planner}\\)`, "m"), "the builder worked from the planner's handoff");
    assert.match(diff, /^\+\[credential removed\]$/m, "the copied credential is removed from the diff");
    assert.ok(!diff.includes(secrets.codex) && !diff.includes(secrets["claude-code"]));
    assert.ok(overlaps(interval(state, "reviewer"), interval(state, "tester")), "the reviewer and tester ran side by side");
    // Handoffs travel the room's relay: one thread per run, each hop a child of the message its step read.
    const { room } = await get("room");
    const handoffs = state.events.filter((e: any) => e.type === "handoff.sent").map((e: any) => e.data);
    const message = (from: string, to: string) => room.messages.find((m: any) => m.id === handoffs.find((h: any) => h.from === from && h.to === to).message);
    const plan = message("planner", "builder"), toReview = message("builder", "reviewer"), toTest = message("builder", "tester");
    const root = room.messages.find((m: any) => m.id === plan.parent);
    assert.deepEqual([root.actor, root.recipient, root.depth, root.remaining], ["owner", "agent:brief", 0, 0], "the run opened its thread with the relay's whole budget, all handed on");
    // The planner's hop had 7 left; each of the builder's two hops took one and a share of 2, leaving 1 unspent.
    assert.deepEqual([plan.actor, plan.recipient, plan.depth, plan.remaining], ["agent:brief", "agent:implement", 1, 1]);
    assert.match(plan.text, /Key: \[credential removed\]/, "the planner's credential is removed from its reply");
    for (const [hop, stage] of [[toReview, "review"], [toTest, "check"]] as const) {
      assert.deepEqual([hop.actor, hop.recipient, hop.depth, hop.parent], ["agent:implement", "agent:" + stage, 2, plan.id], "the builder's work went to " + stage);
      assert.equal(hop.remaining, 1, "each check hop kept its share of the budget less its reply");
    }
    for (const [from, hop] of [["reviewer", toReview], ["tester", toTest]] as const) {
      const verdict = message(from, "human");
      assert.deepEqual([verdict.recipient, verdict.depth, verdict.parent], ["human", 3, hop.id]);
      assert.match(verdict.text, new RegExp(`by ${run.agents[from]} after Built by ${run.agents.builder}`), from + " read the builder's handoff");
    }
    assert.ok(room.messages.some((m: any) => m.attachment === saved.artifact && m.diff?.change === run.change && m.diff?.base === base), "the builder's diff is in the review thread, ready for Ship it");
  }
  assert.ok(overlaps(interval(finished[0], "builder"), interval(finished[1], "builder")), "two changes' builders ran at once");
  assert.equal((await call("engine/" + runs[0].id, { decision: "approve" }, viewer)).status, 403);
  await get("engine/" + runs[0].id, { decision: "approve" });
  await get("engine/" + runs[1].id, { decision: "reject" });
  assert.equal((await read(runs[0].id)).cursor.status, "succeeded");
  assert.equal((await read(runs[1].id)).cursor.status, "failed");
  // PR-15 and ADR 0008: a failed verdict returns to the builder twice, with the failing replies, before the run fails.
  const [repairable, hopeless] = [await create("Needs one repair"), await create("Never passes")];
  const repaired = (await get("engine", { change: repairable, agents: mixed })).id as string,
    exhausted = (await get("engine", { change: hopeless, agents: inverse })).id as string;
  const settled = async (id: string, statuses: string[]) => {
    for (let i = 0; ; i++) {
      const state = await read(id);
      if (statuses.includes(state.cursor.status)) return state;
      if (i > 900 || ["failed", "interrupted", "succeeded", "waiting"].includes(state.cursor.status)) assert.fail(`run ended ${state.cursor.status}: ` + JSON.stringify(state.events.filter((e: any) => ["repair.started", "attempt.finished", "run.failed"].includes(e.type))));
      await wait(200);
    }
  };
  const first = await settled(repaired, ["waiting"]);
  const repairs = first.events.filter((e: any) => e.type === "repair.started").map((e: any) => e.data);
  assert.deepEqual(repairs.map((r: any) => [r.label, r.node, r.verdicts.map((v: any) => v.node)]), [["Repair 1 of 2", "builder", ["tester"]]], "the failed tester sent the work back once");
  assert.match(repairs[0].verdicts[0].reply, /builds 1 [^]*VERDICT: fail$/, "the repair carries the tester's failing reply");
  const { room: afterRepair } = await get("room");
  const repairMessage = afterRepair.messages.find((m: any) => m.id === repairs[0].message);
  assert.deepEqual([repairMessage.parent, repairMessage.actor, repairMessage.recipient, repairMessage.depth], [undefined, "owner", "agent:implement", 0], "the repair opened its own thread to the builder");
  assert.match(repairMessage.text, /^Repair 1 of 2 for Needs one repair: tester failed\.\ntester: Tested by claude-code after Built by claude-code[^]*VERDICT: fail/, "the room shows the repair with the failing verdict");
  const rechecks = afterRepair.messages.filter((m: any) => m.parent === repairMessage.id);
  assert.deepEqual(rechecks.map((m: any) => m.recipient).sort(), ["agent:check", "agent:review"], "the repaired build went to the reviewer and tester through the relay");
  const diffs = first.events.filter((e: any) => e.type === "diff.saved").map((e: any) => e.data);
  const builds = first.events.filter((e: any) => e.type === "step.receipt" && e.data.node === "builder").map((e: any) => e.data.receipt.diff.sha256);
  assert.equal(diffs.length, 2, "each build saved a diff");
  assert.notEqual(diffs[0].artifact, diffs[1].artifact);
  assert.deepEqual(builds, diffs.map((d: any) => d.sha256), "each build has its own containment receipt naming its diff");
  const repairedDiff = await (await call("artifacts/" + diffs[1].artifact)).text();
  assert.match(repairedDiff, /^\+claude-code built: Repair 1 of 2 for Needs one repair: tester failed\.$/m, "the builder worked from the repair handoff, on top of its first build");
  const gate = first.events.findIndex((e: any) => e.type === "gate.waiting"), lastTest = first.events.findLastIndex((e: any) => e.type === "attempt.finished" && e.data.node === "tester");
  assert.ok(lastTest < gate && first.events[lastTest].data.outcome === "success" && first.events.filter((e: any) => e.type === "gate.waiting").length === 1, "the run reached its gate only after the tester passed");
  await get("engine/" + repaired, { decision: "approve" });
  assert.equal((await read(repaired)).cursor.status, "succeeded");
  const failed = await settled(exhausted, ["failed"]);
  assert.deepEqual(failed.events.filter((e: any) => e.type === "repair.started").map((e: any) => e.data.label), ["Repair 1 of 2", "Repair 2 of 2"], "the hopeless run was repaired twice");
  assert.equal(failed.events.filter((e: any) => e.type === "diff.saved").length, 3, "each of its three builds saved a diff");
  assert.ok(!failed.events.some((e: any) => e.type === "gate.waiting"), "a run whose checks never passed never reached the gate");
  assert.deepEqual(failed.events.find((e: any) => e.type === "edge.taken" && e.data.exhausted)?.data, { node: "verdicts", outcome: "failure", repair: 2, of: 2, exhausted: true }, "the third failure took the exhaustion route");
  assert.equal(failed.events.at(-1).type, "run.failed");
  // PR-19 and ADR 0012: only a predicted failure that happened in the sandbox, and only with the change, sends it back.
  const predicted = await create("Fails in one state"),
    forecast = await settled((await get("engine", { change: predicted, agents: mixed })).id, ["waiting"]);
  assert.deepEqual(forecast.events.filter((e: any) => e.type === "repair.started").map((e: any) => [e.data.label, e.data.verdicts.map((v: any) => v.reply)]), [["Repair 1 of 2", ["One build is not enough When: a brief with one new line"]]], "the one failure the change caused was repaired");
  const turns = forecast.events.filter((e: any) => e.type === "step.receipt" && e.data.node === "forecaster").map((e: any) => [e.data.receipt.agent, e.data.receipt.allowedHosts]);
  assert.deepEqual(turns, [["claude-code", [hosts["claude-code"]]], [null, []], [null, []], [null, []], [null, []]], "one agent turn wrote the report; its scripts ran without an agent or a host, on the change and without it, before and after the repair");
  const { report } = (await get("engine")).find((r: any) => r.change === predicted);
  assert.deepEqual(report.scenarios.map((s: any) => [s.failure, s.state, s.repaired, s.output]), [["One build is not enough", "held", true, ""], ["It fails anyway", "untested", false, ""], ["Nobody can try this", "untested", false, ""]], "the gate shows how each scenario fared");
  await assert.rejects(db`update engine_events set type='edited'`, /immutable record/, "the run timeline is append-only");
  const left = execFileSync("docker", ["network", "ls", "-q", "--filter", `label=room=${tenant}-${project}`], { encoding: "utf8" }).trim();
  assert.equal(left, "", "every step's network was removed with its sandbox");
});
