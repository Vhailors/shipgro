import type { MetadataRoute } from "next";
import { siteUrl } from "./site";

// Crawling stays allowed while the site is hidden: a crawler has to read a page to see its noindex.
export default function robots(): MetadataRoute.Robots {
  const site = siteUrl();
  return { rules: { userAgent: "*", allow: "/" }, ...(site ? { sitemap: `${site}/sitemap.xml` } : {}) };
}
