import { lookup, resolveTxt } from "node:dns/promises";
import { get } from "node:https";
import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type postgres from "postgres";
import { z } from "zod";
import { createRequire } from "node:module";
const searchExport = z.array(z.object({week: z.string().date().refine(day => new Date(day).getUTCDay() === 1, 'Expected Monday UTC'), clicks:z.number().int().nonnegative().safe(), impressions:z.number().int().nonnegative().safe()}).refine(row => row.clicks <= row.impressions)).min(1).max(52).refine(rows => new Set(rows.map(r => r.week)).size === rows.length, 'Duplicate weeks');

type Element = {
  text: string;
  getAttribute(key: string): string | undefined;
  querySelector(key: string): Element | null;
  querySelectorAll(key: string): Element[];
};
const parser = createRequire(process.cwd() + "/package.json")(
  "next/dist/compiled/node-html-parser",
) as { parse(html: string): Element };

const uuid = z.string().uuid(),
  text = z.string().trim().min(1).max(500);
export const growCommand = z.discriminatedUnion("op", [
  z.object({ op: z.literal("brief") }),
  z.object({
    op: z.literal("draft"),
    id: uuid,
    version: z.number().int(),
    text,
    search: searchExport.optional(),
    storyboard: text.optional(),
    media: z
      .array(
        z.object({
          id: z.string().regex(/^\d+$/),
          rights: text,
          alt: text,
          caption: text,
        }),
      )
      .max(4),
  }),
  z.object({
    op: z.literal("approve"),
    id: uuid,
    version: z.number().int(),
    when: z.string().datetime({ offset: true }),
    zone: text,
    previousWhen: z.string().datetime().optional(),
  }),
  z.object({ op: z.literal("insight"), id: uuid, note: text }),
  z.object({ op: z.literal("share"), id: uuid }),
  z.object({ op: z.literal("unshare"), id: uuid }),
]);
export const windowMs = 7 * 86400000;
export type Audit = Awaited<ReturnType<typeof auditPage>>;
export type Campaign = {
  id: string;
  tenant: string;
  project: string;
  release: string;
  change: string;
  source?: {change:string; sha:string; digest:string};
  destination: string;
  account: string;
  link: string;
  audit: Audit;
  brief: string;
  drafts: {
    version: number;
    text: string;
    media: { id: string; rights: string; alt: string; caption: string }[];
    author: string;
    search?: z.infer<typeof searchExport>;
    storyboard?: string;
  }[];
  approval?: { reviewer: string; when: string; zone: string; version: number };
  receipt?: { id: string; url: string; at: string; version: number };
  attemptedAt?: string;
  deliveryFailure?: string;
  visits: number | null;
  proposal?: {
    id: string;
    state: "proposed";
    note: string;
    at: string;
    sample: number | null;
    campaign: string;
    release: string;
    change: string;
    evidence: string;
  };
  share?: {
    token: string;
    url: string;
    at: string;
    title: string;
    checks: { name: string; passed: boolean }[];
    health: { status: number; observedAt: string };
    // Absent on receipts published before live observation existed; those were all sample.
    environment?: "sample" | "live";
    // The merge of the approved commit, when the live release served that.
    merged?: string;
  };
  shareLog?: { at: string; actor: string; action: "published" | "revoked" }[];
  state: "draft" | "scheduled" | "reconciliation" | "published" | "blocked";
};
export async function growSchema(db: postgres.Sql) {
  await db.begin(async (sql) => {
    await sql`select pg_advisory_xact_lock(67504128)`;
    await sql`create table if not exists grow_campaigns(id uuid primary key,tenant uuid not null,project uuid not null,release text not null,data jsonb not null,unique(tenant,project,release),foreign key(tenant,project) references projects(tenant_id,id) on delete cascade)`;
    await sql`create table if not exists grow_visits(campaign uuid references grow_campaigns on delete cascade,event uuid not null,primary key(campaign,event))`;
    await sql`create or replace function preserve_growth_receipt() returns trigger language plpgsql as $$ begin if old.data ? 'receipt' and old.data->'receipt' is distinct from new.data->'receipt' then raise exception 'Publication receipts cannot be replaced'; end if; return new; end $$`;
    await sql`create index if not exists grow_campaigns_share on grow_campaigns((data#>>'{share,token}'))`;
    await sql`create or replace trigger grow_receipt_guard before update on grow_campaigns for each row execute function preserve_growth_receipt()`;
  });
}
export function httpsUrl(raw: string) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    isIP(url.hostname) ||
    url.hostname.startsWith("[")
  )
    throw Error("HTTPS domain required");
  return url;
}
export function publicV4(ip: string) {
  const [a, b, c] = ip.split(".").map(Number);
  return (
    isIP(ip) === 4 &&
    !(
      [0, 10, 127].includes(a) ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && c === 113)
    )
  );
}
async function boundedPage(url: URL, signal: AbortSignal) {
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (!addresses.length || addresses.some((x) => !publicV4(x.address)))
    throw Error("Unsafe address");
  return new Promise<{
    status: number;
    body: string;
    headers: import("node:http").IncomingHttpHeaders;
  }>((ok, fail) => {
    const req = get(
      {
        hostname: addresses[0].address,
        servername: url.hostname,
        headers: { host: url.host, "user-agent": "ShipGroAudit" },
        agent: false,
        path: url.pathname + url.search,
        signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("error", fail);
        res.on("data", (b: Buffer) => {
          size += b.length;
          if (size > 512000) req.destroy(Error("Audit budget exceeded"));
          else chunks.push(b);
        });
        res.on("end", () =>
          ok({
            status: res.statusCode!,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    req.on("error", fail);
  });
}
// The owner proves control of a domain with the TXT record _shipgro.<domain> = project=<tenant>/<project>; Tend's live release URL uses the same proof.
export function hasDomainProof(records: string[][], tenant: string, project: string) {
  return records.some((v) => v.join("") === `project=${tenant}/${project}`);
}
export async function auditPage(
  raw: string,
  tenant: string,
  project: string,
  commits: string[],
) {
  const page = httpsUrl(raw),
    signal = AbortSignal.timeout(6000);
  const collect = async () => {
    if (!hasDomainProof(await resolveTxt("_shipgro." + page.hostname), tenant, project))
      throw Error("Domain proof missing");
    const robotsUrl = new URL("/robots.txt", page),
      robots = await boundedPage(robotsUrl, signal);
    // Conservative policy: never crawl when any group restricts crawling or requests a delay.
    if (
      robots.status !== 404 &&
      (robots.status !== 200 ||
        /^\s*(?:disallow|crawl-delay)\s*:\s*[^#\s]/im.test(robots.body))
    )
      throw Error("Robots policy blocks audit");
    const result = await boundedPage(page, signal);
    if (result.status !== 200 || !commits.includes(String(result.headers["x-release-sha"])))
      throw Error("Released page not confirmed");
    const doc = parser.parse(result.body),
      sitemapUrl = new URL(
        robots.body.match(/^\s*sitemap:\s*(\S+)/im)?.[1] ?? "/sitemap.xml",
        page,
      );
    if (
      sitemapUrl.origin !== page.origin ||
      sitemapUrl.username ||
      sitemapUrl.password
    )
      throw Error("Foreign sitemap");
    const sitemap = await boundedPage(sitemapUrl, signal);
    return {
      url: page.href,
      at: new Date().toISOString(),
      scope: "one released HTML page",
      sample: 1,
      status: result.status,
      title: doc.querySelector("title")?.text.slice(0, 500) ?? null,
      description:
        doc
          .querySelector('meta[name="description"]')
          ?.getAttribute("content")
          ?.slice(0, 1000) ?? null,
      canonical:
        doc
          .querySelector('link[rel="canonical"]')
          ?.getAttribute("href")
          ?.slice(0, 2000) ?? null,
      robots: {
        url: robotsUrl.href,
        status: robots.status,
        meta:
          doc.querySelector('meta[name="robots"]')?.getAttribute("content") ??
          null,
        header: result.headers["x-robots-tag"] ?? null,
      },
      sitemap: {
        url: sitemapUrl.href,
        status: sitemap.status,
        listed:
          sitemap.status === 200
            ? parser
                .parse(sitemap.body)
                .querySelectorAll("loc")
                .some((loc: { text: string }) => loc.text.trim() === page.href)
            : null,
      },
    };
  };
  return Promise.race([
    collect(),
    new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(Error("Audit timed out")), {
        once: true,
      }),
    ),
  ]);
}
export function propose(c: Campaign, note: string) {
  if (!c.receipt) throw Error("Missing receipt");
  c.proposal ??= {
    id: randomUUID(),
    state: "proposed",
    note,
    at: new Date().toISOString(),
    sample: c.visits,
    campaign: c.id,
    release: c.release,
    change: c.change,
    evidence: c.receipt.url,
  };
}
export function revise(
  c: Campaign,
  cmd: Exclude<z.infer<typeof growCommand>, { op: "brief" | "share" | "unshare" }>,
  actor: string,
) {
  if (cmd.op === "insight") {
    propose(c, cmd.note);
    return;
  }
  const last = c.drafts.at(-1)!;
  const reschedule = cmd.op === 'approve' && c.state === 'scheduled' && c.approval !== undefined && cmd.previousWhen === c.approval.when;
  if ((!reschedule && c.state !== 'draft') || cmd.version !== last.version)
    throw Error("Stale draft");
  if (cmd.op === "draft") {
    c.drafts.push({
      version: last.version + 1,
      text: cmd.text,
      media: cmd.media,
      author: actor,
      search: cmd.search ?? last.search,
      storyboard: cmd.storyboard ?? last.storyboard,
    });
    return;
  }
  new Intl.DateTimeFormat("en", { timeZone: cmd.zone });
  if (last.author === actor || Date.parse(cmd.when) <= Date.now())
    throw Error("Independent review and future instant required");
  c.approval = {
    reviewer: actor,
    version: last.version,
    when: new Date(cmd.when).toISOString(),
    zone: cmd.zone,
  };
  c.state = "scheduled";
}
export function releaseKey(change: string, sha: string, digest: string) {
  return createHash("sha256")
    .update(JSON.stringify([change, sha, digest]))
    .digest("hex");
}
export interface PublishingDestination {
  send(c: Campaign): Promise<NonNullable<Campaign["receipt"]>>;
}
export function mastodon(
  origin: string,
  account: string,
  token: string,
  localStub = false,
): PublishingDestination {
  const checkedUrl = localStub ? localStubUrl : httpsUrl;
  const base = checkedUrl(origin).origin;
  const api = async (path: string, options: RequestInit = {}) => {
    const r = await fetch(base + path, {
      ...options,
      headers: { ...options.headers, authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    }).catch(() => { const sending = options.method === 'POST'; throw new DestinationFailure(sending ? 'ambiguous' : 'disconnect', sending); });
    if (!r.ok) {
        if (r.status === 401 || r.status === 403) throw new DestinationFailure('credentials', false);
        if (r.status === 429) throw new DestinationFailure('rate_limit', false);
        const ambiguous = options.method === 'POST' && r.status >= 500;
        throw new DestinationFailure(ambiguous ? 'ambiguous' : 'rejected', ambiguous);
      }
    return r.json();
  };
  return {
    async send(c) {
      if (
        c.destination !== base ||
        c.account !== account ||
        c.state !== "reconciliation" ||
        !c.approval
      )
        throw Error("Unauthorized destination");
      const me = await api("/api/v1/accounts/verify_credentials");
      if (me.id !== account || !me.locked)
        throw Error("Private test account required");
      const d = c.drafts.at(-1)!;
      if (d.version !== c.approval.version) throw Error("Approval mismatch");
      const ids = d.media.map(m => m.id);
      if (new Set(ids).size !== ids.length || ids.length > 4) throw Error('Invalid Mastodon attachment count');
      for (const m of d.media) {
        const attachment = await api("/api/v1/media/" + m.id);
        if (attachment.id !== m.id || !['image','video','gifv','audio'].includes(attachment.type) || (attachment.type !== 'image' && ids.length !== 1)) throw Error('Unsupported Mastodon media combination');
        if (attachment.description !== m.alt) throw Error("Alt text mismatch");
      }
      const status = [
        d.text,
        ...d.media.map((m) => m.caption),
        "Release " + c.release,
        c.link,
      ].join("\n");
      const post = await api("/api/v1/statuses", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": c.id,
        },
        body: JSON.stringify({
          status,
          visibility: "private",
          media_ids: d.media.map((m) => m.id),
        }),
      });
      if (
        post.visibility !== "private" ||
        post.account?.id !== account ||
        !post.id ||
        checkedUrl(post.url).origin !== base ||
        !Number.isFinite(Date.parse(post.created_at))
      )
        throw Error("Receipt mismatch");
      return {
        id: String(post.id),
        url: post.url,
        at: new Date(post.created_at).toISOString(),
        version: d.version,
      };
    },
  };
}
export async function save(sql: postgres.TransactionSql, c: Campaign) {
  await sql`update grow_campaigns set data=${sql.json(JSON.parse(JSON.stringify(c)))} where id=${c.id} and tenant=${c.tenant} and project=${c.project}`;
}
export class DestinationFailure extends Error {
  readonly ambiguous: boolean;
  constructor(reason: 'credentials' | 'rate_limit' | 'disconnect' | 'ambiguous' | 'rejected', ambiguous: boolean) { super(reason); this.ambiguous = ambiguous; }
}
export function localStubUrl(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password) throw Error('Explicit loopback HTTP stub required');
  return url;
}

