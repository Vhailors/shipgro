// What the public pages say about this deployment. Every address is built from SITE_URL, so moving to another
// domain is one setting. next.config.ts reads this file too: keep it free of JSX and Next imports.

/** The site's public address without a trailing slash, or null until an https address is set. */
export function siteUrl() {
  const url = process.env.SITE_URL?.trim();
  return url && URL.canParse(url) && new URL(url).protocol === "https:" ? new URL(url).origin : null;
}

/** Search engines may list the site only at a domain of its own, never at a host's test address. */
export function searchable() {
  const url = siteUrl();
  return url !== null && !new URL(url).hostname.endsWith(".vercel.app");
}

/**
 * Who runs this deployment: SITE_OPERATOR holds the lines of its legal notice separated by "|", its name first, and
 * SITE_CONTACT its email address. Without both, the site has no privacy or terms page.
 */
export function operator() {
  const [name, ...details] = (process.env.SITE_OPERATOR ?? "").split("|").map((line) => line.trim()).filter(Boolean);
  const contact = process.env.SITE_CONTACT?.trim();
  return name && contact ? { name, details, contact } : null;
}

// raijuna.com takes the contact panel's messages for all of Raijuna's sites. It answers only the addresses on its own list
// and compares the site name letter for letter, so a copy at any other address has no panel and shows its operator's email.
const messageRoute = { url: "https://www.raijuna.com/api/message", site: "ShipGro" };
const messageHosts = ["shipgro.vercel.app", "shipgro.raijuna.com"];

/** Where this deployment's contact panel sends, or null when it has none. */
export function contactPanel() {
  const url = siteUrl();
  const contact = operator()?.contact;
  return url && contact && messageHosts.includes(new URL(url).host) ? { ...messageRoute, contact } : null;
}

export const maker = { name: "Raijuna", url: "https://www.raijuna.com" };

export const description =
  "Follow one software change from the agents that build it, through a checked release, to what visitors did next. Self-hosted and open source.";

// The date each public page's words last changed. The sitemap and the legal pages both show it.
const updated = { "/": "2026-12-23", "/privacy": "2026-12-23", "/terms": "2026-12-23" };
export type PublicPath = keyof typeof updated;
export const updatedOn = (path: PublicPath) => updated[path];
export const publicPaths = () =>
  (Object.keys(updated) as PublicPath[]).filter((path) => path === "/" || operator() !== null);

/** A page's own search and sharing address. Pages without it, such as project rooms, name none. */
export const pageMetadata = (path: PublicPath | `/blog${string}`, title: string, about: string, type: "website" | "article" = "website") => ({
  title,
  description: about,
  ...(siteUrl() ? { alternates: { canonical: path, types: { "application/rss+xml": "/feed.xml" } } } : {}),
  openGraph: { type, title, description: about, url: path, images: [shareImage] },
});
export const shareImage = {
  url: "/share.png",
  width: 1200,
  height: 630,
  alt: "Three panels side by side: Make it, Ship it, Grow it.",
};
