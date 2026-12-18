// The three worlds of the Split Personality design, with the looks chosen for the build:
// Build in Arcade, Tend in Lab, Grow in Block party. The web app and the phone app read them.
export const worlds = {
  build: {
    name: "Build",
    look: "Arcade",
    verb: "Make it.",
    ground: "#0b0b16",
    raised: "#14142a",
    card: "#10102a",
    ink: "#f2f2ff",
    muted: "#9a9ac8",
    accent: "#2ff3ff",
    onAccent: "#0b0b16",
    alt: "#ff3fb4",
    line: "rgba(47, 243, 255, 0.45)",
    display: "VT323",
    text: "Geist Mono",
    data: "VT323",
  },
  tend: {
    name: "Tend",
    look: "Lab",
    verb: "Ship it.",
    ground: "#effaf5",
    raised: "#e2f4ec",
    card: "#ffffff",
    ink: "#0c2b24",
    muted: "#557068",
    accent: "#00a37a",
    onAccent: "#ffffff",
    alt: "#0c2b24",
    line: "#cfe6dc",
    display: "Geist",
    text: "Geist",
    data: "Geist Mono",
  },
  grow: {
    name: "Grow",
    look: "Block party",
    verb: "Grow it.",
    ground: "#ff4f9a",
    raised: "#ff3d8b",
    card: "#fff6d6",
    ink: "#161616",
    muted: "#4d1530",
    accent: "#ffe14a",
    onAccent: "#161616",
    alt: "#2b3bff",
    line: "#161616",
    display: "Bricolage Grotesque",
    text: "Geist",
    data: "Geist Mono",
  },
} as const;
export type World = keyof typeof worlds;
export const worldOrder = ["build", "tend", "grow"] as const satisfies readonly World[];

// Positions of the two lines, in percent of the page width. A line keeps `gap` percent
// from its neighbour and from the page edge so no world can be dragged shut.
export const split = { line1: 33.3, line2: 66.7, gap: 12, step: 2 } as const;
// "lively": entrances and visitor-started motion only; nothing loops on its own.
export const energy = "lively" as const;

// The phone shows the worlds as lanes, one open at a time and the others as edge strips
// as wide as the web's narrow-screen strips. Each item kind waits in the world that owns it.
const lanes = { run: "build", release: "tend", post: "grow", change: "build" } as const satisfies Record<
  string,
  World
>;
export const phone = { lanes, strip: 44, gap: 12, pad: 20, target: 48 } as const;

// Shared motion values, in milliseconds: the web reads them as CSS custom properties, and they are numbers so the
// phone app can use the same ones. Presses answer at once, state changes settle quickly, and entrances play once;
// nothing loops.
export const motion = {
  press: 140,
  state: 240,
  entrance: 420,
  stagger: 50,
  // cubic-bezier control points: a fast start that settles without overshoot.
  ease: [0.2, 0.8, 0.2, 1],
} as const;

// Change 014's relay from Build through Tend and Grow and back to Build as task 015. Every position is a
// fraction of one clock that runs for playMs, so a different play time scales all beats together.
export const relay = {
  depthPct: 100,
  playMs: 10000,
  stillFrames: false,
  // Where each chapter begins: Build at 0 s, Tend at 3 s, Grow at 6 s, Return at 8.5 s of 10 s.
  chapters: [0, 0.3, 0.601, 0.85],
  // The frame each chapter jump shows, and each still frame.
  cues: [0.185, 0.53, 0.78, 1],
  // A page that answers with a different commit stops the change at Tend, whatever its HTTP status.
  holdAt: 0.53,
} as const;
