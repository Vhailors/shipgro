import {
  worlds,
  worldOrder,
  split,
  motion,
} from "../../../../packages/design/src/tokens";

// worlds.css declares each family and its "… fallback", a local font scaled to the same width.
const font = (family: string, fallback: string) => `"${family}", "${family} fallback", ${fallback}`;
const fallback = (family: string) =>
  /Mono|VT323/.test(family) ? "ui-monospace, monospace" : "system-ui, sans-serif";

// One rule per world, so every component reads --bg, --ink, --acc and friends from the
// world it sits in, and the colours and line positions keep one source in packages/design.
// The split's resting line positions live here rather than inline so the narrow-screen
// lane rules in worlds.css can replace them before any script runs.
export const worldCss =
  worldOrder
    .map((key) => {
      const w = worlds[key];
      return `.w-${key}{--bg:${w.ground};--bg2:${w.raised};--card:${w.card};--ink:${w.ink};--mute:${w.muted};--acc:${w.accent};--acc-ink:${w.onAccent};--alt:${w.alt};--line:${w.line};--hf:${font(w.display, fallback(w.display))};--tf:${font(w.text, fallback(w.text))};--mf:${font(w.data, fallback(w.data))}}`;
    })
    .join("") +
  `@media (min-width:768px){.split{--a:${split.line1}%;--b:${split.line2}%}}` +
  `:root{--dur-press:${motion.press}ms;--dur-state:${motion.state}ms;--dur-entrance:${motion.entrance}ms;--stagger:${motion.stagger}ms;--ease:cubic-bezier(${motion.ease.join(",")})}`;
