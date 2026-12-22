import { execFile, spawn } from "node:child_process";
import { promisify, stripVTControlCharacters } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { request } from "node:http";
import type { Duplex } from "node:stream";
import { copyFile, lstat, mkdir, readFile, readdir, writeFile, realpath, stat, statfs, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { jwtVerify } from "jose";
import {
  Id,
  MAX_DIFF_BYTES,
  MAX_REPORT,
  Stage,
  TerminalOp,
  type TerminalView, RunnerRoster, MODEL_HOSTS, ROSTER_NAME, StepJob, type Agent, type ContainmentReceipt, type StepResult } from "../../../packages/contracts/src/index.ts";
import { adapters } from "../../../packages/engine/src/agents.ts";
import { availableParallelism, freemem } from "node:os";
import { captureException } from "@sentry/node";

const uid = process.getuid?.() || 65534;
const sandboxUser = `--user=${uid}:${uid}`;
const exec = promisify(execFile),
  socketPath = "/var/run/docker.sock";
const clean = {
  PATH: "/usr/bin:/bin",
  HOME: "/nonexistent",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
};
async function run(bin: string, args: string[]) {
  return (
    await exec(bin, args, { env: clean, timeout: 10000, maxBuffer: 65536 })
  ).stdout.trim();
}
async function docker(...args: string[]) {
  return run("/usr/bin/docker", ["--host", "unix://" + socketPath, ...args]);
}
/**
 * Runs one script on a fresh copy of the sandbox's source and answers its exit status with the end of its output. The
 * output goes through a file, since a program the script leaves running would hold docker exec's own output open.
 */
async function runScript(name: string, script: string) {
  const going = exec(
    "/usr/bin/docker",
    [
      "--host", "unix://" + socketPath, "exec", "-i", name, "/bin/sh", "-c",
      "{ cp -R /source/. /work/ && rm -f /work/.git && cat >/tmp/.script && cd /work; } || exit 125; timeout -s KILL 60 /bin/sh /tmp/.script >/tmp/.output 2>&1 </dev/null; ended=$?; tail -c 600 /tmp/.output; exit $ended",
    ],
    { env: clean, timeout: 90000, killSignal: "SIGKILL" },
  );
  going.child.stdin!.on("error", () => {});
  going.child.stdin!.end(script);
  const { status, output } = await going.then(
    ({ stdout }) => ({ status: 0, output: stdout }),
    (e: { code?: unknown; stdout?: string }) => ({ status: typeof e.code === "number" ? e.code : null, output: e.stdout ?? "" }),
  );
  // Printable text and line breaks only: the output is stored as JSON, which Postgres refuses with a NUL in it.
  return { status, output: stripVTControlCharacters(output).replace(/[^\P{C}\n\t]/gu, "").trim() };
}
function stream(id: string): Promise<Duplex> {
  return new Promise((ok, fail) => {
    const r = request({
      socketPath,
      path: `/containers/${id}/attach?stream=1&stdin=1&stdout=1&stderr=1`,
      method: "POST",
      headers: { Connection: "Upgrade", Upgrade: "tcp" },
    });
    r.on("error", fail);
    r.on("response", (res) => {
      res.resume();
      fail(Error("attach refused"));
    });
    r.on("upgrade", (_, s, head) => {
      if (head.length) s.unshift(head);
      ok(s);
    });
    r.end();
  });
}
async function resize(id: string, rows: number, cols: number) {
  await new Promise<void>((ok, fail) => {
    const r = request(
      {
        socketPath,
        path: `/containers/${id}/resize?h=${rows}&w=${cols}`,
        method: "POST",
      },
      (res) => {
        res.resume();
        res.statusCode === 200 ? ok() : fail(Error("resize refused"));
      },
    );
    r.on("error", fail);
    r.end();
  });
}
const egressScript = join(import.meta.dirname, "egress.ts");
const removed = "[credential removed]";
/** A refusal the room shows as an answer, not a runner defect. */
export class Refusal extends Error {
  readonly reason: "not-running" | "paused" | "too-large" | "empty" | "unbound" | "unprotected-swap" | "unsettled" | "capacity" | "unsupported";
  constructor(reason: Refusal["reason"]) {
    super(reason);
    this.reason = reason;
  }
}
class GatewayError extends Error {
  status: number;
  constructor(status: number) {
    super("Runner gateway " + status);
    this.status = status;
  }
}
function collect(child: ReturnType<typeof spawn>, limit: number) {
  return new Promise<Buffer | null>((ok, fail) => {
    const parts: Buffer[] = [];
    let size = 0;
    child.stdout!.on("data", (b: Buffer) => {
      size += b.length;
      if (size > limit) child.kill("SIGKILL");
      else parts.push(b);
    });
    child.on("error", fail);
    child.on("close", (code) =>
      size > limit ? ok(null) : code === 0 ? ok(Buffer.concat(parts)) : fail(Error("Diff failed")),
    );
  });
}
// The work area is a 64 MB tmpfs, so a larger tar stream is not one the session made honestly.
const MAX_EXPORT_BYTES = 96 * 1024 * 1024;
type Live = {
  id: string;
  base: string;
  /** The values of the credential this session mounted, fixed at its start. */
  secrets: string[];
  /** The change this run works on: the room's selection when it started, or at its first save. */
  change?: string;
  /** A first save whose answer was lost, by its artifact id: its change holds until the API says whether it was stored. */
  candidate?: { change: string; save: string };
  io: Duplex;
  tail: Buffer;
  paused: boolean;
  lease?: { id: string; actor: string; until: number };
};
export class PairedRunner implements TerminalAdapter {
  readonly sessions = new Map<Stage, Live>();
  readonly seen = new Map<string, number>();
  readonly previous = new Set<Stage>();
  readonly scope: string;
  readonly root: string;
  readonly binary: string;
  readonly image: string;
  readonly repo: string;
  readonly key: string;
  readonly tenant: string;
  readonly project: string;
  readonly override?: string;
  readonly proxyImage: string;
  readonly credential?: string;
  readonly egressStub?: string;
  /** The binary and credential file of each agent the engine may run, Codex's being the terminal's own. */
  readonly agents: Partial<Record<Agent, { binary: string; credential?: string }>>;
  /** The agents whose binary passed the sandbox probe at startup. */
  readonly qualified = new Set<Agent>();
  /** Engine steps running now, by step id. */
  readonly steps = new Set<string>();
  /** Asks the API whether a save was stored: true, false, or undefined while that is still unknown. */
  savedCheck?: (save: string) => Promise<boolean | undefined>;
  constructor(opts: {
    root: string;
    binary: string;
    image: string;
    repo: string;
    key: string;
    tenant: string;
    project: string;
    override?: string;
    proxyImage: string;
    credential?: string;
    egressStub?: string;
    claude?: { binary: string; credential?: string };
    scripted?: string;
  }) {
    this.tenant = Id.parse(opts.tenant);
    this.project = Id.parse(opts.project);
    this.scope = `${this.tenant}-${this.project}`;
    this.root = resolve(opts.root, this.scope);
    this.repo = resolve(opts.repo);
    this.binary = opts.binary ? resolve(opts.binary) : "";
    this.key = opts.key;
    this.image = opts.image;
    this.override = opts.override;
    this.proxyImage = opts.proxyImage;
    this.credential = opts.credential;
    this.egressStub = opts.egressStub;
    this.agents = {
      ...(opts.binary ? { codex: { binary: this.binary, credential: opts.credential } } : {}),
      ...(opts.claude?.binary ? { "claude-code": { binary: resolve(opts.claude.binary), credential: opts.claude.credential } } : {}),
      ...(opts.scripted ? { scripted: { binary: resolve(opts.scripted) } } : {}),
    };
    if (
      this.key.length < 32 ||
      !/^sha256:[0-9a-f]{64}$/.test(this.image) ||
      !/^sha256:[0-9a-f]{64}$/.test(this.proxyImage ?? "")
    )
      throw Error("Pairing requires a strong secret and local image digests");
    if (this.egressStub && !/^[A-Za-z0-9.-]+:\d{1,5}$/.test(this.egressStub))
      throw Error("Invalid egress stub");
  }
  async probe(binary = this.binary) {
    return docker(
      "run",
      "--rm",
      "--pull=never",
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      sandboxUser,
      "--memory=512m",
      "--pids-limit=64",
      "--mount",
      `type=bind,src=${binary},dst=/agent,readonly`,
      "--env",
      "HOME=/tmp",
      "--tmpfs",
      "/tmp:rw,nosuid,nodev,size=16m,mode=1777",
      this.image,
      "/agent",
      "--version",
    );
  }
  /**
   * Where Save work unpacks a work area: a tmpfs, so the unsanitized copy lives in memory, never in a file system on
   * disk, and is gone after a reboot. Like any memory, including the runner's own copy of the credential, the kernel
   * can page it to swap. One folder per runner state, named from its path.
   */
  get exports() {
    return join("/dev/shm", "room-export-" + createHash("sha256").update(this.root).digest("hex").slice(0, 16));
  }
  /**
   * The proxy script, copied into the state folder: Docker resolves a mount's source on its own host, so a runner in a
   * container (compose.yaml) can mount only what lies under the folder it is given at the same path as on the host.
   */
  get egressScript() {
    return join(this.root, "egress.ts");
  }
  async initialize() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await copyFile(egressScript, this.egressScript);
    // Leftovers of an earlier run - an interrupted save's unsanitized copy, sessions and their credential copies - are
    // removed before anything that can fail, such as a missing credential file.
    await rm(this.exports, { recursive: true, force: true });
    // An engine step's sandbox, left by a runner that stopped mid-step, is named by its step file.
    for (const file of await readdir(this.root)) {
      if (!file.endsWith(".step")) continue;
      await this.removeSession(Id.parse(file.slice(0, -5)));
      await rm(join(this.root, file), { force: true });
    }
    for (const task of Stage.options) {
      try {
        const id = Id.parse(
          (await readFile(join(this.root, task + ".run"), "utf8")).trim(),
        );
        this.previous.add(task);
        await this.removeSession(id);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    }
    for (const [agent, config] of Object.entries(this.agents) as [Agent, { binary: string; credential?: string }][]) {
      if (config.credential && !(await stat(await realpath(config.credential))).isFile())
        throw Error("Invalid credential file");
      if (adapters[agent].version.test(await this.probe(config.binary).catch(() => ""))) this.qualified.add(agent);
    }
    if (!this.qualified.size) throw Error("No agent passed the sandbox probe");
  }
  /** Session and step slots are one pool, bounded by the configured cap, the CPUs and free memory. */
  private reserve() {
    const cap = Number(process.env.RUNNER_MAX_SESSIONS ?? availableParallelism());
    const reserved = new Set([...this.starting, ...this.sessions.keys()]).size + this.steps.size;
    return !Number.isSafeInteger(cap) || reserved >= Math.min(cap, availableParallelism()) || freemem() < (1 + this.starting.size + this.steps.size) * 512 * 1024 ** 2 ? 0 : Math.min(cap, availableParallelism()) - reserved;
  }
  get freeSlots() {
    return this.reserve();
  }
  git(...args: string[]) {
    return run("/usr/bin/git", [
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "protocol.file.allow=always",
      "-C",
      this.repo,
      ...args,
    ]);
  }
  async removeTree(id: string) {
    await this.git("worktree", "remove", "--force", join(this.root, id)).catch(
      () => {},
    );
  }
  async removeSession(id: string) {
    await docker("rm", "-f", "room-" + id, "room-" + id + "-egress").catch(() => {});
    await docker("network", "rm", "room-" + id).catch(() => {});
    await rm(join(this.root, id + ".credential"), { force: true });
    await this.removeTree(id);
  }
  async start(task: Stage, change?: string) {
    if (this.sessions.has(task)) return;
    if (this.starting.has(task)) throw Error('Session start in progress');
    if (!this.qualified.has("codex")) throw Error("Codex unavailable");
    if (!this.reserve()) throw Error('Insufficient runner CPU, memory or concurrency slots');
    this.starting.add(task);
    const id = randomUUID(),
      tree = join(this.root, id),
      name = "room-" + id;
    try {
    await writeFile(join(this.root, task + ".run"), id, { mode: 0o600 });
    this.previous.add(task);
    try {
      await this.git("worktree", "add", "--detach", tree, "HEAD");
      const base = await run("/usr/bin/git", ["-C", tree, "rev-parse", "HEAD"]);
      const extra: string[] = [];
      let secrets: string[] = [];
      if (this.credential) {
        // Each session mounts its own copy, so rotating the configured file never changes what a running session
        // holds or which values are removed from its output.
        const content = await readFile(await realpath(this.credential), "utf8"),
          copy = join(this.root, id + ".credential");
        await writeFile(copy, content, { mode: 0o600 });
        secrets = secretsOf(content);
        extra.push("--mount", `type=bind,src=${copy},dst=/run/room-credential,readonly`);
      }
      // The session's network is internal: its only other member is the egress proxy, which alone has a route out.
      // With no IPv4 address on the host's side of the bridge and no IPv6 on the network, host services listening on
      // every address are out of reach too.
      await docker(
        "network",
        "create",
        "--internal",
        "--ipv6=false",
        "--opt",
        "com.docker.network.bridge.inhibit_ipv4=true",
        "--label",
        "room=" + this.scope,
        name,
      );
      await docker(
        "create",
        "--pull=never",
        "--name",
        name + "-egress",
        "--restart=no",
        "--network=bridge",
        sandboxUser,
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--read-only",
        "--pids-limit=32",
        "--cpus=0.5",
        "--memory=128m",
        "--memory-swap=128m",
        "--log-driver=none",
        "--mount",
        `type=bind,src=${this.egressScript},dst=/egress.ts,readonly`,
        "--env",
        "EGRESS_ALLOW=" + MODEL_HOSTS.codex,
        ...(this.egressStub
          ? ["--env", "EGRESS_STUB=" + this.egressStub, "--add-host=host.docker.internal:host-gateway"]
          : []),
        this.proxyImage,
        "node",
        "/egress.ts",
      );
      await docker("network", "connect", "--alias", "egress", name, name + "-egress");
      await docker("start", name + "-egress");
      if (this.override) {
        const file = await realpath(this.override);
        if (!(await stat(file)).isFile() || file.includes(","))
          throw Error("Invalid override file");
        extra.push(
          "--mount",
          `type=bind,src=${file},dst=/template.md,readonly`,
        );
      }
      await docker(
        "create",
        "--pull=never",
        "--name",
        name,
        "--restart=no",
        "--network=" + name,
        sandboxUser,
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--read-only",
        "--pids-limit=96",
        "--cpus=1",
        "--memory=512m",
        "--memory-swap=512m",
        "--ulimit",
        "nofile=256:256",
        "--log-driver=none",
        "--tmpfs",
        "/tmp:rw,nosuid,nodev,size=32m,mode=1777",
        "--tmpfs",
        "/work:rw,nosuid,nodev,size=64m,mode=1777",
        "--mount",
        `type=bind,src=${tree},dst=/source,readonly`,
        "--mount",
        `type=bind,src=${this.binary},dst=/codex,readonly`,
        ...extra,
        "--env",
        "HOME=/tmp",
        "--env",
        "TERM=xterm-256color",
        "--env",
        "HTTPS_PROXY=http://egress:3128",
        "--env",
        "https_proxy=http://egress:3128",
        "--workdir=/work",
        "-it",
        this.image,
        "/bin/sh",
        "-ec",
        'cp -R /source/. /work/; rm -f /work/.git; if test -f /run/room-credential; then mkdir -p /tmp/.codex; ln -s /run/room-credential /tmp/.codex/auth.json; fi; exec /codex --no-daemon --no-alt-screen -a on-request -s workspace-write "$1"',
        "room",
        `You own the ${task} task. Read /template.md if mounted. Handoffs arrive in /tmp/room-inbox.json. Return one structured reply in /tmp/room-reply.json with type message, task, recipient, text, parent, budget and optional attachment.`,
      );
      const io = await stream(name),
        live: Live = { id, base, secrets, change, io, tail: Buffer.alloc(0), paused: false };
      this.sessions.set(task, live);
      io.on("data", (b: Buffer) => {
        live.tail = Buffer.from(Buffer.concat([live.tail, b]).subarray(-16384));
      });
      io.on("error", () => io.destroy());
      io.on("close", () => {
        if (this.sessions.get(task) === live) this.sessions.delete(task);
        void this.removeSession(id);
      });
      await docker("start", name);
      await resize(name, 24, 80);
    } catch (e) {
      this.sessions.delete(task);
      await this.removeSession(id);
      throw e;
    }
    } finally { this.starting.delete(task); }
  }
  /**
   * Diffs the session's work area against the commit it started from. The work area is read as a tar stream made
   * inside the container and unpacked into a private folder; Git runs on the host with a clean configuration and the
   * project's ignore rules, so the image needs no Git.
   */
  async save(task: Stage): Promise<Buffer> {
    const s = this.sessions.get(task);
    if (!s) throw new Refusal("not-running");
    if (s.paused) throw new Refusal("paused");
    return (await this.exportDiff("room-" + s.id, s.base, s.secrets)).diff;
  }
  /**
   * The diff of a container's work area against base, with the credential's values removed from every file first, and
   * the paths of the files that held one.
   */
  async exportDiff(container: string, base: string, secrets: string[]): Promise<{ diff: Buffer; redacted: string[] }> {
    // The unsanitized copy lives in memory, so memory the kernel pages out must not land on a plain disk. A sandbox that
    // mounted no credential has nothing to remove, so its copy is no more than the diff it becomes.
    if (secrets.length && !(await protectedSwap())) throw new Refusal("unprotected-swap");
    const id = randomUUID(),
      exports = this.exports,
      dir = join(exports, id),
      gitDir = join(exports, id + ".git");
    await mkdir(exports, { recursive: true, mode: 0o700 });
    await mkdir(dir, { mode: 0o700 });
    // The folders that will hold the unsanitized copy must be this runner's own directories on a tmpfs: /dev/shm is
    // shared, so a planted symlink or a folder another user made fails the save instead of redirecting the copy.
    if (!(await ownTmpfsDir(exports)) || !(await ownTmpfsDir(dir))) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw Error("Diff failed");
    }
    try {
      const source = spawn(
        "/usr/bin/docker",
        ["--host", "unix://" + socketPath, "exec", container, "tar", "-C", "/work", "-cf", "-", "."],
        { env: clean, stdio: ["ignore", "pipe", "ignore"], timeout: 30000 },
      );
      const unpack = spawn(
        "tar",
        ["-x", "-f", "-", "-C", dir, "--no-same-owner", "--no-same-permissions"],
        { env: clean, stdio: ["pipe", "ignore", "ignore"], timeout: 30000 },
      );
      let streamed = 0;
      source.stdout.on("data", (b: Buffer) => {
        streamed += b.length;
        if (streamed > MAX_EXPORT_BYTES) source.kill("SIGKILL");
      });
      source.stdout.pipe(unpack.stdin);
      unpack.stdin.on("error", () => {});
      const [made, unpacked] = await Promise.all(
        [source, unpack].map((c) => new Promise<number | null>((ok) => { c.on("error", () => ok(-1)); c.on("close", ok); })),
      );
      if (made !== 0 || unpacked !== 0) throw Error("Diff failed");
      // The agent may leave unreadable files or folders; Git must read them and the cleanup must delete them.
      await exec("chmod", ["-R", "u+rwX", dir], { env: clean });
      // Remove the credential from the files themselves: Git would hide it inside a binary patch's encoding.
      const redacted: string[] = [];
      for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !secrets.length) continue;
        const file = join(entry.parentPath, entry.name),
          bytes = (await readFile(file)).toString("latin1"),
          kept = redact(bytes, secrets);
        if (kept !== bytes) {
          await writeFile(file, Buffer.from(kept, "latin1"));
          if (redacted.length < 256) redacted.push(file.slice(dir.length + 1));
        }
      }
      const objects = await run("/usr/bin/git", ["-C", this.repo, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
      await run("/usr/bin/git", ["init", "-q", "--bare", gitDir]);
      await writeFile(join(gitDir, "objects", "info", "alternates"), join(objects, "objects") + "\n");
      const git = (...args: string[]) => [
        "--git-dir=" + gitDir,
        "--work-tree=" + dir,
        "-c", "core.hooksPath=/dev/null",
        "-c", "core.fsmonitor=false",
        "-c", "core.autocrlf=false",
        "-c", "core.quotePath=true",
        ...args,
      ];
      // Start from the commit's index, so tracked files that match ignore rules stay tracked instead of looking deleted.
      await run("/usr/bin/git", git("read-tree", base));
      await exec("/usr/bin/git", git("add", "-A"), { env: clean, timeout: 30000, maxBuffer: 1 << 20 });
      const tree = await run("/usr/bin/git", git("write-tree"));
      const diff = await collect(
        spawn(
          "/usr/bin/git",
          git("diff", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", base, tree),
          { env: clean, stdio: ["ignore", "pipe", "ignore"], timeout: 30000 },
        ),
        MAX_DIFF_BYTES,
      );
      if (!diff) throw new Refusal("too-large");
      // latin1 maps bytes one to one, so a binary patch or non-UTF-8 text survives the scrub unchanged.
      const scrubbed = Buffer.from(redact(diff.toString("latin1"), secrets), "latin1");
      if (!scrubbed.length) throw new Refusal("empty");
      if (scrubbed.length > MAX_DIFF_BYTES) throw new Refusal("too-large");
      return { diff: scrubbed, redacted: redacted.sort() };
    } catch (e) {
      // Command errors quote Git's and tar's output, which can name the agent's files; error reports get none of it.
      throw e instanceof Refusal ? e : Error("Diff failed");
    } finally {
      await exec("chmod", ["-R", "u+rwX", dir], { env: clean }).catch(() => {});
      await rm(dir, { recursive: true, force: true });
      await rm(gitDir, { recursive: true, force: true });
    }
  }
  /**
   * Prepares a removal step's worktree: merges the change's removal into it as a tree merge, so later work beside,
   * around or on top of the change is kept, and answers the removal as it fits there. Conflicts stay marked in the files
   * for a writing step to settle. It runs Git alone, never the project's code, and needs Git 2.45 or later, whose
   * merge-tree takes plain trees.
   */
  private async takeOut(tree: string, base: string, diff: Buffer, removal: NonNullable<StepJob["removal"]>): Promise<{ diff: Buffer; conflicts: string[] }> {
    const index = tree + ".index",
      patch = tree + ".patch";
    const git = async (args: string[], env: Record<string, string> = {}) =>
      (await exec("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", "-C", tree, ...args], { env: { ...clean, ...env }, timeout: 30000, maxBuffer: 1 << 20 })).stdout.trim();
    try {
      const own = { GIT_INDEX_FILE: index };
      await writeFile(patch, diff, { mode: 0o600 });
      await git(["read-tree", removal.from], own);
      await git(["apply", "--cached", "--binary", "--whitespace=nowarn", patch], own);
      const patched = await git(["write-tree"], own),
        from = await git(["rev-parse", removal.from + "^{tree}"]),
        [before, after] = removal.mode === "refit" ? [from, patched] : [patched, from],
        onto = removal.mode === "make" ? patched : await git(["rev-parse", base + "^{tree}"]);
      const merged = await git(["merge-tree", "--write-tree", "--name-only", "--no-messages", "--merge-base=" + before, onto, after]).catch((e: { code?: unknown; stdout?: string }) => {
        // Status 1 is a merge with conflicts, whose tree still holds both sides; any other status made no tree.
        if (e.code !== 1 || !e.stdout) throw e;
        return e.stdout.trim();
      });
      const [result, ...conflicts] = merged.split("\n");
      await git(["read-tree", "--reset", "-u", result!]);
      const fitted = await collect(
        spawn("/usr/bin/git", ["-C", tree, "diff", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", onto, result!], { env: clean, stdio: ["ignore", "pipe", "ignore"], timeout: 30000 }),
        MAX_DIFF_BYTES,
      );
      if (!fitted) throw new Refusal("too-large");
      return { diff: fitted, conflicts };
    } finally {
      await rm(index, { force: true });
      await rm(patch, { force: true });
    }
  }
  /**
   * Runs one engine step in a sandbox of its own: a worktree at the run's base with the run's diff applied, mounted
   * read-only into a container on an internal network whose only exit is an egress proxy admitting the agent's one model
   * host. The agent reads its prompt on standard input. A writing step's work area leaves only as a redacted diff, and
   * every step ends with a containment receipt naming what the sandbox allowed and refused. A step with scripts runs them
   * in place of the agent, one after another, in a sandbox that holds no credential and may reach no host.
   */
  async step(input: StepJob): Promise<StepResult> {
    const job = StepJob.parse(input),
      config = this.agents[job.agent],
      adapter = adapters[job.agent];
    if (!config || !this.qualified.has(job.agent)) throw new Refusal("unsupported");
    if (this.steps.has(job.id) || !this.reserve()) throw new Refusal("capacity");
    this.steps.add(job.id);
    const id = randomUUID(),
      tree = join(this.root, id),
      name = "room-" + id,
      host = job.scripts ? null : MODEL_HOSTS[job.agent],
      startedAt = new Date().toISOString();
    let secrets: string[] = [];
    try {
      await writeFile(join(this.root, id + ".step"), job.id, { mode: 0o600 });
      await this.git("worktree", "add", "--detach", tree, job.base);
      let removal: Buffer | undefined;
      if (job.removal) {
        const out = await this.takeOut(tree, job.base, Buffer.from(job.diff ?? "", "base64"), job.removal);
        if (job.access === "read") {
          if (out.conflicts.length)
            return { id: job.id, outcome: "failure", reply: `The removal no longer fits ${job.base.slice(0, 7)}: later changes touched the same lines in ${out.conflicts.join(", ")}`.slice(0, 1000) };
          if (!out.diff.length) return { id: job.id, outcome: "success", reply: `Nothing of this change is left at ${job.base.slice(0, 7)}` };
          removal = out.diff;
        }
      } else if (job.diff) {
        const patch = join(this.root, id + ".patch");
        await writeFile(patch, Buffer.from(job.diff, "base64"), { mode: 0o600 });
        try {
          await run("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", "-C", tree, "apply", "--binary", patch]);
        } finally {
          await rm(patch, { force: true });
        }
      }
      const extra: string[] = [];
      if (config.credential && !job.scripts) {
        const content = await readFile(await realpath(config.credential), "utf8"),
          copy = join(this.root, id + ".credential");
        await writeFile(copy, content, { mode: 0o600 });
        secrets = secretsOf(content);
        extra.push("--mount", `type=bind,src=${copy},dst=/run/room-credential,readonly`);
      }
      await docker("network", "create", "--internal", "--ipv6=false", "--opt", "com.docker.network.bridge.inhibit_ipv4=true", "--label", "room=" + this.scope, name);
      await docker(
        "create", "--pull=never", "--name", name + "-egress", "--restart=no", "--network=bridge", sandboxUser,
        "--cap-drop=ALL", "--security-opt=no-new-privileges", "--read-only", "--pids-limit=32", "--cpus=0.5",
        "--memory=128m", "--memory-swap=128m", "--log-driver=none",
        "--tmpfs", "/tmp:rw,nosuid,nodev,size=1m,mode=1777",
        "--mount", `type=bind,src=${this.egressScript},dst=/egress.ts,readonly`,
        "--env", "EGRESS_ALLOW=" + (host ?? ""), "--env", "EGRESS_LOG=/tmp/refused",
        ...(this.egressStub ? ["--env", "EGRESS_STUB=" + this.egressStub, "--add-host=host.docker.internal:host-gateway"] : []),
        this.proxyImage, "node", "/egress.ts",
      );
      await docker("network", "connect", "--alias", "egress", name, name + "-egress");
      await docker("start", name + "-egress");
      await docker(
        "create", "--pull=never", "--name", name, "--restart=no", "--network=" + name, sandboxUser,
        "--cap-drop=ALL", "--security-opt=no-new-privileges", "--read-only", "--pids-limit=256", "--cpus=1",
        "--memory=1g", "--memory-swap=1g", "--ulimit", "nofile=1024:1024", "--log-driver=none",
        "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m,mode=1777",
        "--tmpfs", "/work:rw,nosuid,nodev,size=64m,mode=1777",
        "--mount", `type=bind,src=${tree},dst=/source,readonly`,
        ...(job.scripts ? [] : ["--mount", `type=bind,src=${config.binary},dst=/agent,readonly`]),
        ...extra,
        "--env", "HOME=/tmp",
        "--env", "HTTPS_PROXY=http://egress:3128",
        "--env", "https_proxy=http://egress:3128",
        ...Object.entries(adapter.environment).flatMap(([k, v]) => ["--env", `${k}=${v}`]),
        "--workdir=/work",
        this.image, "/bin/sh", "-ec", "exec sleep 2147483647",
      );
      await docker("start", name);
      const scripts: NonNullable<StepResult["scripts"]> = [];
      for (const script of job.scripts ?? []) {
        // A restart empties the sandbox's memory-backed folders and ends every process, so no script sees another's leftovers.
        if (scripts.length) await docker("restart", "-t", "0", name);
        scripts.push(await runScript(name, script));
      }
      const outcome = job.scripts ? { settled: true as const, reply: "" } : await new Promise<{ settled: true; reply: string } | { settled: false; reason: string }>((ok) => {
        const reader = adapter.reader();
        const child = spawn(
          "/usr/bin/docker",
          [
            "--host", "unix://" + socketPath, "exec", "-i", name, "/bin/sh", "-ec",
            `cp -R /source/. /work/; rm -f /work/.git; ${adapter.credential ? `if test -f /run/room-credential; then mkdir -p "$(dirname '${adapter.credential}')"; ln -s /run/room-credential '${adapter.credential}'; fi; ` : ""}exec /agent "$@"`,
            "room", ...(job.budget ? (adapter.budget?.(job.budget) ?? []) : []), ...adapter.args,
          ],
          { env: clean, stdio: ["pipe", "pipe", "ignore"] },
        );
        let partial = "",
          bytes = 0;
        const timer = setTimeout(() => child.kill("SIGKILL"), job.timeoutMs);
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (text: string) => {
          bytes += Buffer.byteLength(text);
          // An agent that writes this much is not answering; its work area still settles below.
          if (bytes > 32 * 1024 * 1024) return child.kill("SIGKILL");
          const lines = (partial + text).split("\n");
          partial = lines.pop()!;
          for (const line of lines) reader.line(line);
        });
        child.stdin.on("error", () => {});
        child.stdin.end(job.prompt);
        child.on("error", () => {});
        child.on("close", (code) => {
          clearTimeout(timer);
          if (partial) reader.line(partial);
          const result = reader.result();
          ok(code === 0 || !result.settled ? result : { settled: false, reason: `The agent exited with status ${code}` });
        });
      });
      let saved: { diff: Buffer; redacted: string[] } | undefined,
        refusal: string | undefined;
      if (job.access === "write" && outcome.settled)
        saved = await this.exportDiff(name, job.base, secrets).catch((e) => {
          refusal = e instanceof Refusal ? `The diff was refused (${e.reason})` : "The diff could not be made";
          return undefined;
        });
      const refused = (await docker("exec", name + "-egress", "cat", "/tmp/refused").catch(() => "")).split("\n").filter(Boolean).slice(0, 64).map((line) => redact(line, secrets));
      const receipt: ContainmentReceipt = {
        version: 1,
        run: job.run,
        step: job.id,
        agent: job.scripts ? null : job.agent,
        image: this.image,
        proxyImage: this.proxyImage,
        base: job.base,
        allowedHosts: host ? [host] : [],
        refused,
        redactedFiles: saved?.redacted ?? [],
        diff: saved ? { sha256: createHash("sha256").update(saved.diff).digest("hex"), bytes: saved.diff.length } : null,
        startedAt,
        finishedAt: new Date().toISOString(),
      };
      const reply = redact(outcome.settled ? outcome.reply : outcome.reason, secrets);
      return {
        id: job.id,
        receipt,
        outcome: outcome.settled && !refusal ? "success" : "failure",
        reply: (refusal ?? reply).slice(0, job.role === "forecaster" ? MAX_REPORT : 4000),
        diff: (saved?.diff ?? removal)?.toString("base64"),
        ...(job.scripts ? { scripts } : {}),
      };
    } finally {
      await this.removeSession(id);
      await rm(join(this.root, id + ".step"), { force: true });
      this.steps.delete(job.id);
    }
  }
  attach(task: Stage, actor: string): TerminalView {
    const s = this.sessions.get(task);
    return s
      ? {
          state: s.paused ? "paused" : "running",
          run: s.id,
          // Normalized as the room displays it before removing the credential, so escape sequences cannot split a
          // value that the display would join again.
          output: redact(
            stripVTControlCharacters(s.tail.toString()).replace(/[\u0000-\u0008\u000b-\u001f]/g, ""),
            s.secrets,
            true,
          ).slice(-16384),
        }
      : { state: this.previous.has(task) ? "interrupted" : "idle", output: "" };
  }
  async apply(token: string) {
    const { payload: p } = await jwtVerify(token, Buffer.from(this.key), {
      algorithms: ["HS256"],
      audience: "room-runner",
      maxTokenAge: "15s",
      requiredClaims: ["exp", "iat", "sub", "jti"],
    });
    if (p.tenant !== this.tenant || p.project !== this.project)
      throw Error("Wrong scope");
    for (const [id, t] of this.seen) if (t < Date.now()) this.seen.delete(id);
    if (this.seen.has(p.jti!)) throw Error("Replay");
    this.seen.set(p.jti!, p.exp! * 1000);
    const task = Stage.parse(p.task),
      op = TerminalOp.parse(p.operation),
      actor = p.sub!;
    if (op.op === "attach") return { view: this.attach(task, actor) };
    if (p.role !== "owner" && p.role !== "operator") throw Error("Read only");
    if (op.op === "save") {
      const s = this.sessions.get(task);
      // An unbound run takes the change once the API has stored a diff for it. When a save's answer is lost, its
      // change stays a candidate until the API answers for that same save: stored binds the run, not stored drops
      // it, and while it is unknown no new save is exported, so no later save can outlive the candidate's answer.
      // A retry of that very save is its own answer: it keeps the candidate's change and settles it as it ends.
      if (s?.candidate && !s.change && s.candidate.save !== op.save) {
        const stored = await this.savedCheck?.(s.candidate.save);
        if (stored === undefined) throw new Refusal("unsettled");
        if (stored) s.change = s.candidate.change;
        s.candidate = undefined;
      }
      const change = s?.change ?? s?.candidate?.change ?? op.change;
      if (s && !change) throw new Refusal("unbound");
      const diff = await this.save(task);
      return {
        view: this.attach(task, actor),
        diff,
        change,
        base: s?.base,
        stored: () => {
          if (s) (s.change ??= change), (s.candidate = undefined);
        },
        unknown: () => s && !s.change && op.save && (s.candidate ??= { change: change!, save: op.save }),
        failed: () => {
          if (s && s.candidate?.save === op.save) s.candidate = undefined;
        },
      };
    }
    if (op.op === "start") await this.start(task, op.change);
    else {
      const s = this.sessions.get(task);
      if (!s) throw Error("Not running");
      if (op.op === "lease" || op.op === "takeover") {
        if (op.op === "lease" && s.lease && s.lease.until > Date.now())
          throw Error("Writer active");
        s.lease = { id: randomUUID(), actor, until: Date.now() + 60000 };
        return { view: { ...this.attach(task, actor), lease: s.lease.id } };
      } else if (op.op === "pause" || op.op === "resume") {
        await docker(op.op === "pause" ? "pause" : "unpause", "room-" + s.id);
        s.paused = op.op === "pause";
        s.lease = undefined;
      } else if ("lease" in op) {
        if (op.op === "resize")
          await this.resize(task, actor, op.lease, op.rows, op.cols);
        else if (op.op === "interrupt") this.interrupt(task, actor, op.lease);
        else this.input(task, actor, op.lease, op.data);
      }
    }
    return { view: this.attach(task, actor) };
  }

  private writer(task: Stage, actor: string, lease: string) {
    const s = this.sessions.get(task);
    if (
      !s ||
      s.paused ||
      !s.lease ||
      s.lease.actor !== actor ||
      s.lease.id !== lease ||
      s.lease.until <= Date.now()
    )
      throw Error("Writer lease required");
    return s;
  }

  input(task: Stage, actor: string, lease: string, data: string) {
    const s = this.writer(task, actor, lease);
    if (data.length > 1000 || s.io.writableLength > 4096)
      throw Error("Input congested");
    s.io.write(data);
  }

  async resize(
    task: Stage,
    actor: string,
    lease: string,
    rows: number,
    cols: number,
  ) {
    await resize("room-" + this.writer(task, actor, lease).id, rows, cols);
  }

  interrupt(task: Stage, actor: string, lease: string) {
    this.input(task, actor, lease, "\x03");
  }

    readonly starting = new Set<Stage>();
}
export async function serve() {
  const e = process.env;
  if(process.argv[2]==='capabilities'){console.log(JSON.stringify(await inspectAdapters(),null,2));return;}
  if(process.argv[2]==='prepare-fix') {
    const sha=process.argv[3];
    if(!/^[a-f0-9]{40}$/.test(sha)||!e.RUNNER_STATE||!e.RUNNER_REPO)throw Error('Configured local repository, state directory and exact release SHA required');
    const tenant=Id.parse(e.RUNNER_TENANT),project=Id.parse(e.RUNNER_PROJECT);
    const directory=join(resolve(e.RUNNER_STATE),tenant+'-'+project,'fix-'+randomUUID());
    const args=['-c','core.hooksPath=/dev/null','-C',resolve(e.RUNNER_REPO)];
    await run('/usr/bin/git',[...args,'merge-base','--is-ancestor',sha,'HEAD']);
    await run('/usr/bin/git',[...args,'worktree','add','--detach',directory,sha]);
    console.log(JSON.stringify({directory,base:sha,tenant,project,state:'manual-fix-review',sharedWrites:[]}));return;
  }
  const runner = new PairedRunner({
    root: e.RUNNER_STATE!,
    binary: e.CODEX_BINARY || "",
    image: e.RUNNER_IMAGE!,
    repo: e.RUNNER_REPO!,
    key: e.RUNNER_PAIR_KEY!,
    tenant: e.RUNNER_TENANT!,
    project: e.RUNNER_PROJECT!,
    override: e.RUNNER_TEMPLATE,
    proxyImage: e.RUNNER_PROXY_IMAGE!,
    credential: e.RUNNER_CREDENTIAL || undefined,
    egressStub: e.RUNNER_EGRESS_STUB || undefined,
    claude: e.CLAUDE_BINARY ? { binary: e.CLAUDE_BINARY, credential: e.RUNNER_CLAUDE_CREDENTIAL || undefined } : undefined,
    scripted: e.RUNNER_SCRIPTED_AGENT || undefined,
  });
  const base = new URL(e.ROOM_API!);
  if (
    base.protocol !== "https:" &&
    !(
      base.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)
    )
  )
    throw Error("HTTPS required");
  await runner.initialize();
  const qualified = new Set<string>([...runner.qualified].map((agent) => ROSTER_NAME[agent]));
  const roster = RunnerRoster.parse({
    ...Object.fromEntries((await inspectAdapters()).map(adapter => [adapter.name, qualified.has(adapter.name) ? 'supported' : adapter.version ? 'detected' : 'unavailable'])),
    Scripted: qualified.has('Scripted') ? 'supported' : 'unavailable',
  });
  const post = async (path: string, data: unknown) => {
    const r = await fetch(
      new URL(
        `/projects/${runner.tenant}/${runner.project}/runner/${path}`,
        base,
      ),
      {
        method: "POST",
        headers: { authorization: "Bearer " + runner.key },
        redirect: "error",
        // RUNNER_DIFF_TIMEOUT_MS exists only for the end-to-end test, which loses a diff's answer on purpose.
        signal: AbortSignal.timeout(path.startsWith("diff") || path === "step" ? Number(process.env.RUNNER_DIFF_TIMEOUT_MS ?? 30000) : 5000),
        body: data instanceof Buffer ? data : JSON.stringify(data),
      },
    );
    if (!r.ok) throw new GatewayError(r.status);
    return r.json();
  };
  runner.savedCheck = (save) =>
    post(`saved?artifact=${save}`, {}).then(
      (r: { stored: boolean | null }) => r.stored ?? undefined,
      () => undefined,
    );
  let head: string | undefined,
    headRead = 0,
    merges: string[] = [],
    holds: string[] = [],
    compared = "";
  for (;;) {
    try {
      // The commit new engine runs start from: the repository's HEAD, read again at most every five seconds.
      if (Date.now() - headRead > 5000) [head, headRead] = [await runner.git("rev-parse", "HEAD").catch(() => head), Date.now()];
      // Which of the merged changes the API asks after are in that commit: a clone may not have pulled a merge yet.
      if (compared !== [head, ...merges].join()) {
        const at = head;
        holds = [];
        if (at) for (const merge of merges) if (await runner.git("merge-base", "--is-ancestor", merge, at).then(() => true, () => false)) holds.push(merge);
        compared = [head, ...merges].join();
      }
      const { token, inbox, steps, merges: asked } = await post("poll", { roster, slots: runner.freeSlots, head, holds });
      merges = asked ?? [];
      // Steps run beside the poll loop, each answering on its own once its sandbox is gone.
      for (const job of (steps ?? []) as StepJob[])
        void runner.step(job).then(
          (result) => post("step", result),
          (error) => {
            if (!(error instanceof Refusal)) captureException(error);
            return post("step", { id: job.id, outcome: "failure", reply: error instanceof Refusal ? `Runner refused the step (${error.reason})` : "The runner could not run the step" });
          },
        ).catch((error) => captureException(error));
      if (token) {
        const { payload } = await jwtVerify(token, Buffer.from(runner.key), {
          algorithms: ["HS256"],
          audience: "room-runner",
        });
        let ack;
        try {
          const { view, diff, change, base, stored, unknown, failed } = await runner.apply(token);
          if (diff) {
            // 504 is the API's "uncertain"; a lost answer is too. Any other answer means nothing was stored.
            await post(`diff?job=${payload.jti}&change=${change}&base=${base}`, diff).catch((e) => {
              if (!(e instanceof GatewayError) || e.status === 504) unknown?.();
              else failed?.();
              throw e;
            });
            stored?.();
          }
          ack = { id: payload.jti, view };
        } catch (error) {
          if (error instanceof Refusal) ack = { id: payload.jti, failed: true, reason: error.reason };
          else {
            captureException(error);
            ack = { id: payload.jti, failed: true };
          }
        }
        await post("ack", ack);
      }
      for (const [task, s] of runner.sessions) {
        if (s.paused) continue;
        const name = "room-" + s.id;
        if (inbox?.[task]) {
          const child = spawn(
            "/usr/bin/docker",
            [
              "--host",
              "unix://" + socketPath,
              "exec",
              "-i",
              name,
              "/bin/sh",
              "-ec",
              "cat > /tmp/room-inbox.new && mv /tmp/room-inbox.new /tmp/room-inbox.json",
            ],
            { env: clean, stdio: ["pipe", "ignore", "ignore"], timeout: 1000 },
          );
          child.stdin.on("error", () => {});
          child.stdin.end(JSON.stringify(inbox[task]));
        }
        const reply = await docker(
          "exec",
          name,
          "/bin/sh",
          "-ec",
          "if ! test -f /tmp/room-sending.json; then test -f /tmp/room-reply.json && mv /tmp/room-reply.json /tmp/room-sending.json || exit 1; fi; head -c 4097 /tmp/room-sending.json",
        ).catch(() => "");
        if (reply && Buffer.byteLength(reply) <= 4096) {
          let command: unknown;
          try {
            command = JSON.parse(reply);
          } catch {
            // A parser error quotes the reply, so a malformed one is dropped without reaching an error report.
          }
          // Redacting decoded values catches a credential written with JSON escapes.
          if (command !== undefined)
            await post("message", { source: task, command: redactValues(command, s.secrets) });
          await docker("exec", name, "rm", "-f", "/tmp/room-sending.json");
        }
      }
    } catch (error) {
      // The SDK drops an event identical to the one before it, so an unreachable API is reported once, not every poll.
      captureException(error);
    }
    await wait(250);
  }
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  await serve();
/**
 * Whether every active swap area keeps its contents off a plain disk: none at all, a compressed-memory device (zram)
 * that writes nothing back or writes back only to protected storage, or storage on an encrypted device-mapper target
 * (dm-crypt), directly or through others stacked on it, such as LVM over LUKS. A swap file counts by the device its
 * file system is on; one whose device cannot be traced, such as on Btrfs, does not, and neither does a listing this
 * does not recognise.
 */
async function protectedSwap() {
  try {
    const [header, ...lines] = (await readFile("/proc/swaps", "utf8")).trim().split("\n");
    if (!/^Filename\s+Type\s+Size\s+Used\s+Priority$/.test(header!)) return false;
    for (const line of lines) {
      const [name, type, ...rest] = line.split(/\s+/) as [string, string, ...string[]];
      if (rest.length !== 3) return false;
      const device =
        type === "file"
          ? (({ dev }) => `/sys/dev/block/${Math.floor(dev / 256) & 0xfff}:${(dev & 0xff) | ((dev >> 12) & 0xfff00)}`)(await stat(name))
          : `/sys/class/block/${(await realpath(name)).split("/").pop()}`;
      if (!(await encryptedOrMemory(device))) return false;
    }
    return true;
  } catch {
    return false;
  }
}
async function encryptedOrMemory(device: string): Promise<boolean> {
  const block = await realpath(device);
  if (block.split("/").pop()!.startsWith("zram")) {
    // zram can write idle or incompressible pages back to a block device, which must then be protected itself.
    const backing = (await readFile(join(block, "backing_dev"), "utf8")).trim();
    return backing === "none" || encryptedOrMemory(`/sys/class/block/${(await realpath(backing)).split("/").pop()}`);
  }
  const uuid = await readFile(join(block, "dm", "uuid"), "utf8").catch(() => "");
  if (uuid.startsWith("CRYPT-")) return true;
  // A partition's parent device is one directory up; a device-mapper target's sources are its slaves.
  const slaves = uuid ? await readdir(join(block, "slaves")) : [];
  if (slaves.length) return (await Promise.all(slaves.map((n) => encryptedOrMemory(join(block, "slaves", n))))).every(Boolean);
  return false;
}
async function ownTmpfsDir(path: string) {
  try {
    const info = await lstat(path);
    return (
      info.isDirectory() &&
      info.uid === process.getuid!() &&
      (info.mode & 0o077) === 0 &&
      (await statfs(path)).type === 0x01021994 // TMPFS_MAGIC
    );
  } catch {
    return false;
  }
}
/** Removes each secret value; for a rolling tail, also a part cut off at either end. */
export function redact(text: string, secrets: string[], tail = false) {
  for (const secret of secrets) {
    text = text.split(secret).join(removed);
    if (tail)
      for (let k = secret.length - 1; k >= 4; k--) {
        if (text.startsWith(secret.slice(-k))) text = text.slice(k);
        if (text.endsWith(secret.slice(0, k))) text = text.slice(0, -k);
      }
  }
  return text;
}
function redactValues(value: unknown, secrets: string[]): unknown {
  if (typeof value === "string") return redact(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redactValues(v, secrets));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [redact(k, secrets), redactValues(v, secrets)]));
  return value;
}
/** Every string value of at least 8 characters in a JSON credential, or the whole trimmed file, longest first. */
export function secretsOf(content: string) {
  const values = new Set<string>();
  const visit = (v: unknown) => {
    if (typeof v === "string" && v.length >= 8) values.add(v);
    else if (v && typeof v === "object") Object.values(v).forEach(visit);
  };
  try {
    visit(JSON.parse(content));
  } catch {}
  if (content.trim().length >= 8) values.add(content.trim());
  return [...values].sort((a, b) => b.length - a.length);
}
export interface TerminalAdapter {
  probe(): Promise<string>;
  start(task: Stage): Promise<void>;
  input(task: Stage, actor: string, lease: string, data: string): void;
  resize(
    task: Stage,
    actor: string,
    lease: string,
    rows: number,
    cols: number,
  ): Promise<void>;
  interrupt(task: Stage, actor: string, lease: string): void;
  attach(task: Stage, actor: string): TerminalView;
}
export async function inspectAdapters() {
  const suite = ['probe','start','input','resize','interrupt','attach','headless'] as const;
  const registry = [ ['Claude Code','claude','https://code.claude.com/docs/en/headless'], ['Codex','codex','https://developers.openai.com/codex/noninteractive/'], ['Pi','pi','https://pi.dev/'], ['Antigravity','antigravity','https://antigravity.google/docs/home'], ['HEI','',''] ];
  return Promise.all(registry.map(async ([name,binary,docs]) => {
    const version = binary ? await exec(binary,['--version'],{env:{...clean,PATH:process.env.PATH},timeout:5000,maxBuffer:2048}).then(r=>r.stdout.trim().slice(0,128)).catch(()=>null) : null;
    return {name,docs:docs||null,version,receipt:null, qualified:false,actions:Object.fromEntries(suite.map(a=>[a,a==='probe' && version ? 'binary detected' : 'not sandbox-qualified'])),handoff:!binary?'Owner identification required':name==='Codex'?'Paired PTY is separate from vendor headless or session restoration':'Use the vendor interface and attach evidence in the task thread'};
  }));
}
