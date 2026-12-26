"use client";

import { useEffect } from "react";

// Matched against the end of the referring host. AI comes first, because Gemini lives under google.com.
const groups = [
  ["ai", /(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|chat\.deepseek\.com|chat\.mistral\.ai|grok\.com|meta\.ai|you\.com|phind\.com)$/],
  ["search", /^(www\.|search\.|[a-z]{2}\.search\.)?(google\.[a-z]{2,3}(\.[a-z]{2})?|bing\.com|duckduckgo\.com|yahoo\.com|ecosia\.org|startpage\.com|brave\.com|qwant\.com|yandex\.[a-z]{2,3}|baidu\.com|kagi\.com)$/],
  ["social", /(^|\.)bsky\.app$|^(bluesky|bsky)$/, "bluesky"],
  ["social", /(^|\.)(x\.com|twitter\.com|t\.co)$|^(x|twitter|com\.twitter\.android)$/, "x"],
  ["social", /(^|\.)(linkedin\.com|lnkd\.in)$|^(linkedin|com\.linkedin\.android)$/, "linkedin"],
  ["social", /(^|\.)(youtube\.com|youtu\.be)$|^(youtube|com\.google\.android\.youtube)$/, "youtube"],
  ["social", /(^|\.)instagram\.com$|^(instagram|ig|com\.instagram\.android)$/, "instagram"],
  ["social", /(^|\.)tiktok\.com$|^(tiktok|com\.zhiliaoapp\.musically)$/, "tiktok"],
  ["social", /(^|\.)dev\.to$|^devto$/, "devto"],
  ["social", /(^|\.)(facebook\.com|threads\.(net|com)|reddit\.com|mastodon\.social|pinterest\.com|news\.ycombinator\.com|medium\.com)$|^(facebook|fb|threads|reddit|mastodon|pinterest|hackernews|medium)$/],
] as const;

function group(name: string) {
  return groups.find(([, names]) => names.test(name));
}

/** Resolve the link tag before the referring host. Neither raw value leaves the browser. */
function cameFrom(referrer: string) {
  const previous = URL.canParse(referrer) ? new URL(referrer) : null;
  if (previous?.origin === location.origin) return { from: "inside" };
  const tag = new URLSearchParams(location.search).get("utm_source");
  const match = group(tag?.trim().toLowerCase() ?? "") ?? group(previous?.hostname ?? "");
  if (!match) return { from: previous ? "other" : "direct" };
  const [from, , network] = match;
  return { from, network };
}

/** Tells the counter once that this page was shown, only at the site's live address. Sets and stores nothing. */
export function VisitCount({ url, site }: { url: string; site: string }) {
  useEffect(() => {
    if (location.origin !== site) return;
    // Not sendBeacon: under this site's referrer policies Firefox sends it without the page's origin, which the counter
    // needs, and it would carry raijuna.com's cookies along.
    fetch(url, {
      method: "POST",
      body: JSON.stringify({ page: location.pathname, ...cameFrom(document.referrer) }),
      keepalive: true,
    }).catch(() => {}); // A lost count is never the visitor's concern.
  }, [url, site]);
  return null;
}
