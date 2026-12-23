import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./worlds/worlds.css";
import { worldCss } from "./worlds/theme";
import { displayName } from "./worlds/Brand";
import { description, searchable, shareImage, siteUrl } from "./site";

const site = siteUrl();
export const metadata: Metadata = {
  ...(site ? { metadataBase: new URL(site) } : {}),
  title: `${displayName()} · Open source, runs on your machine`,
  description,
  twitter: { card: "summary_large_image", images: [shareImage] },
  alternates: { types: { "application/rss+xml": "/feed.xml" } },
  robots: searchable() ? undefined : { index: false, follow: false },
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Values come from packages/design tokens, never from user input. */}
        <style dangerouslySetInnerHTML={{ __html: worldCss }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
