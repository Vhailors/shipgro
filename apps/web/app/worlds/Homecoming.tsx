"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion, worldOrder, type World } from "../../../../packages/design/src/tokens";
import { useStillFrames } from "./Relay";
import { reducedQuery, useSplit } from "./Split";

// The sample's results ticket: 60 reached email verification, 42 finished, 18 stopped.
const MARKS = 60;
const FINISHED = 42;
const STOPPED = MARKS - FINISHED;
/** The section's clock runs this many seconds; every beat below is a second on it. */
const END = 10;
const BUTTON_ON = 7.6;

type Point = { x: number; y: number };
type Layer = { from: Point[]; to: Point[]; hop: number; width: number };
type Geometry = { narrow: boolean; m: number; layers: Record<World, Layer> };

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const span = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const arc = (f: number) => 4 * f * (1 - f);

// The tokens' cubic-bezier, solved for y at a given x by bisection, so the section eases as the rest of the page.
const [x1, y1, x2, y2] = motion.ease;
const bez = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
function ease(x: number) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (bez(x1, x2, mid) < x) lo = mid;
    else hi = mid;
  }
  return bez(y1, y2, (lo + hi) / 2);
}
const entrance = motion.entrance / 1000;
const stagger = motion.stagger / 1000;
/** A one-pass entrance starting at second a, 0 before and 1 once it has run. */
const enter = (t: number, a: number) => ease(span(t, a, a + entrance));
const markAt = (i: number) => 0.1 + (i * (1 - 0.1 - entrance)) / (MARKS - 1);

// Desktop: from 1.8 s each square, 0.2 s apart, drops to the top of the sentence, rolls left in hops of about
// 140 px with a quarter turn each, and hops up into its slot on the task 015 card.
const leaveAt = (j: number) => 1.8 + 0.2 * j;
const DROP = 0.35;
const HOP_TIME = 0.2;
const RISE = 0.5;
const HOP_LENGTH = 140;
function route(from: Point, to: Point) {
  const hops = Math.max(1, Math.round((from.x - to.x) / HOP_LENGTH));
  const s = leaveAt(0);
  return { hops, step: (from.x - to.x) / hops, s, rolled: s + DROP + hops * HOP_TIME };
}
// Phone: each lane plays its own beat, Grow, then Tend, then Build, and the clock opens the lane of its beat.
const PHONE_TEND = 3;
const PHONE_BUILD = 4.9;
const phoneLane = (t: number): World => (t < PHONE_TEND ? "grow" : t < PHONE_BUILD ? "tend" : "build");

/** The position of an element inside its world layer, which transforms leave alone. */
function within(el: HTMLElement, layer: HTMLElement): Point {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== layer) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return { x, y };
}

export function Homecoming({ taskPath, title }: { taskPath: string; title: string }) {
  const root = useRef<HTMLDivElement>(null);
  const split = useSplit();
  const still = useStillFrames();
  const clock = useRef({ t: END, playing: false, raf: 0, last: 0, chosen: false });
  const geometry = useRef<Geometry | null>(null);
  const drawRef = useRef<(t: number) => void>(() => {});
  const shownTop = useRef<number | null>(null);
  const [state, setState] = useState<"rest" | "playing" | "paused" | "done">("done");
  const [ready, setReady] = useState(false);
  const [motionless, setMotionless] = useState(false);
  const narrow = split?.narrow ?? false;
  const open = split?.open ?? "build";
  const lines = split?.lines;
  const splitRef = useRef(split);
  splitRef.current = split;

  // Every element the clock moves, gathered once per world layer.
  const parts = useRef<Record<World, {
    layer: HTMLElement;
    marks: HTMLElement[];
    slots: HTMLElement[];
    movers: HTMLElement[];
    fades: HTMLElement[];
    button: HTMLElement | null;
    trail: SVGPathElement | null;
    trailBox: SVGSVGElement | null;
    lane: HTMLElement | null;
  }> | null>(null);

  const measure = useCallback(() => {
    const el = root.current;
    const p = parts.current;
    if (!el || !p) return;
    const isNarrow = matchMedia("(max-width: 767px)").matches;
    const m = p.grow.marks[0]?.offsetWidth || p[open].marks[0]?.offsetWidth || 22;
    const layers = {} as Record<World, Layer>;
    for (const w of worldOrder) {
      const { layer, marks, slots, lane } = p[w];
      const laneBox = lane ? within(lane, layer) : { x: 0, y: 0 };
      layers[w] = {
        from: marks.slice(FINISHED).map((mark) => within(mark, layer)),
        to: slots.map((slot) => within(slot, layer)),
        hop: laneBox.y + (lane?.offsetHeight ?? 0) - m - 10,
        width: layer.offsetWidth,
      };
    }
    geometry.current = { narrow: isNarrow, m, layers };
  }, [open]);

  // One frame of the section at second t of its clock. The final frame, t = END, is also what the server draws.
  const draw = useCallback((t: number) => {
    const p = parts.current;
    const g = geometry.current;
    if (!p || !g) return;
    for (const w of worldOrder) {
      const { marks, slots, movers, fades, button, trail, trailBox } = p[w];
      // Desktop squares cross the lines on one route, read from the worlds where they start and end; on a phone
      // each lane draws its own beat.
      const own = g.layers[w];
      const from = g.narrow ? own.from : g.layers.grow.from;
      const to = g.narrow ? own.to : g.layers.build.to;
      const hop = g.narrow ? own.hop : g.layers.build.hop;
      const hopHeight = Math.min(60, Math.max(28, hop * 0.12));
      fades.forEach((node) => {
        const f = enter(t, Number(node.dataset.at ?? 0));
        node.style.opacity = f === 1 ? "" : String(Math.round(f * 100) / 100);
      });
      marks.forEach((mark, i) => {
        const f = enter(t, markAt(i));
        let dx = 0;
        if (i >= FINISHED) {
          const j = i - FINISHED;
          const leaves = g.narrow ? 1.2 + 0.08 * j : leaveAt(j);
          if (!g.narrow && t >= 1.2 && t < leaves) dx = Math.sin((t - 1.2) * 28 + j) * 2.5 * (1 - span(t, 1.2, 1.8));
          mark.toggleAttribute("data-gone", t >= leaves);
        }
        mark.style.opacity = f === 1 ? "" : String(Math.round(f * 100) / 100);
        mark.style.translate = f === 1 && dx === 0 ? "" : `${dx.toFixed(1)}px ${(-30 * (1 - f)).toFixed(1)}px`;
      });
      movers.forEach((mover, j) => {
        const a = from[j] ?? { x: 0, y: 0 };
        const b = to[j] ?? { x: 0, y: 0 };
        let x = a.x;
        let y = a.y;
        let turn = 0;
        let shown = false;
        let landed = false;
        if (!g.narrow) {
          const { hops, step } = route(a, b);
          const s = leaveAt(j);
          const t1 = s + DROP;
          const t2 = t1 + hops * HOP_TIME;
          const t3 = t2 + RISE;
          landed = t >= t3;
          shown = t >= s && !landed;
          if (t < t1) y = lerp(a.y, hop, span(t, s, t1) ** 2);
          else if (t < t2) {
            const q = (t - t1) / HOP_TIME;
            const f = q - Math.floor(q);
            x = a.x - step * q;
            y = hop - hopHeight * arc(f);
            turn = -90 * q;
          } else {
            const f = span(t, t2, t3);
            x = b.x;
            y = lerp(hop, b.y, ease(f)) - hopHeight * 1.2 * Math.sin(Math.PI * f);
          }
        } else if (w === "grow") {
          // Out of the grid, down to the lane and rolling out of it to the left.
          const s = 1.2 + 0.08 * j;
          shown = t >= s && t < s + 1.2;
          if (t < s + 0.3) y = lerp(a.y, hop, span(t, s, s + 0.3) ** 2);
          else {
            const q = (t - s - 0.3) / 0.2;
            x = a.x - (a.x + g.m * 3) * (q / 4.5);
            y = hop - 36 * arc(q - Math.floor(q));
            turn = -90 * q;
          }
        } else if (w === "tend") {
          // Across the lane from the right edge to the left one.
          const s = PHONE_TEND + 0.08 * j;
          const f = span(t, s, s + 1);
          shown = f > 0 && f < 1;
          const q = f * 5;
          x = lerp(own.width, -g.m * 2, f);
          y = hop - 36 * arc(q - Math.floor(q));
          turn = -90 * q;
        } else {
          // In from the right edge along the lane, then up into its slot.
          const s = PHONE_BUILD + 0.1 * j;
          landed = t >= s + 1.1;
          shown = t >= s && !landed;
          if (t < s + 0.7) {
            const f = span(t, s, s + 0.7);
            const q = f * 3;
            x = lerp(own.width, b.x, f);
            y = hop - 36 * arc(q - Math.floor(q));
            turn = -90 * q;
          } else {
            const f = span(t, s + 0.7, s + 1.1);
            x = b.x;
            y = lerp(hop, b.y, ease(f)) - 40 * Math.sin(Math.PI * f);
          }
        }
        mover.style.opacity = shown ? "1" : "0";
        if (shown) mover.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${turn.toFixed(1)}deg)`;
        slots[j]?.toggleAttribute("data-on", landed);
      });
      // The first square's dashed trail draws behind it and stays at rest, in each world's line style.
      if (trail && trailBox) {
        const a = from[0];
        const b = to[0];
        if (g.narrow || !a || !b) trail.setAttribute("d", "");
        else {
          const { hops, step, s, rolled } = route(a, b);
          const c = g.m / 2;
          let d = `M${(a.x + c).toFixed(1)} ${(hop + c).toFixed(1)}`;
          for (let k = 0; k < hops; k++) {
            const xa = a.x + c - step * k;
            const xb = xa - step;
            d += ` Q${((xa + xb) / 2).toFixed(1)} ${(hop + c - 2 * hopHeight).toFixed(1)} ${xb.toFixed(1)} ${(hop + c).toFixed(1)}`;
          }
          trail.setAttribute("d", d);
          const head = t < s + DROP ? a.x + c : a.x + c - step * ((t - s - DROP) / HOP_TIME);
          trailBox.style.clipPath = t >= rolled ? "" : t < s + DROP ? "inset(0 0 0 100%)" : `inset(0 0 0 ${Math.max(0, head).toFixed(0)}px)`;
        }
      }
      if (button) {
        const on = span(t, BUTTON_ON, BUTTON_ON + 0.4);
        button.style.opacity = on === 1 ? "" : (0.35 + 0.65 * on).toFixed(2);
        button.style.scale = on > 0 && on < 1 ? (1 + 0.06 * Math.sin(Math.PI * on)).toFixed(3) : "";
      }
    }
  }, []);
  drawRef.current = draw;

  const cut = useCallback(() => still || matchMedia(reducedQuery).matches, [still]);

  const stop = useCallback((next: "paused" | "done") => {
    const c = clock.current;
    c.playing = false;
    cancelAnimationFrame(c.raf);
    c.last = 0;
    setState(next);
  }, []);

  // On a phone the clock opens the lane of each beat unless the visitor chose one. Opening a lane changes the
  // height of every row above, so the section is kept where it was on screen.
  const follow = useCallback((t: number) => {
    const api = splitRef.current;
    const c = clock.current;
    if (!api?.narrow || c.chosen) return;
    const lane = phoneLane(t);
    if (api.open === lane) return;
    shownTop.current = root.current?.getBoundingClientRect().top ?? null;
    api.setOpen(lane);
  }, []);

  const tick = useCallback((now: number) => {
    const c = clock.current;
    if (!c.playing) return;
    // A frame later than 140 ms moves the clock 140 ms, so a stalled tab resumes where it stalled.
    const delta = c.last ? Math.min(140, now - c.last) : 0;
    c.last = now;
    c.t = Math.min(END, c.t + delta / 1000);
    drawRef.current(c.t);
    follow(c.t);
    if (c.t >= END) stop("done");
    else c.raf = requestAnimationFrame(tick);
  }, [follow, stop]);

  const play = useCallback((from?: number) => {
    const c = clock.current;
    if (cut()) {
      c.t = END;
      drawRef.current(END);
      return;
    }
    if (from !== undefined) c.t = from;
    c.chosen = false;
    c.playing = true;
    c.last = 0;
    setState("playing");
    drawRef.current(c.t);
    follow(c.t);
    cancelAnimationFrame(c.raf);
    c.raf = requestAnimationFrame(tick);
  }, [cut, follow, tick]);

  const toggle = useCallback(() => {
    const c = clock.current;
    if (c.playing) stop("paused");
    else play(c.t >= END ? 0 : undefined);
  }, [play, stop]);

  // Gather the parts once; the server's markup is already the final frame.
  useLayoutEffect(() => {
    const el = root.current!;
    const gather = (w: World) => {
      const layer = el.querySelector<HTMLElement>(`:scope > .cp.w-${w}`)!;
      const all = (s: string) => Array.from(layer.querySelectorAll<HTMLElement>(s));
      return {
        layer,
        marks: all(".hc-grid i"),
        slots: all(".hc-slots i"),
        movers: all(".hc-movers i"),
        fades: all("[data-at]"),
        button: layer.querySelector<HTMLElement>(".hc-task .btn"),
        trail: layer.querySelector<SVGPathElement>(".hc-trail path"),
        trailBox: layer.querySelector<SVGSVGElement>(".hc-trail"),
        lane: layer.querySelector<HTMLElement>(".hc-lane"),
      };
    };
    parts.current = { build: gather("build"), tend: gather("tend"), grow: gather("grow") };
    setReady(true);
  }, []);

  // Moved lines, a new width, an opened lane or late fonts move every point, so the showing frame is drawn again.
  useLayoutEffect(() => {
    measure();
    drawRef.current(clock.current.t);
  }, [measure, narrow, open, lines]);
  useLayoutEffect(() => {
    if (shownTop.current === null || !root.current) return;
    const moved = root.current.getBoundingClientRect().top - shownTop.current;
    shownTop.current = null;
    if (Math.abs(moved) > 0.5) scrollBy(0, moved);
  }, [open]);
  useEffect(() => {
    const el = root.current!;
    let frame = 0;
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        measure();
        drawRef.current(clock.current.t);
      });
    };
    const resized = new ResizeObserver(again);
    resized.observe(el);
    document.fonts?.ready.then(again);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
    };
  }, [measure]);

  // A lane the visitor opens is theirs until they replay.
  const listen = split?.listen;
  useEffect(
    () =>
      listen?.((event) => {
        if (event.kind === "lane") clock.current.chosen = true;
      }),
    [listen],
  );

  // It plays once, the first time a tenth of it shows. A section already on screen when the page loads, reduced
  // motion and still frames show the final frame, with Replay for the first.
  useEffect(() => {
    const el = root.current!;
    const c = clock.current;
    setMotionless(cut());
    if (cut()) {
      stop("done");
      c.t = END;
      drawRef.current(END);
      return;
    }
    if (c.playing || c.t < END || !("IntersectionObserver" in window)) return;
    const box = el.getBoundingClientRect();
    if (box.top < innerHeight && box.bottom > 0) return;
    c.t = 0;
    drawRef.current(0);
    setState("rest");
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        play(0);
      },
      { threshold: 0.1 },
    );
    observer.observe(el);
    // Someone who reaches the link by keyboard before it plays gets the final frame at once.
    const focused = () => {
      if (clock.current.t >= END) return;
      observer.disconnect();
      stop("done");
      clock.current.t = END;
      drawRef.current(END);
    };
    el.addEventListener("focusin", focused);
    return () => {
      observer.disconnect();
      el.removeEventListener("focusin", focused);
    };
  }, [cut, play, stop]);

  useEffect(() => () => cancelAnimationFrame(clock.current.raf), []);

  const replay = state === "playing" ? "Pause" : state === "done" ? "Replay" : "Play";
  return (
    <div className="rowS home" id="loop" ref={root}>
      {worldOrder.map((w, i) => (
        <div key={w} className={`cp w-${w}`} aria-hidden={i > 0 ? true : undefined}>
          <div className="hc c-build">
            <p className="hc-cap">
              <span className="no">01 / Build</span>
              <span className="mono">Brief · Diff 014 · you signed off</span>
            </p>
            <article className="card hc-task" data-at={0} aria-label="Task 015">
              <p className="mono">Task 015 · proposed</p>
              <p className="h hc-title">{title}</p>
              <div className="hc-slots" aria-hidden="true">
                {Array.from({ length: STOPPED }, (_, j) => (
                  <i key={j} data-on="" />
                ))}
              </div>
              <p className="hc-from">Filled by the {STOPPED} who stopped at verification</p>
              <a className="btn" href={taskPath} tabIndex={i > 0 ? -1 : undefined}>
                Open the next task
              </a>
            </article>
          </div>
          <div className="hc c-tend">
            <p className="hc-cap">
              <span className="no">02 / Tend</span>
              <span className="mono">Release 014 · commit matched</span>
            </p>
            <div className="card hc-release" data-at={stagger}>
              <p className="mono">Release 014</p>
              <b className="h">3/3</b>
              <ul aria-label="Release checks">
                {["Unit", "Preview", "Signup"].map((check) => (
                  <li key={check}>{check}</li>
                ))}
              </ul>
            </div>
            <p className="hc-ride" data-at={2}>
              The {STOPPED} who stopped ride back through Tend to Build.
            </p>
          </div>
          <div className="hc c-grow">
            <p className="hc-cap">
              <span className="no">03 / Grow</span>
              <span className="mono">Launch clip 00:08 · 7-day sample</span>
            </p>
            <p className="hc-reached" data-at={0.2}>
              <b className="h">{MARKS}</b> reached email verification
            </p>
            <div
              className="hc-grid"
              role="img"
              aria-label={`${FINISHED} circles for completed signups and ${STOPPED} empty places for the people who stopped at verification`}
            >
              {Array.from({ length: MARKS }, (_, k) => (
                <i
                  key={k}
                  aria-hidden="true"
                  className={k < FINISHED ? "finished" : "stopped"}
                  data-gone={k < FINISHED ? undefined : ""}
                />
              ))}
            </div>
            <p className="hc-legend" data-at={0.9}>
              <span><i className="finished" />{FINISHED} finished</span>
              <span><i className="stopped" />{STOPPED} stopped here</span>
            </p>
          </div>
          <div className="hc-lane" aria-hidden="true" />
          <p className="h hc-words">
            {worldOrder.map((word, k) => (
              <span key={word} className={`c-${word}`}>
                <span>{["Make it.", "Ship it.", "Grow it."][k]}</span>{k < 2 ? " " : ""}
              </span>
            ))}
          </p>
          <button
            type="button"
            className="btn hc-replay"
            hidden={!ready || motionless}
            tabIndex={i > 0 ? -1 : undefined}
            onClick={toggle}
          >
            {replay}
          </button>
          <div className="hc-movers" aria-hidden="true">
            <svg className="hc-trail">
              <path d="" vectorEffect="non-scaling-stroke" />
            </svg>
            {Array.from({ length: STOPPED }, (_, j) => (
              <i key={j} />
            ))}
          </div>
        </div>
      ))}
      <p className="sr-only">
        In the 7-day sample, {MARKS} people reached email verification after the launch clip and {FINISHED} finished.
        The {STOPPED} who stopped travel back from Grow through Tend and fill task 015 in Build:{" "}
        {title.toLowerCase()}.
      </p>
    </div>
  );
}
