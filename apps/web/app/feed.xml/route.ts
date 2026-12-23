import { about, posts, postPath } from "../blog/posts";
import { siteUrl } from "../site";
import { displayName } from "../worlds/Brand";

export const dynamic = "force-static";

const escape = (text: string) => text.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));

export function GET() {
  const site = siteUrl() ?? "";
  const items = posts.map((post) => {
    const url = site + postPath(post);
    return `<item><title>${escape(post.title)}</title><link>${url}</link><guid>${url}</guid><pubDate>${new Date(post.date).toUTCString()}</pubDate><description>${escape(post.description)}</description></item>`;
  });
  const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${escape(displayName())} blog</title><link>${site}/blog</link><description>${escape(about)}</description><language>en</language>
${items.join("\n")}
</channel></rss>
`;
  return new Response(feed, { headers: { "content-type": "application/rss+xml; charset=utf-8" } });
}
