import type { MetadataRoute } from "next";
import { newest, posts, postPath } from "./blog/posts";
import { publicPaths, siteUrl, updatedOn } from "./site";

export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  if (!site) return [];
  return [
    ...publicPaths().map((path) => ({ url: site + path, lastModified: updatedOn(path) })),
    { url: `${site}/blog`, lastModified: newest },
    ...posts.map((post) => ({ url: site + postPath(post), lastModified: post.updated })),
  ];
}
