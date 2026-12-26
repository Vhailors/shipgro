// Run before Next discovers routes or copies public files. Only the publisher supplies trusted TSX.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { PHASE_PRODUCTION_BUILD } from "next/constants.js";

const origin = "https://shipgro.raijuna.com";
const root = "../../blog-release";
const registry = "app/blog/released.ts";
const articles = "app/blog/_released";
const art = "public/blog";
const baseline = "which-commit-is-running-in-production";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const validHash = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
function requireRelease(ok, message) {
  if (!ok) throw new Error(`Blog release refused: ${message}`);
}

// Enumerate rather than opening paths supplied by the manifest. Reject links and extra files.
function* walk(dir, prefix = "") {
  for (const entry of readdirSync(dir + "/" + prefix, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) yield* walk(dir, path + "/");
    else {
      requireRelease(entry.isFile(), "unexpected file type");
      yield path;
    }
  }
}

const csv = process.env.RAIJUNA_BLOG_RELEASES || "";
const hashes = csv ? csv.split(",") : [];
const remaining = new Set(hashes);
const building = process.argv[2] === PHASE_PRODUCTION_BUILD;
const site = process.env.SITE_URL?.trim();
const ownSite = site && URL.canParse(site) && new URL(site).origin === origin;
if (building && process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL === new URL(origin).host) {
  requireRelease(ownSite, "missing canonical site");
}
requireRelease(hashes.every(validHash) && remaining.size === hashes.length, "invalid digest list");
requireRelease(!csv || (building && ownSite && process.env.VERCEL_ENV === "production"), "not a production build");


const paths = new Set();
if (stat(root)) {
  requireRelease(stat(root).isDirectory(), "invalid input root");
  for (const path of walk(root)) paths.add(path);
}
const files = new Map();
const imports = [];
const posts = [];
const slugs = new Set([baseline]);
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
for (const path of [...paths].sort()) {
  const match = /^shipgro\/(\d{4}-\d{2}-\d{2})\/manifest\.json$/.exec(path);
  if (!match) continue;
  const date = match[1];
  const bytes = readFileSync(`${root}/${path}`);
  requireRelease(remaining.delete(digest(bytes)), "unselected manifest");
  paths.delete(path);
  const packet = JSON.parse(bytes);
  requireRelease(packet.site === "shipgro" && packet.date === date && date <= today &&
    new Date(date).toISOString().slice(0, 10) === date, "wrong site or date");
  requireRelease([packet.draft_sha256, packet.facts_sha256, packet.review_sha256].every(validHash), "missing review evidence");
  const slug = new URL(packet.url).pathname.split("/").at(-1);
  requireRelease(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && packet.url === `${origin}/blog/${slug}` &&
    !slugs.has(slug), "wrong or duplicate URL");
  slugs.add(slug);
  const article = `apps/web/app/blog/articles/${slug}.tsx`;
  requireRelease(Object.hasOwn(packet.files, article), "missing article");
  for (const [target, hash] of Object.entries(packet.files)) {
    const source = `shipgro/${date}/files/${target}`;
    requireRelease(paths.delete(source), "missing packet file");
    const isArt = target.startsWith(`apps/web/public/blog/${slug}/`) &&
      /^[a-z0-9-]+\.(?:png|webp|jpe?g|avif)$/.test(target.slice(target.lastIndexOf("/") + 1)) &&
      target.split("/").length === 6;
    requireRelease(target === article || isArt, "unsupported target");
    const content = readFileSync(`${root}/${source}`);
    requireRelease(digest(content) === hash, "file digest mismatch");
    files.set(target === article ? `${articles}/${slug}.tsx` : target.slice("apps/web/".length), content);
  }
  const name = `post${posts.length}`;
  imports.push(`import { post as ${name} } from "./_released/${slug}";`);
  posts.push(`checked(${name}, "${slug}", "${date}")`);
}
requireRelease(!remaining.size && !paths.size, "incomplete selection or extra files");

// Even a code-only rebuild must retain every URL in the current site's complete feed.
if (building && ownSite) {
  const response = await fetch(`${origin}/feed.xml`, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000) });
  const feed = await response.text();
  const live = [...feed.matchAll(/<guid>([^<]+)<\/guid>/g)].map((match) => match[1]);
  requireRelease(response.ok && feed.trimEnd().endsWith("</channel></rss>") && live.includes(`${origin}/blog/${baseline}`) &&
    live.length === feed.split("<item>").length - 1, "cannot confirm live posts");
  const urls = new Set([...slugs].map((slug) => `${origin}/blog/${slug}`));
  requireRelease(live.every((url) => urls.has(url)), "would drop a live post");
}

if (posts.length) {
  files.set(registry, `import type { Post } from "./posts";
${imports.join("\n")}
function checked(post: Post, slug: string, date: string) {
  if (post.slug !== slug || post.date !== date) throw new Error("Blog metadata mismatch");
  return post;
}
export const released: Post[] = [${posts.join(", ")}];
`);
}

// Next can load the build config more than once. Only reuse byte-identical output.
for (const dir of [articles, art]) {
  if (!stat(dir)) continue;
  requireRelease(stat(dir).isDirectory(), "invalid output directory");
  for (const path of walk(dir)) requireRelease(files.has(`${dir}/${path}`), "stale release output");
}
requireRelease(!stat(registry) || files.has(registry), "stale registry");
for (const [path, content] of files) {
  if (stat(path)) {
    requireRelease(stat(path).isFile() && readFileSync(path).equals(Buffer.from(content)), "changed release output");
  } else {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { flag: "wx" });
  }
}
