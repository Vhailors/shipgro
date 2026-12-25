import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { ShipReceipt } from "../../contracts/src/receipt.ts";
import { releaseCommits, type Tend } from "../../tend/src/decisions.ts";
import { httpsUrl, windowMs, type Campaign } from "./campaigns.ts";

export const tokenPattern = /^[A-Za-z0-9_-]{32}$/;

// Publishing snapshots what the public page needs from Tend, because Tend keeps
// only the latest observation and a later release would otherwise erase it.
export function publishReceipt(c: Campaign, tend: Tend | undefined, title: string, actor: string, origin: string) {
  const source = c.source, active = tend?.active, seen = tend?.observation;
  if (c.state !== "published" || !c.receipt || c.share || !source) throw Error("Not publishable");
  if (
    !active || !seen ||
    active.change !== source.change || active.sha !== source.sha || active.digest !== source.digest ||
    seen.digest !== source.digest || seen.status !== 200 || tend.incident || tend.observing ||
    (seen.environment === "live" && !releaseCommits(tend, active).includes(seen.sha ?? ""))
  )
    throw Error("Release health not confirmed");
  const token = randomBytes(24).toString("base64url"), at = new Date().toISOString();
  c.share = {
    token,
    url: new URL("/r/" + token, origin).href,
    at,
    title,
    checks: tend.sources
      .filter((x) => x.kind === "gate" && x.sha === source.sha)
      .slice(0, 20)
      .map((x) => ({ name: x.title.slice(0, 200), passed: x.passed === true })),
    health: { status: seen.status, observedAt: seen.at },
    environment: seen.environment ?? "sample",
    ...(seen.environment === "live" && seen.sha && seen.sha !== source.sha ? { merged: seen.sha } : {}),
  };
  (c.shareLog ??= []).push({ at, actor, action: "published" });
}

export function revokeReceipt(c: Campaign, actor: string) {
  if (!c.share) throw Error("Not published");
  delete c.share;
  (c.shareLog ??= []).push({ at: new Date().toISOString(), actor, action: "revoked" });
}

export function receiptView(c: Campaign): ShipReceipt {
  const share = c.share!, post = new URL(c.receipt!.url);
  return ShipReceipt.parse({
    version: 1,
    // Live only when Tend observed this release's commit on the owner's live URL (ADR 0005, PR-12).
    environment: share.environment ?? "sample",
    title: share.title,
    commit: c.source!.sha,
    ...(share.merged ? { merged: share.merged } : {}),
    checks: share.checks,
    release: c.source!.digest,
    health: share.health,
    post: { url: post.origin + post.pathname, publishedAt: c.receipt!.at },
    visits: { count: c.visits, windowEnds: new Date(Date.parse(c.receipt!.at) + windowMs).toISOString() },
    nextTask: c.proposal ? { title: c.proposal.note } : null,
    publishedAt: share.at,
  });
}

export const escape = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export type Footer = { name: string; source: string | null };
export function footer(env: NodeJS.ProcessEnv): Footer {
  // "Open source" may be claimed only once a public source link exists (ADR 0006); until then the footer names the self-host command alone.
  return {
    name: env.PREVIEW_DISPLAY_NAME || "Private preview",
    source: env.RECEIPT_SOURCE_URL ? httpsUrl(env.RECEIPT_SOURCE_URL).href : null,
  };
}

function lines(r: ShipReceipt) {
  const passed = r.checks.filter((c) => c.passed).length;
  return {
    checks: r.checks.length ? `${passed} of ${r.checks.length} passed` : "No checks recorded",
    health: r.health.status === 200 ? "Healthy · HTTP 200" : `HTTP ${r.health.status}`,
    visits:
      r.visits.count === null
        ? "Not measured"
        : `${r.visits.count} consented ${r.visits.count === 1 ? "visit" : "visits"} in 7 days`,
    next: r.nextTask?.title ?? "None proposed yet",
  };
}

export function receiptHtml(r: ShipReceipt, f: Footer, image: string) {
  const l = lines(r);
  const row = (k: string, v: string, mono = false) =>
    `<div class="row"><dt>${escape(k)}</dt><dd${mono ? ' class="mono"' : ""}>${v}</dd></div>`;
  const credit = f.source
    ? `${escape(f.name)} · Open source · <a href="${escape(f.source)}">Self-host in one command</a>`
    : `${escape(f.name)} · Self-host with one command: <code>npm run selfhost</code>`;
  const description = `${l.health} · ${l.checks} · ${l.visits}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escape(r.title)} · Ship receipt</title><meta property="og:title" content="${escape(r.title)}"><meta property="og:description" content="${escape(description)}"><meta property="og:image" content="${escape(image)}"><meta name="twitter:card" content="summary_large_image"><style>
:root{color-scheme:light dark;--bg:#f6f4ef;--fg:#16161a;--muted:#5c5b66;--line:#d9d6cc;--ok:#0b7a4b;--card:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#111116;--fg:#f1efe9;--muted:#a3a1ad;--line:#2c2c35;--ok:#3ccf8e;--card:#191920}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:40px 16px}
.label{font:600 12px/1 ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
h1{font-size:clamp(26px,5vw,38px);line-height:1.15;margin:12px 0 24px}
.sample{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:4px 10px;font-size:13px;color:var(--muted)}
dl{margin:0;background:var(--card);border:1px solid var(--line);border-radius:14px}
.row{display:grid;grid-template-columns:9rem 1fr;gap:12px;padding:14px 18px;border-top:1px solid var(--line)}.row:first-child{border-top:0}
dt{color:var(--muted)}dd{margin:0;overflow-wrap:anywhere}.mono{font-family:ui-monospace,monospace;font-size:14px}
.ok{color:var(--ok);font-weight:600}.live{color:var(--ok);border-color:currentColor}a{color:inherit}
footer{margin-top:28px;font-size:14px;color:var(--muted)}
@media (max-width:480px){.row{grid-template-columns:1fr;gap:2px}}
</style></head><body><main>
<p class="label">Ship receipt</p>
<h1>${escape(r.title)}</h1>
${r.environment === "live" ? '<p class="sample live">Live: Tend observed this commit' + (r.merged ? ", as merged," : "") + ' on the live release</p>' : '<p class="sample">Sample: recorded on a local preview, not a live deployment</p>'}
<dl>
${row("Commit", escape(r.commit), true)}${r.merged ? "\n" + row("Merged as", escape(r.merged), true) : ""}
${row("Checks", escape(l.checks) + (r.checks.length ? " · " + r.checks.map((c) => escape(c.name)).join(", ") : ""))}
${row("Release", escape(r.release), true)}
${row("Health", `<span class="${r.health.status === 200 ? "ok" : ""}">${escape(l.health)}</span> · observed ${escape(r.health.observedAt)}`)}
${row("Post", `<a href="${escape(r.post.url)}" rel="noopener noreferrer">${escape(r.post.url)}</a> · ${escape(r.post.publishedAt)}`)}
${row("Visits", escape(l.visits) + (r.visits.count === null ? "" : ` · window ends ${escape(r.visits.windowEnds)}`))}
${row("Next task", escape(l.next))}
</dl>
<footer><p>Published ${escape(r.publishedAt)}. It can be taken down at any time.</p><p>${credit}</p></footer>
</main></body></html>`;
}

// The image library fetches any glyph its bundled font lacks from Google Fonts or jsDelivr,
// sending the text; the owner chose to leave such characters out of the picture instead.
let glyphs: Set<number> | undefined;
function fontGlyphs(font: Buffer) {
  const cps = new Set<number>(), tables = font.readUInt16BE(4);
  let cmap = 0;
  for (let i = 0; i < tables; i++)
    if (font.toString("ascii", 12 + i * 16, 16 + i * 16) === "cmap") cmap = font.readUInt32BE(20 + i * 16);
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i++) {
    const at = cmap + font.readUInt32BE(cmap + 8 + i * 8);
    if (font.readUInt16BE(at) !== 4) continue;
    const segments = font.readUInt16BE(at + 6) / 2, ends = at + 14, starts = ends + segments * 2 + 2;
    for (let s = 0; s < segments; s++)
      for (let c = font.readUInt16BE(starts + s * 2); c <= font.readUInt16BE(ends + s * 2) && c < 0xffff; c++) cps.add(c);
  }
  return cps;
}
const drawable = (s: string) =>
  [...s].filter((ch) => glyphs!.has(ch.codePointAt(0)!)).join("").replace(/\s+/g, " ").trim();

type Node = { type: string; props: { style?: Record<string, unknown>; children?: unknown } };
const el = (style: Record<string, unknown>, children: unknown): Node => ({
  type: "div",
  props: { style: { display: "flex", ...style }, children: typeof children === "string" ? drawable(children) : children },
});
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export async function receiptImage(r: ShipReceipt, f: Footer) {
  const og = createRequire(process.cwd() + "/package.json").resolve("next/dist/compiled/@vercel/og/index.node.js");
  glyphs ??= fontGlyphs(readFileSync(join(dirname(og), "Geist-Regular.ttf")));
  const l = lines(r);
  const fact = (k: string, v: string, color = "#f1efe9") =>
    el({ flexDirection: "column", width: "50%", padding: "14px 0" }, [
      el({ fontSize: 22, color: "#9a98a6" }, k),
      el({ fontSize: 30, color, marginTop: 4 }, v),
    ]);
  const tree = el(
    { width: "100%", height: "100%", flexDirection: "column", background: "#111116", padding: "52px 64px" },
    [
      el({ justifyContent: "space-between", fontSize: 22, color: "#9a98a6", letterSpacing: 2 }, [
        el({}, "SHIP RECEIPT"),
        r.environment === "live" ? el({ color: "#3ccf8e" }, "LIVE · OBSERVED BY COMMIT") : el({ color: "#f5c451" }, "SAMPLE · LOCAL PREVIEW"),
      ]),
      el({ fontSize: 52, color: "#ffffff", marginTop: 18, lineHeight: 1.15 }, clip(r.title, 70)),
      el({ flexWrap: "wrap", marginTop: 22 }, [
        fact("Commit", r.commit.slice(0, 12)),
        fact("Release", r.release.slice(0, 19)),
        fact("Checks", l.checks),
        fact("Health", l.health, r.health.status === 200 ? "#3ccf8e" : "#ff7a6b"),
        fact("Visits", l.visits),
        fact("Next task", clip(l.next, 34)),
      ]),
      el({ marginTop: "auto", fontSize: 22, color: "#9a98a6" }, f.source ? `${f.name} · Open source · Self-host in one command` : `${f.name} · Self-host with one command: npm run selfhost`),
    ],
  );
  const { ImageResponse } = (await import(og)) as { ImageResponse: new (node: unknown, options: { width: number; height: number }) => Response };
  return Buffer.from(await new ImageResponse(tree, { width: 1200, height: 630 }).arrayBuffer());
}
