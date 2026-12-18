import { Resolver } from "node:dns/promises";
import { request as httpRequest, type ClientRequest, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList } from "node:net";
import { hasDomainProof, httpsUrl, localStubUrl, publicV4 } from "../../grow/src/campaigns.ts";
import type { Probe } from "./decisions.ts";

export type LiveNet = { resolver: Resolver; stub?: URL };

// TEND_DNS_SERVER and TEND_LIVE_STUB_ORIGIN exist for tests (ADR 0003): the stub only replaces the final
// connection, after the TXT proof and public-address checks have passed against the configured resolver.
export function liveNet(env: NodeJS.ProcessEnv): LiveNet {
  const resolver = new Resolver({ timeout: 3000, tries: 2 });
  if (env.TEND_DNS_SERVER) resolver.setServers([env.TEND_DNS_SERVER]);
  return { resolver, stub: env.TEND_LIVE_STUB_ORIGIN ? localStubUrl(env.TEND_LIVE_STUB_ORIGIN) : undefined };
}

// Public IPv6 is global unicast (2000::/3) outside the special-purpose blocks inside it: IETF protocol assignments
// (2001::/23: Teredo, benchmarking, ORCHID and others), documentation (2001:db8::/32 and 3fff::/20) and 6to4
// (2002::/16). Mapped, NAT64, unique-local and link-local addresses all fall outside 2000::/3.
const global6 = new BlockList(), special6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["3fff::", 20], ["2002::", 16]] as const)
  special6.addSubnet(net, bits, "ipv6");
const public6 = (ip: string) => global6.check(ip, "ipv6") && !special6.check(ip, "ipv6");

const answers = (lookup: Promise<string[]>) =>
  lookup.catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENODATA" || e.code === "ENOTFOUND") return [] as string[];
    throw e;
  });

export async function checkTarget(raw: string, tenant: string, project: string, net: LiveNet) {
  const url = httpsUrl(raw);
  if (url.search || url.hash) throw Error("Release URL takes no query or fragment");
  if (!hasDomainProof(await net.resolver.resolveTxt("_shipgro." + url.hostname), tenant, project))
    throw Error("Domain proof missing");
  const [v4, v6] = await Promise.all([answers(net.resolver.resolve4(url.hostname)), answers(net.resolver.resolve6(url.hostname))]);
  if (!v4.length && !v6.length) throw Error("No address");
  if (v4.some((a) => !publicV4(a)) || v6.some((a) => !public6(a))) throw Error("Unsafe address");
  return { url, address: v4[0] ?? v6[0]! };
}

// Connects to an address that checkTarget accepted while verifying the certificate against the URL's host name,
// so a DNS change between the check and the request cannot redirect the probe. Redirects are not followed and
// only the status and X-Release-Sha are read. port and ca exist for a local TLS test.
export function pinnedRequest(url: URL, address: string, tls: { port?: number; ca?: string } = {}, timeoutMs = 5000) {
  return httpsRequest({ ...requestOptions(url, timeoutMs), hostname: address, port: tls.port ?? 443, servername: url.hostname, ca: tls.ca });
}
function requestOptions(url: URL, timeoutMs: number): RequestOptions {
  return {
    method: "GET",
    path: url.pathname,
    headers: { host: url.host, "user-agent": "ShipgroTend" },
    agent: false,
    signal: AbortSignal.timeout(timeoutMs),
  };
}
export function readRelease(req: ClientRequest) {
  return new Promise<{ status: number; sha: string | null }>((ok, fail) => {
    req.on("response", (res) => {
      const sha = res.headers["x-release-sha"];
      ok({ status: res.statusCode!, sha: typeof sha === "string" ? sha : null });
      res.destroy();
    });
    req.on("error", fail);
    req.end();
  });
}

// Each attempt re-checks the proof and every address before connecting. The observation deadline bounds the
// whole attempt: DNS that outlasts it ends the attempt, and no connection opens once it has passed.
export async function probeLive(raw: string, tenant: string, project: string, net: LiveNet, deadline: number): Promise<Probe> {
  const at = () => new Date().toISOString(), left = () => deadline - Date.now();
  try {
    if (left() <= 0) throw Error("window ended");
    let timer: NodeJS.Timeout | undefined;
    const { url, address } = await Promise.race([
      checkTarget(raw, tenant, project, net),
      new Promise<never>((_, fail) => (timer = setTimeout(() => fail(Error("window ended")), left()))),
    ]).finally(() => clearTimeout(timer));
    const timeoutMs = Math.min(5000, left());
    if (timeoutMs <= 0) throw Error("window ended");
    const req = net.stub
      ? httpRequest({ ...requestOptions(url, timeoutMs), hostname: net.stub.hostname, port: net.stub.port })
      : pinnedRequest(url, address, {}, timeoutMs);
    return { ...(await readRelease(req)), at: at() };
  } catch (error) {
    return { status: 0, sha: null, error: String((error as Error)?.message ?? error).slice(0, 200), at: at() };
  }
}
