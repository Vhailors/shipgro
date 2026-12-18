import type { TextStyle } from "react-native";
import { worlds, type World } from "../../../packages/design/src/tokens";

export const appName = "Project decisions";

// Static cuts of the web app's subset fonts, kept under the same open font licences.
// Keys are the family names the world tokens use, so a token names its face directly.
export const faces = {
  VT323: require("../assets/fonts/vt323.ttf"),
  Geist: require("../assets/fonts/geist-regular.ttf"),
  "Geist Medium": require("../assets/fonts/geist-medium.ttf"),
  "Geist Mono": require("../assets/fonts/geist-mono.ttf"),
  "Bricolage Grotesque": require("../assets/fonts/bricolage-grotesque-800.ttf"),
};

// The per-world shapes of .w-build, .w-tend and .w-grow in apps/web/app/worlds/worlds.css;
// change them together. Letter spacing is in em, as on the web.
const shapes = {
  build: {
    radius: 0,
    pill: 0,
    border: 2,
    shadow: { offset: 4, color: worlds.build.alt },
    head: "VT323",
    button: "VT323",
    upper: true,
    tracking: 0.01,
    glow: "rgba(47, 243, 255, 0.55)",
    field: worlds.build.ground,
    onAlt: worlds.build.ground,
    chosen: "edge",
  },
  tend: {
    radius: 20,
    pill: 999,
    border: 1,
    shadow: null,
    head: "Geist Medium",
    button: "Geist Medium",
    upper: false,
    tracking: -0.055,
    glow: null,
    field: "#ffffff",
    onAlt: "#ffffff",
    chosen: "edge",
  },
  grow: {
    radius: 26,
    pill: 999,
    border: 3,
    shadow: { offset: 6, color: worlds.grow.line },
    head: "Bricolage Grotesque",
    button: "Geist Medium",
    upper: false,
    tracking: -0.045,
    glow: null,
    field: worlds.grow.card,
    onAlt: "#ffffff",
    chosen: "fill",
  },
} as const;

export const look = (w: World) => ({ ...worlds[w], ...shapes[w] });
export type Look = ReturnType<typeof look>;

// VT323 is drawn small for its size, so Build's display and data type run larger.
// Android's text view clips a text shadow to the text's own box whatever its padding, so
// the web's 18px glow would show as a lit rectangle; a 6px glow stays inside that box.
export function headline(l: Look, size: number): TextStyle {
  return {
    color: l.ink,
    fontFamily: l.head,
    fontSize: l.head === "VT323" ? size * 1.2 : size,
    lineHeight: (l.head === "VT323" ? size * 1.2 : size) * 1.05,
    letterSpacing: l.tracking * size,
    textTransform: l.upper ? "uppercase" : "none",
    ...(l.glow
      ? { textShadowColor: l.glow, textShadowRadius: 6, textShadowOffset: { width: 0, height: 0 } }
      : null),
  };
}
export const body = (l: Look): TextStyle => ({
  color: l.ink,
  fontFamily: l.text,
  fontSize: 15,
  lineHeight: 22,
});
export const data = (l: Look): TextStyle => ({
  color: l.muted,
  fontFamily: l.data,
  fontSize: l.data === "VT323" ? 18 : 13,
  letterSpacing: 0.26,
});
