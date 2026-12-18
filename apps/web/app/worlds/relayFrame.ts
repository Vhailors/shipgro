import { relay, split } from "../../../../packages/design/src/tokens";

// The relay is drawn by one pure function of the clock position, so a frame reached by playing, scrubbing
// forward or scrubbing back is the same frame, and the server renders the resting frame with the same code.
type RelayInput = {
  /** Clock position, 0 to 1. */
  t: number;
  /** Layer depth, 0 to 1. */
  depth: number;
  /** Still frames: complete frames only, no in-between motion. */
  cut: boolean;
  /** The sample page answered with a different commit. */
  hold: boolean;
  /** Resting line positions, in percent of the width. */
  lines: readonly [number, number];
  narrow: boolean;
  lane: 0 | 1 | 2;
};
type Attrs = Record<string, string | number>;
type RelayFrame = {
  nodes: Record<string, Attrs>;
  text: Record<string, string>;
  /** Line positions with the playback's breathing, in percent. */
  a: number;
  b: number;
  /** How far each world's heading lifts, 0 to 1. */
  lift: [number, number, number];
  chapter: 0 | 1 | 2 | 3;
  /** What the page's own evidence shows at this position, so its text and the artwork agree. */
  facts: { struck: boolean; added: boolean; checks: number; verdict: string; counted: number; returned: boolean };
};

export const approvedSha = "9f3c21a7be51efd642084cd7ab2362fe4dcefa31";
export const previousSha = "74bd08e296c8e8d378d5000db1c7d99810c421cd";
export const chapterNames = ["Build", "Tend", "Grow", "Return"] as const;
export const stopAt = (hold: boolean) => (hold ? relay.holdAt : 1);
export const chapterOf = (t: number) =>
  (t < relay.chapters[1] ? 0 : t < relay.chapters[2] ? 1 : t < relay.chapters[3] ? 2 : 3) as 0 | 1 | 2 | 3;

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (x: number) => x * x * (3 - 2 * x);
const step = (t: number, a: number, b: number) => smooth(clamp((t - a) / (b - a)));
const wave = (t: number, a: number, b: number) => Math.sin(Math.PI * clamp((t - a) / (b - a)));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const n = (v: number) => Math.round(v * 100) / 100;
// Scales keep four decimals: rounding one to hundredths moves the edge of a 400-unit layer by up to two units, which
// steps visibly between frames and opens a gap beside a world.
const s4 = (v: number) => Math.round(v * 1e4) / 1e4;
// Moves, turns and scales a layer about (cx, cy) by v of its full travel.
const z = (v: number, cx: number, cy: number, dx: number, dy: number, scale: number, rot = 0) =>
  `translate(${n(cx + v * dx)} ${n(cy + v * dy)}) rotate(${n(v * rot)}) scale(${s4(1 + v * scale)}) translate(${-cx} ${-cy})`;

const keys = ["b", "t", "g"] as const;
const routeColors = ["#2ff3ff", "#00bb89", "#ffe14a"];
// 1200 viewBox units span the page width, so one percent of the width is 12 units.
const unit = 12;

export function relayFrame({ t, depth: d, cut, hold, lines, narrow, lane }: RelayInput): RelayFrame {
  const k = cut ? 0 : d;
  const story = t > 0 && !cut;
  const bb = wave(t, 0, 0.305), tt = wave(t, 0.245, 0.59), gg = wave(t, 0.53, 0.855), ret = wave(t, 0.82, 1);
  const w = [bb, tt, gg];
  const a = clamp(lines[0] + k * (bb * 6.83 - tt * 4.83 + ret * 3.5), split.gap, 100 - 2 * split.gap);
  const b = clamp(lines[1] + k * (tt * 4.83 - gg * 6.83), a + split.gap, 100 - split.gap);
  const L = a * unit, R = b * unit;
  const edges = [0, L, R, 1200], centers = [L / 2, (L + R) / 2, (R + 1200) / 2];
  const chapter = chapterOf(t);
  const nodes: Record<string, Attrs> = {};
  const text: Record<string, string> = {};
  const set = (key: string, attrs: Attrs) => (nodes[key] = { ...nodes[key], ...attrs });

  set("art", { viewBox: narrow ? "0 130 400 352" : "0 130 1200 352" });
  keys.forEach((id, i) => {
    const size = narrow ? 400 : edges[i + 1]! - edges[i]!;
    const scale = narrow ? 1 : Math.min(1.055, (size - 22) / 359);
    set("world" + id, { display: !narrow || lane === i ? "inline" : "none", transform: `translate(${narrow ? 0 : n(edges[i]!)} 0)` });
    set("clip" + id, { width: n(size + 0.4) });
    set("back" + id, { transform: `scale(${s4(size / 400)} 1)` });
    set("front" + id, { transform: `translate(${n(size / 2)} 0) scale(${s4(scale)} 1)` });
    set("stop" + id, { cx: narrow ? 200 : n(centers[i]!), visibility: !narrow || lane === i ? "visible" : "hidden" });
  });

  // Build: the joystick turns, Team name is struck out and the screen leans forward.
  set("sky", { transform: `translate(${n(bb * k * 14)} ${n(bb * k * -8)})` });
  set("consoleShadow", { transform: `translate(0 ${n(d * 6)}) scale(${s4(0.82 + 0.14 * d + 0.06 * bb)} 1)` });
  set("cab", { transform: z(k * bb, 0, 290, 2, -3, 0.046, 4) });
  set("pane", { transform: z(k * (bb + 0.75 * wave(t, 0.93, 1)), -8, 0, -13, -5, 0.23, 5) });
  set("deck", { transform: `translate(0 ${n(d * (2 + 3 * bb))})` });
  set("stick", { transform: `rotate(${n(k * 18 * wave(t, 0.04, 0.16))} -97 119)` });
  set("del", { transform: `translate(-75 0) scale(${s4(story ? step(t, 0.025, 0.095) : 1)} 1) translate(75 0)` });
  set("add", { opacity: n(story ? step(t, 0.09, 0.16) : 1) });
  set("cursor", { opacity: n(story ? 1 - wave(t, 0.12, 0.19) : 1) });
  set("crtline", { transform: `translate(0 ${n(96 * step(t, 0.01, 0.215) - 20)})`, opacity: n(story ? 0.42 * wave(t, 0.01, 0.215) : 0) });
  const returned = t >= 0.96 && !hold;
  text.command = returned ? "$ NEXT" : "$ DIFF_014";
  set("done", { visibility: returned ? "visible" : "hidden" });
  set("diff", { visibility: returned ? "hidden" : "visible" });

  // Tend: the scanner lifts its cap, the ray compares commits and the check or the hold lands.
  set("scope", { transform: `rotate(${n(k * tt * 20)} 200 285)` });
  set("stand", { transform: z(1 - d, 0, 370, 0, -16, -0.05) });
  set("cap", { transform: `translate(0 ${n(22 * (1 - d) - 15 * k * tt)})` });
  set("check", {
    transform: `${z(1 - d, 0, 210, 0, 21, -0.07)} translate(0 ${n(-k * tt * 9)}) rotate(${n(k * (1 - step(t, 0.32, 0.49)) * -16 * tt)} 0 207)`,
    opacity: n(story ? 0.22 + 0.78 * step(t, 0.36, 0.48) : 1),
  });
  set("medal", { fill: hold ? "#b14322" : "url(#rl-medal)" });
  set("tick", { visibility: hold ? "hidden" : "visible" });
  set("hold", { visibility: hold ? "visible" : "hidden" });
  set("lightring", { transform: `translate(0 ${n(-95 * wave(t, 0.31, 0.525) * k)})` });
  set("scan", { transform: z(k * tt, 0, 305, 0, 4, 0.245) });
  set("ray", { transform: `translate(${n(212 * step(t, 0.315, 0.495))} 0)`, opacity: n(story ? 0.62 * wave(t, 0.315, 0.495) : 0) });
  set("tickpath", { "stroke-dasharray": `${n(story ? step(t, 0.397, 0.482) * 100 : 100)} 100` });
  set("response", { fill: hold ? "#a43318" : "#0c2b24" });
  text.response = (hold ? previousSha : approvedSha).slice(0, 8);

  // Grow: the ticket turns forward, counts 42 of 60 and separates the 18 stops. A held response leaves the
  // original sample as it was: it is not a result of that response.
  set("rays", { transform: `rotate(${n(-k * gg * 15)} 200 292)` });
  set("burst", { transform: z(k * gg, 0, 282, 0, 0, 0.045, 12) });
  set("poppers", { transform: z(k * gg, 0, 285, 0, 0, 0.05, -9) });
  set("ticket", { transform: z(d, 0, 280, -4, -8, 0.035) + " " + z(k * gg, 0, 280, -11, -8, 0.115, 12) });
  set("seal", { transform: z(k * gg, 127, 357, -3, 1, 0.12, -20), opacity: n(story && !hold ? step(t, 0.714, 0.77) : 1) });
  set("sheet", { transform: `translate(${n(d * 12)} ${n(d * 14)}) rotate(${n(d * 8)})` });
  set("offset", { transform: `translate(${n(d * 17)} ${n(d * 21)}) rotate(${n(d * 8)})` });
  const counted = story && !hold ? step(t, 0.592, 0.741) : 1;
  text.num = story && !hold && t < 0.592 ? "–" : String(Math.round(42 * counted));
  for (let i = 0; i < 60; i++) set("pip" + i, { opacity: counted * 60 >= i + 1 ? 1 : 0.1 });
  for (let i = 0; i < 18; i++) {
    const angle = i * 2.4, f = step(t, 0.68 + (i % 4) * 0.009, 0.86 + (i % 5) * 0.008);
    set("piece" + i, {
      opacity: n(story && !hold ? Math.sin(f * Math.PI) : 0),
      transform: `translate(${n(Math.cos(angle) * (90 + f * 97) * k)} ${n(287 + Math.sin(angle) * (67 + f * 88) * k - 26 * Math.sin(f * Math.PI))}) rotate(${n(i * 60 + f * 290)})`,
    });
  }

  // The cartridge leaves Build as 014, stops at Tend on a held response, and otherwise returns as 015.
  const ta = step(t, 0.207, 0.381), tb = step(t, 0.53, 0.675), tc = step(t, 0.8, 0.984);
  const back = t >= 0.836 && !hold;
  let x = hold ? mix(centers[0]!, centers[1]!, ta) : mix(mix(mix(centers[0]!, centers[1]!, ta), centers[2]!, tb), centers[0]!, tc);
  const travel = wave(t, 0.207, 0.381) + (hold ? 0 : wave(t, 0.53, 0.675) + wave(t, 0.8, 0.984));
  const bend = cut ? 0 : travel * k;
  if (narrow) {
    x = 200;
    if (!cut) {
      if (lane === 0) x += t < 0.3 ? ta * 270 : t > 0.85 ? (1 - tc) * 270 : 0;
      if (lane === 1) x += (ta - 1) * 280 + (hold ? 0 : tb * 280);
      if (lane === 2) x += (tb - 1) * 280 - tc * 280;
    }
  }
  const shade = hold && t > 0.38 ? "#ffb683" : routeColors[chapter % 3]!;
  set("route", { stroke: shade, d: back ? `M${narrow ? 400 : n(centers[2]!)} 445H${n(x)}` : `M0 445H${n(x)}` });
  set("face", { fill: shade });
  set("pass", {
    transform: `translate(${n(x)} ${n(445 - 18 * bend)}) rotate(${n((back ? -1 : 1) * 12 * bend)}) scale(${s4(1 + 0.23 * bend)} ${s4(1 + 0.18 * bend)})`,
    visibility: narrow && hold && lane === 2 ? "hidden" : "visible",
  });
  text.id = back ? "015" : "014";

  const facts = {
    struck: !story || t >= 0.06,
    added: !story || t >= 0.125,
    checks: story ? [0, 1, 2].filter((i) => t >= 0.405 + i * 0.03).length : 3,
    verdict: story && t < 0.482 ? "Compare the approved commit." : hold ? "HTTP 200 · Wrong commit" : "Commit matched. Check the page.",
    counted,
    returned,
  };
  return { nodes, text, a, b, lift: [k * w[0]!, k * w[1]!, k * w[2]!], chapter, facts };
}

const escape = (v: string | number) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
// Builds the artwork's markup at its resting frame: the finished change at the approved resting lines, before anyone
// presses Play, so the page is complete without scripts.
export function relayArt() {
  const frame = relayFrame({
    t: 0,
    depth: relay.depthPct / 100,
    cut: false,
    hold: false,
    lines: [split.line1, split.line2],
    narrow: false,
    lane: 0,
  });
  const at = (key: string) =>
    `data-r="${key}"` + Object.entries(frame.nodes[key] ?? {}).map(([k, v]) => ` ${k}="${escape(v)}"`).join("");
  const tx = (key: string) => escape(frame.text[key] ?? "");
  const pips = Array.from({ length: 60 }, (_, i) => {
    const x = -92 + (i % 15) * 10.15, y = 33 + Math.floor(i / 15) * 11.6;
    return i < 42
      ? `<circle ${at("pip" + i)} cx="${n(x)}" cy="${n(y)}" r="4.3" fill="#161616"/>`
      : `<rect ${at("pip" + i)} x="${n(x - 3.7)}" y="${n(y - 3.7)}" width="7.4" height="7.4" fill="#ff4f9a" stroke="#161616" stroke-width="1.4"/>`;
  }).join("");
  const pieces = Array.from({ length: 18 }, (_, i) =>
    `<path ${at("piece" + i)} d="${i % 3 === 0 ? "M-6 0H6M0-6V6" : "M-3-7H3V7H-3Z"}" fill="${["#fff6d6", "#ffe14a", "#2b3bff"][i % 3]}" stroke="#161616" stroke-width="2.2"/>`,
  ).join("");
  return `<svg class="relay-art" ${at("art")} width="100%" preserveAspectRatio="xMinYMid slice" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">
<defs>
<linearGradient id="rl-night" x2="0" y2="1"><stop stop-color="#0b0b16"/><stop offset=".74" stop-color="#1a1244"/><stop offset="1" stop-color="#0b0b16"/></linearGradient>
<radialGradient id="rl-aura"><stop stop-color="#3646aa" stop-opacity=".66"/><stop offset="1" stop-color="#0b0b16" stop-opacity="0"/></radialGradient>
<linearGradient id="rl-iron" x2=".4" y2="1"><stop stop-color="#6361aa"/><stop offset=".04" stop-color="#292a59"/><stop offset=".73" stop-color="#171734"/><stop offset="1" stop-color="#0c0d29"/></linearGradient>
<linearGradient id="rl-glass" x2=".85" y2="1"><stop stop-color="#205665"/><stop offset=".26" stop-color="#0d293e"/><stop offset=".31" stop-color="#082334"/><stop offset=".63" stop-color="#081128"/><stop offset="1" stop-color="#100c2b"/></linearGradient>
<linearGradient id="rl-mint" x2="0" y2="1"><stop stop-color="#effaf5"/><stop offset=".69" stop-color="#d8f6e8"/><stop offset="1" stop-color="#effaf5"/></linearGradient>
<linearGradient id="rl-edge"><stop stop-color="#145246"/><stop offset=".11" stop-color="#70aa99"/><stop offset=".26" stop-color="#cbefe2"/><stop offset=".46" stop-color="#e5fff2"/><stop offset=".76" stop-color="#9bcab9"/><stop offset=".92" stop-color="#5e9688"/><stop offset="1" stop-color="#153c37"/></linearGradient>
<linearGradient id="rl-disc" x1=".2" y1=".05" x2=".83" y2="1"><stop stop-color="#fcfffe"/><stop offset=".6" stop-color="#e3f7ef"/><stop offset="1" stop-color="#a2ddc7"/></linearGradient>
<linearGradient id="rl-beam" x2="0" y2="1"><stop stop-color="#00b689" stop-opacity=".65"/><stop offset=".5" stop-color="#7ffff0" stop-opacity="0"/><stop offset="1" stop-color="#00a37a" stop-opacity=".45"/></linearGradient>
<linearGradient id="rl-medal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#9efce1"/><stop offset=".55" stop-color="#00b883"/><stop offset="1" stop-color="#007356"/></linearGradient>
<radialGradient id="rl-shadow"><stop stop-color="#062f26" stop-opacity=".36"/><stop offset="1" stop-color="#062f26" stop-opacity="0"/></radialGradient>
<linearGradient id="rl-pink" x2="0" y2="1"><stop stop-color="#ff4f9a"/><stop offset=".73" stop-color="#ff69aa"/><stop offset="1" stop-color="#ff4f9a"/></linearGradient>
<pattern id="rl-stripe" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 0H4" stroke="#020516" stroke-width="2" opacity=".55"/></pattern>
<pattern id="rl-dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#116e55" opacity=".25"/></pattern>
<pattern id="rl-halftone" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(25)"><circle cx="3" cy="3" r="1.7" fill="#70063e" opacity=".38"/></pattern>
<pattern id="rl-barcode" width="17" height="32" patternUnits="userSpaceOnUse"><path d="M0 0V32M4 0V32M7 0V32M14 0V32" stroke="#161616" stroke-width="2"/><path d="M10 0V32" stroke="#161616" stroke-width="3"/></pattern>
<path id="rl-spark" d="M0-19Q1-2 16 0Q1 2 0 19Q-2 2-16 0Q-1-2 0-19Z"/>
<path id="rl-note" d="M-111-103H111V-66Q87-54 111-42V105H-111V-42Q-87-54-111-66Z"/>
<path id="rl-star" d="M0-75L16-45L45-64L43-31L75-35L57-6L86 8L52 19L65 50L33 41L30 72L5 53L-16 79L-25 46L-55 59L-51 26L-85 25L-60 0L-82-23L-49-25L-56-60L-25-45Z"/>
<clipPath id="rl-clipb"><rect ${at("clipb")} height="552"/></clipPath><clipPath id="rl-clipt"><rect ${at("clipt")} height="552"/></clipPath><clipPath id="rl-clipg"><rect ${at("clipg")} height="552"/></clipPath>
</defs>
<g ${at("worldb")} clip-path="url(#rl-clipb)">
<g ${at("backb")}><rect width="400" height="552" fill="url(#rl-night)"/><ellipse cx="198" cy="287" rx="264" ry="206" fill="url(#rl-aura)"/><g ${at("sky")} stroke="#5d4cb7" fill="none"><path d="M-25 378V250H25V270H38V196H68V238H84V275H119V365H278V277H325V225H353V245H378V191H432V378" fill="#161236"/><path d="M47 215H58M47 226H58M47 237H58M47 248H58M47 259H58M9 269H20M9 282H20M335 244H342M335 257H342M335 270H342M385 226H395M385 236H395" stroke="#b86ae9" stroke-width="4"/><path d="M-50 355H450M-50 364H450M-50 379H450M-50 402H450M-50 437H450M-120 440L140 355M-16 440L160 355M88 440L180 355M200 440V355M312 440L220 355M416 440L240 355M520 440L260 355" stroke="#7651df" stroke-width="1.4"/><path d="M-60 355H450" stroke="#ff56c4" stroke-width="2"/></g><rect width="400" height="552" fill="url(#rl-stripe)" opacity=".3"/></g>
<g ${at("frontb")}>
<g fill="#a2faff"><use href="#rl-spark" transform="translate(-149 169) scale(.7)"/><use href="#rl-spark" transform="translate(153 300) scale(.5)"/><path d="M-175 296h10m-5-5v10M130 149h13m-6-6v12M-112 142h8m-4-4v8" stroke="#2ff3ff" stroke-width="3"/></g>
<ellipse ${at("consoleShadow")} cx="0" cy="399" rx="147" ry="14" fill="#060720" opacity=".8"/>
<g ${at("cab")}><g transform="translate(0 252) skewY(-4)" stroke-linejoin="round"><path d="M-123-82L-90-104H115L136-84V80L110 103H-94L-123 79Z" fill="#3d3477" stroke="#070518" stroke-width="5"/><path d="M-118-80L-90-99H113L94-79Z" fill="#9791d9"/><path d="M98-78L117-98L133-81V80L110 101Z" fill="#252045"/><path d="M117-51V26M124-56V21" stroke="#100c2b" stroke-width="4"/><path d="M133-77V79L110 101" stroke="#ff3fb4" stroke-width="3" fill="none"/>
<rect x="-125" y="-83" width="235" height="185" rx="12" fill="url(#rl-iron)" stroke="#9b93e1" stroke-width="3"/><g ${at("pane")}><rect x="-114" y="-72" width="213" height="145" rx="15" fill="#08091b" stroke="#665f9e" stroke-width="3"/><rect x="-105" y="-65" width="195" height="129" rx="23" fill="url(#rl-glass)" stroke="#20ccd5" stroke-width="2"/>
<path ${at("crtline")} d="M-100-38H84" stroke="#6cfdfa" stroke-width="2"/><g class="ra-arc" font-size="23"><text data-r="command" x="-92" y="-35" fill="#91f9ff">${tx("command")}</text><g ${at("diff")}><text x="-92" y="-4" fill="#ff88c8">− teamName</text><path ${at("del")} d="M-75-11H6" stroke="#ffc2ec" stroke-width="2"/><text ${at("add")} x="-92" y="23" fill="#52fff3">+ on welcome</text><rect ${at("cursor")} x="-89" y="32" width="12" height="17" fill="#46f6ff"/></g><g ${at("done")} fill="#f2f2ff"><text x="-92" y="-2">TASK 015</text><text x="-92" y="22" fill="#2ff3ff">Investigate</text><text x="-92" y="44" fill="#2ff3ff">verification</text></g></g><rect x="-105" y="-65" width="195" height="129" rx="23" fill="url(#rl-stripe)" opacity=".47"/><path d="M-86-60H62L20-50H-80Q-96-46-99-31Q-101-56-86-60Z" fill="#9cfff4" opacity=".19"/></g>
<rect x="-105" y="83" width="62" height="6" rx="3" fill="#060719"/><circle cx="87" cy="86" r="5" fill="#2ff3ff"/><path d="M31 85H69" stroke="#ff3fb4" stroke-width="6" stroke-dasharray="3 4"/>
<g ${at("deck")}><path d="M-125 101H110L143 136V154H-146V133Z" fill="#0c0e27" stroke="#020821" stroke-width="5"/><path d="M-125 101H110L143 135H-146Z" fill="#6869ae" stroke="#c2caff" stroke-width="2"/><path d="M-146 136H143V151H-146Z" fill="#322860" stroke="#ff3fb4" stroke-width="2"/><path d="M-47 143H53" stroke="#0b0b16" stroke-width="7"/><path d="M-41 142H44" stroke="#2ff3ff" stroke-width="2"/><g stroke="#171636" stroke-width="6" stroke-dasharray="12 3"><path d="M-61 111H44M-65 120H49M-69 129H53"/></g><ellipse cx="-97" cy="118" rx="20" ry="8" fill="#1c183c"/><g ${at("stick")}><path d="M-97 119V88" stroke="#0b0b16" stroke-width="10"/><path d="M-99 118V92" stroke="#dddafa" stroke-width="4"/><circle cx="-97" cy="86" r="17" fill="#af116c" stroke="#0b0b16" stroke-width="3"/><circle cx="-99" cy="82" r="13" fill="#ff3fb4"/><path d="M-108 80Q-105 74-98 74" fill="none" stroke="#ffc1ed" stroke-width="4" stroke-linecap="round"/></g><g stroke="#171636" stroke-width="3"><ellipse cx="78" cy="119" rx="14" ry="8" fill="#2ff3ff"/><ellipse cx="107" cy="113" rx="13" ry="8" fill="#ff3fb4"/></g></g></g></g>
</g></g>
<g ${at("worldt")} clip-path="url(#rl-clipt)">
<g ${at("backt")}><rect width="400" height="552" fill="url(#rl-mint)"/><rect width="400" height="552" fill="url(#rl-dots)"/><g ${at("scope")} stroke="#599886" stroke-width="1" opacity=".55" fill="none"><ellipse cx="200" cy="285" rx="172" ry="130" stroke-dasharray="3 6"/><ellipse cx="200" cy="285" rx="186" ry="145" opacity=".5"/><path d="M200 135V426M10 285H390" stroke-dasharray="8 5"/><path d="M47 196V178H65M335 178H353V196M47 374V392H65M335 392H353V374" stroke-width="2"/><path d="M30 279V291M370 279V291M194 155H206M194 415H206" stroke-width="3"/></g></g>
<g ${at("frontt")}>
<ellipse cy="388" rx="164" ry="37" fill="url(#rl-shadow)"/>
<g><g ${at("stand")}><path d="M-129 348Q-129 310 0 310T129 348V367C129 427-129 427-129 367Z" fill="url(#rl-edge)" stroke="#316554" stroke-width="1.5"/><path d="M-129 355C-129 414 129 414 129 355" fill="none" stroke="#326454" stroke-width="3"/><ellipse cy="348" rx="129" ry="44" fill="url(#rl-disc)" stroke="#fff" stroke-width="2"/><ellipse cy="348" rx="106" ry="34" fill="#aadfcb" stroke="#739c8e"/><ellipse cy="346" rx="96" ry="30" fill="#0c443b" stroke="#defbf2" stroke-width="3"/><ellipse cy="345" rx="78" ry="22" fill="#05664e" stroke="#00deb3" stroke-width="2"/><ellipse cy="345" rx="46" ry="14" fill="#00d6a0"/><ellipse cy="345" rx="27" ry="8" fill="#bcfff2"/><g stroke="#105241" stroke-width="3"><path d="M-110 378V387M-103 382V391M-96 385V394M-89 388V397"/></g><rect x="-28" y="395" width="56" height="8" rx="4" fill="#0b372e"/><path d="M-21 399H21" stroke="#1efcc2" stroke-width="3"/></g>
<g><path d="M-90 226V345C-90 382 90 382 90 345V226Z" fill="url(#rl-beam)"/><path d="M-90 226V345M90 226V345M-82 238V347M82 238V347" stroke="#42bd9a" opacity=".6" stroke-width="1.5"/><g ${at("lightring")} fill="none"><ellipse cy="326" rx="90" ry="27" stroke="#08cb9c" stroke-width="6"/><ellipse cy="324" rx="90" ry="27" stroke="#faffff" stroke-width="3"/></g></g>
<g ${at("cap")}><path d="M-123 214C-123 158 123 158 123 214V231C123 290-123 290-123 231Z" fill="url(#rl-edge)" stroke="#4f8d7a" stroke-width="1.5"/><ellipse cy="214" rx="123" ry="42" fill="url(#rl-disc)" stroke="#fff" stroke-width="2"/><ellipse cy="213" rx="104" ry="34" fill="#c5ebde" stroke="#7aa99b" stroke-width="1.5"/><ellipse cy="213" rx="89" ry="27" fill="#d4f4e8" stroke="#fafffc" stroke-width="2"/><ellipse cy="213" rx="78" ry="23" fill="none" stroke="#408473" stroke-width="4" stroke-dasharray="1.4 6"/><path d="M-114 234C-100 279 102 279 114 234" stroke="#f2fffc" fill="none" stroke-width="2"/></g>
<g ${at("check")}><circle cx="5" cy="211" r="60" fill="#036547" stroke="#075041" stroke-width="2"/><circle ${at("medal")} cy="207" r="60" stroke="#006d51" stroke-width="2"/><circle cy="207" r="53" fill="none" stroke="#bdffeb" stroke-width="2"/><path d="M-50 201A51 51 0 0 1 11 157" fill="none" stroke="white" stroke-width="4" stroke-linecap="round"/><g ${at("tick")}><path ${at("tickpath")} d="M-25 206L-6 225L29 189" stroke="#fff" stroke-width="13" stroke-linejoin="round" stroke-linecap="round" fill="none" pathLength="100"/></g><g ${at("hold")} stroke="white" stroke-width="13"><path d="M-12 185V229M12 185V229"/></g></g>
<g ${at("scan")}><rect x="-116" y="276" width="232" height="62" rx="16" fill="#fafffc" stroke="#7db7a5" stroke-width="1.5"/><path ${at("ray")} d="M-106 285V330" stroke="#00bc85" stroke-width="4"/><g class="ra-data" fill="#0c2b24" font-size="18" font-weight="550"><text x="-99" y="301">Approved</text><text x="-99" y="324">Response</text><text x="15" y="301">${approvedSha.slice(0, 8)}</text><text ${at("response")} x="15" y="324">${tx("response")}</text></g></g></g>
</g></g>
<g ${at("worldg")} clip-path="url(#rl-clipg)">
<g ${at("backg")}><rect width="400" height="552" fill="url(#rl-pink)"/><g ${at("rays")} fill="url(#rl-halftone)"><path d="M200 292L-80 120L-55 189ZM200 292L-40 230L-50 288ZM200 292L-50 339L-52 450ZM200 292L65 465L125 446ZM200 292L318 95L339 145ZM200 292L425 132L433 223ZM200 292L453 252L459 330ZM200 292L466 417L379 473ZM200 292L305 464L250 459Z"/></g></g>
<g ${at("frontg")}>
<g><g ${at("burst")}><use href="#rl-star" transform="translate(1 283) scale(2.07 1.65)" fill="#161616"/><use href="#rl-star" transform="translate(-5 275) scale(2.07 1.65)" fill="#ffe14a" stroke="#161616" stroke-width="2.2"/></g>
<g ${at("poppers")} stroke="#161616" stroke-width="3" stroke-linejoin="round"><path d="M-168 204l-17-24 13-7 12 23ZM134 367l22 10-6 13-26-12Z" fill="#2b3bff"/><path d="M153 184l14-17 11 10-18 17ZM-140 361l-16 23-11-8 17-22Z" fill="#ffe14a"/><use href="#rl-spark" transform="translate(146 222) scale(1.3)" fill="white"/><use href="#rl-spark" transform="translate(-143 312) scale(1.1)" fill="white"/><path d="M-173 244q-14-31 6-26t3 31q-10 13-18 8M173 295q-20-10-12-19t16 19q6 17-12 27" fill="none" stroke-width="5"/></g>
${pieces}
<g ${at("ticket")}><g transform="translate(-5 276) rotate(-10)"><use href="#rl-note" ${at("offset")} fill="#161616" stroke="#161616" stroke-width="4"/><use href="#rl-note" ${at("sheet")} fill="#2b3bff" stroke="#161616" stroke-width="4"/><use href="#rl-note" transform="translate(6 7)" fill="#161616" stroke="#161616" stroke-width="4"/><use href="#rl-note" fill="#fff6d6" stroke="#161616" stroke-width="4"/><path d="M-98-54H98" stroke="#161616" stroke-width="2" stroke-dasharray="5 5"/>
<g fill="#161616" text-anchor="middle"><text y="-73" class="ra-data" font-size="18" font-weight="650">7-DAY SAMPLE / 014</text><text class="ra-bri" x="-36" y="21" font-size="84" data-r="num">${tx("num")}</text><text class="ra-bri" x="52" y="14" font-size="37" letter-spacing=".5">of 60</text>${pips}<rect x="-91" y="78" width="141" height="14" fill="url(#rl-barcode)"/></g></g></g>
<g ${at("seal")}><g transform="translate(127 357) rotate(12) scale(.84)"><circle r="52" cx="3" cy="5" fill="#161616"/><circle r="52" fill="#ffe14a" stroke="#161616" stroke-width="4"/><circle r="44" fill="none" stroke="#161616" stroke-width="1.6" stroke-dasharray="3 3"/><text class="ra-bri" y="12" text-anchor="middle" font-size="38" fill="#161616">70%</text></g></g></g>
</g></g>
<g><path d="M-2 445H1202" stroke="#111126" stroke-width="11"/><path d="M-2 445H1202" stroke="#73718f" stroke-width="2" stroke-dasharray="6 7"/><path ${at("route")} stroke-width="4"/><g stroke="#10101d" stroke-width="5"><circle ${at("stopb")} cy="445" r="10" fill="#2ff3ff"/><circle ${at("stopt")} cy="445" r="10" fill="#00bd8e"/><circle ${at("stopg")} cy="445" r="10" fill="#ffe14a"/></g><g ${at("pass")}><path d="M-39-19H31L41-9V19L35 25H-39Z" fill="#ff3fb4" stroke="#10101d" stroke-width="3"/><path ${at("face")} d="M-39-20H29L38-11V18H-39Z" stroke="#10101d" stroke-width="3"/><path d="M-32-12V10M-27-12V10M28-6V10" stroke="#10101d" stroke-width="2.5"/><text data-r="id" x="0" y="9" text-anchor="middle" font-size="30" fill="#0b0b16" class="ra-arc">${tx("id")}</text></g></g>
</svg>`;
}
