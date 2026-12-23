import type { ReactNode } from "react";
import { post as whichCommit } from "./articles/which-commit-is-running-in-production";

/** One article: a file in articles/, listed below. Its dates are the day it was published and the day its words last changed. */
export type Post = {
  slug: string;
  title: string;
  description: string;
  date: string;
  updated: string;
  Body: () => ReactNode;
};

export const about = "How to know what you shipped: release checks, commits and what visitors get, with our own tests.";

export const posts: Post[] = [whichCommit].sort((a, b) => b.date.localeCompare(a.date));
export const newest = posts.map((post) => post.updated).sort().at(-1);
export const postPath = (post: Post) => `/blog/${post.slug}` as const;
export const day = (date: string) =>
  new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
