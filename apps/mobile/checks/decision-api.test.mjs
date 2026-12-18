import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:https";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { PhoneItem, PhoneNotice } from "@loop/contracts";
test(
  "phone decisions use current session, membership and evidence at the project front door",
  { timeout: 30000 },
  async (t) => {
    const scratch = await mkdtemp(join(tmpdir(), "phone-"));
    t.after(() => rm(scratch, { recursive: true, force: true }));
    const cert = join(scratch, "cert"),
      key = join(scratch, "key");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore" },
    );
    const pair = await generateKeyPair("RS256"),
      jwk = await exportJWK(pair.publicKey);
    let active = true;
    const idp = createServer(
      { key: await readFile(key), cert: await readFile(cert) },
      (req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify(
            req.url === "/active"
              ? { active, sub: "person" }
              : { keys: [{ ...jwk, kid: "fixture", alg: "RS256" }] },
          ),
        );
      },
    ).listen(0, "127.0.0.1");
    await once(idp, "listening");
    t.after(() => idp.close());
    const issuer = "https://127.0.0.1:" + idp.address().port;
    const token = async (mobile, ttl = "5m") =>
      new SignJWT(mobile ? { azp: "loop-phone" } : {})
        .setProtectedHeader({ alg: "RS256", kid: "fixture" })
        .setIssuedAt()
        .setExpirationTime(ttl)
        .setAudience(mobile ? "project-mobile" : "project-api")
        .setSubject("person")
        .setIssuer(issuer)
        .sign(pair.privateKey);
    const container = execFileSync(
      "docker",
      [
        "run",
        "--rm",
        "--pull=never",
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
    t.after(() => execFileSync("docker", ["stop", "-t", "1", container]));
    const address = execFileSync("docker", ["port", container, "5432/tcp"], {
      encoding: "utf8",
    }).trim();
    for (let i = 0; i < 80; i++) {
      try {
        execFileSync(
          "docker",
          [
            "exec",
            container,
            "pg_isready",
            "-h",
            "localhost",
            "-U",
            "postgres",
          ],
          { stdio: "ignore" },
        );
        break;
      } catch {
        await delay(100);
      }
    }
    const uri = "postgres://postgres:test@" + address + "/postgres",
      db = postgres(uri);
    t.after(() => db.end());
    await db.unsafe(
      await readFile(
        new URL(
          "../../../packages/db/migrations/001_core.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const tenant = randomUUID(),
      project = randomUUID();
    await db`insert into tenants values(${tenant})`;
    await db`insert into projects(tenant_id,id,name) values(${tenant},${project},'test')`;
    await db`insert into memberships values(${tenant},${project},'person','owner')`;
    const api = spawn(process.execPath, ["apps/api/src/projects.ts"], {
      env: {
        ...process.env,
        MOBILE_ENABLE_PUSH: "0",
        DATABASE_URL: uri,
        PORT: "0",
        OIDC_ISSUER: issuer,
        OIDC_JWKS: issuer,
        MOBILE_INTROSPECTION_URL: issuer + "/active",
        MOBILE_INTROSPECTION_BASIC: "fixture",
        NODE_EXTRA_CA_CERTS: cert,
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => api.kill());
    const [port] = await once(api.stdout, "data");
    const base = `http://127.0.0.1:${Number(port)}/projects/${tenant}/${project}/`,
      mobile = await token(true),
      web = await token(false);
    const req = (route, auth, cmd) =>
      fetch(base + route, {
        method: cmd ? "POST" : "GET",
        headers: { Authorization: "Bearer " + auth },
        body: cmd ? JSON.stringify(cmd) : undefined,
      });
    const list = async () =>
      PhoneItem.array().parse(await (await req("phone", mobile)).json());
    assert.equal((await req("phone", await token(true, "1h"))).status, 401);
    assert.equal((await req("tend", mobile)).status, 401);
    assert.deepEqual(await list(), []);
    const release = {
        change: "pr:42",
        sha: "abcd",
        digest: "digest",
        template: "signup",
      },
      s = {
        incident: true,
        acknowledged: false,
        active: release,
        good: release,
        version: 2,
        timeline: [],
        sources: [],
        observation: { status: 503 },
      };
    await db`insert into tend_projects values(${tenant},${project},1,2,${db.json(s)})`;
    const [old] = await list();
    assert.equal(old.change, "pr:42");
    const notice = { tenant, project, item: old.id };
    assert.ok(PhoneNotice.safeParse(notice).success);
    assert.equal(
      PhoneNotice.safeParse({ ...notice, output: "not allowed" }).success,
      false,
    );
    await db`update memberships set role='viewer'`;
    assert.equal(
      (await req("phone", mobile, { item: old.id, op: "approve" })).status,
      409,
    );
    await db`update memberships set role='owner'`;
    assert.equal(
      (await req("phone", mobile, { item: old.id, op: "approve" })).status,
      409,
    );
    const [review] = await list();
    assert.equal(
      (await req("phone", mobile, { item: review.id, op: "approve" })).status,
      200,
    );
    let timeline = await (await req("tend", web)).json();
    assert.match(timeline.timeline.at(-1).message, /Approved rollback/);
    assert.equal(
      (await req("phone", mobile, { item: review.id, op: "reject" })).status,
      409,
    );
    await db`update tend_projects set snapshot=snapshot-'approval'`;
    const [next] = await list();
    assert.equal(
      (await req("phone", mobile, { item: next.id, op: "reject" })).status,
      200,
    );
    timeline = await (await req("tend", web)).json();
    assert.match(timeline.timeline.at(-1).message, /Rejected rollback/);
    assert.equal(timeline.timeline.length, 2);
    active = false;
    assert.equal((await req("phone", mobile)).status, 401);
  },
);
