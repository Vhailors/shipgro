// Runs inside the runner-owned proxy container, never inside a session. It is mounted read-only and started with
// `node /egress.ts`, so it imports nothing outside Node itself.
import { createServer, type IncomingMessage } from "node:http";
import { BlockList, connect, isIP, type Socket } from "node:net";
import { lookup } from "node:dns/promises";
import type { Duplex } from "node:stream";
import { appendFileSync } from "node:fs";

const allowed = new Set((process.env.EGRESS_ALLOW ?? "").split(",").filter(Boolean));
// Test-only: send every admitted connection to this host:port instead of resolving the allowed name.
const stub = process.env.EGRESS_STUB?.match(/^([A-Za-z0-9.-]+):(\d{1,5})$/);

// Only public addresses are dialed, under the same policy the release observer uses (packages/tend/src/live.ts and
// publicV4 in packages/grow/src/campaigns.ts, copied because this file imports nothing): the runner's host, its
// networks and every private, shared, documentation, benchmarking, relay, multicast or reserved range are refused, so
// DNS cannot point the proxy at a local service. Public IPv6 is global unicast outside its special-purpose blocks.
function publicV4(ip: string) {
  const [a, b, c] = ip.split(".").map(Number) as [number, number, number];
  return !(
    [0, 10, 127].includes(a) ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0 && c === 113)
  );
}
const global6 = new BlockList(), special6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["3fff::", 20], ["2002::", 16]] as const)
  special6.addSubnet(net, bits, "ipv6");
const isPublic = (ip: string) =>
  isIP(ip) === 4 ? publicV4(ip) : isIP(ip) === 6 && global6.check(ip, "ipv6") && !special6.check(ip, "ipv6");
// One deadline covers the name lookup and every connection attempt, so a slow resolver or unreachable addresses
// cannot hold a client slot open. Each attempt gets an equal share of the time left, so an address that never
// answers still leaves time to try the others.
const DEADLINE_MS = 30000;

const server = createServer((_, res) => {
  res.writeHead(405).end();
});
// The runner reads this file into the step's containment receipt: one line per refused target, as the client named it.
// Each target is written once, so an agent retrying one host cannot fill the receipt's 64 lines and hide the others.
const refusals = process.env.EGRESS_LOG;
const logged = new Set<string>();
function record(target: string | undefined) {
  const line = (target ?? "").replace(/[^\x21-\x7e]/g, "?").slice(0, 300);
  if (!refusals || logged.size >= 64 || logged.has(line)) return;
  logged.add(line);
  try {
    appendFileSync(refusals, line + "\n");
  } catch {}
}
function refuse(client: Duplex, status: string) {
  client.on("error", () => {});
  client.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
server.on("connect", (req: IncomingMessage, client: Duplex, head: Buffer) => {
  let done = false, attempt: Socket | undefined;
  const until = Date.now() + DEADLINE_MS;
  const timer = setTimeout(() => fail("504 Gateway Timeout"), DEADLINE_MS);
  const fail = (status?: string) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    attempt?.destroy();
    if (status && !client.destroyed) refuse(client, status);
    else client.destroy();
  };
  client.on("error", () => fail());
  client.on("close", () => fail());
  // Exact lowercase name and port 443 only: no IP literal, userinfo, other port or trailing dot can match.
  const target = /^([a-z0-9.-]+):443$/.exec(req.url ?? "");
  if (!target || !allowed.has(target[1]!)) {
    record(req.url);
    return fail("403 Forbidden");
  }
  const dial = (addresses: [string, number][]) => {
    const [next, ...rest] = addresses;
    if (done) return;
    if (!next) return fail("502 Bad Gateway");
    const upstream = (attempt = connect(next[1], next[0]));
    upstream.setTimeout(Math.max(1, (until - Date.now()) / (rest.length + 1)), () => upstream.destroy(Error("timeout")));
    upstream.once("error", () => dial(rest));
    upstream.once("connect", () => {
      upstream.setTimeout(0);
      upstream.removeAllListeners("error");
      done = true;
      clearTimeout(timer);
      relay(client, head, upstream);
    });
  };
  if (stub) return dial([[stub[1]!, Number(stub[2])]]);
  lookup(target[1]!, { all: true, verbatim: true }).then(
    (found) => {
      // Every address must be public; one that is not means the name is not the model host as the operator knows it.
      if (!found.length || found.some((a) => !isPublic(a.address))) {
        record(req.url);
        return fail("403 Forbidden");
      }
      dial(found.map((a) => [a.address, 443]));
    },
    () => fail("502 Bad Gateway"),
  );
});
function relay(client: Duplex, head: Buffer, upstream: Socket) {
  client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
  if (head.length) upstream.write(head);
  upstream.pipe(client);
  client.pipe(upstream);
  upstream.on("error", () => client.destroy());
  client.on("error", () => upstream.destroy());
  client.on("close", () => upstream.destroy());
  upstream.on("close", () => client.destroy());
}
server.maxConnections = 64;
server.on("clientError", (_, socket) => socket.destroy());
server.listen(Number(process.env.EGRESS_PORT ?? 3128), "0.0.0.0");
