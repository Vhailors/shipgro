import type { ReactNode } from "react";
import "./worlds/worlds.css";
import { worldCss } from "./worlds/theme";
import { displayName } from "./worlds/Brand";

export const metadata = {
  title: `${displayName()} · Private preview`,
  robots: { index: false, follow: false },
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
