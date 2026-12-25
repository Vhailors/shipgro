import type { MetadataRoute } from "next";
import { posts, postPath } from "./blog/posts";
import { guidePath, guides } from "./guides/guides";
import { publicPaths, siteUrl, updatedOn } from "./site";

export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  if (!site) return [];
  return [
    ...publicPaths().map((path) => ({ url: site + path, lastModified: updatedOn(path) })),
    ...posts.map((post) => ({ url: site + postPath(post), lastModified: post.updated })),
    ...guides.map((guide) => ({ url: site + guidePath(guide), lastModified: guide.updated })),
  ];
}
