"use client";

import { useEffect } from "react";

// Matched against the end of the referring host. AI comes first, because Gemini lives under google.com.
const groups = [
  ["ai", /(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|chat\.deepseek\.com|chat\.mistral\.ai|grok\.com|meta\.ai|you\.com|phind\.com)$/],
  ["search", /^(www\.|search\.|[a-z]{2}\.search\.)?(google\.[a-z]{2,3}(\.[a-z]{2})?|bing\.com|duckduckgo\.com|yahoo\.com|ecosia\.org|startpage\.com|brave\.com|qwant\.com|yandex\.[a-z]{2,3}|baidu\.com|kagi\.com)$/],
  ["social", /(^|\.)(x\.com|twitter\.com|t\.co|linkedin\.com|lnkd\.in|facebook\.com|instagram\.com|threads\.(net|com)|reddit\.com|bsky\.app|mastodon\.social|youtube\.com|tiktok\.com|pinterest\.com|news\.ycombinator\.com|medium\.com)$/],
] as const;

/** The kind of place a visitor came from. The referring address itself never leaves the browser. */
function cameFrom(referrer: string) {
  if (!URL.canParse(referrer)) return "direct";
  const { origin, hostname } = new URL(referrer);
  if (origin === location.origin) return "inside";
  return groups.find(([, hosts]) => hosts.test(hostname))?.[0] ?? "other";
}

/** Tells the counter once that this page was shown, only at the site's live address. Sets and stores nothing. */
export function VisitCount({ url, site }: { url: string; site: string }) {
  useEffect(() => {
    if (location.origin !== site) return;
    // Not sendBeacon: under this site's referrer policies Firefox sends it without the page's origin, which the counter
    // needs, and it would carry raijuna.com's cookies along.
    fetch(url, {
      method: "POST",
      body: JSON.stringify({ page: location.pathname, from: cameFrom(document.referrer) }),
      keepalive: true,
    }).catch(() => {}); // A lost count is never the visitor's concern.
  }, [url, site]);
  return null;
}
