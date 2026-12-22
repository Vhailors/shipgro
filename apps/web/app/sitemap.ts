import type { MetadataRoute } from "next";
import { publicPaths, siteUrl, updatedOn } from "./site";

export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  return site ? publicPaths().map((path) => ({ url: site + path, lastModified: updatedOn(path) })) : [];
}
