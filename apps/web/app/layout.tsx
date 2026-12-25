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
// Every page uses all four, and a browser that learns of them only from the stylesheet draws the page without them first.
const fonts = ["vt323", "geist", "geist-mono", "bricolage-grotesque-800"];

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        {fonts.map((name) => (
          <link key={name} rel="preload" as="font" type="font/woff2" href={`/fonts/${name}.woff2`} crossOrigin="anonymous" />
        ))}
        {/* Values come from packages/design tokens, never from user input. */}
        <style dangerouslySetInnerHTML={{ __html: worldCss }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
