"use client";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { motion, relay as settings, worldOrder } from "../../../../packages/design/src/tokens";
import { chapterNames, chapterOf, relayArt, relayFrame, stopAt } from "./relayFrame";
import { narrowQuery, reducedQuery, useSplit } from "./Split";

type Chapter = 0 | 1 | 2 | 3;
/** What the controls show; the position itself is read by the drawers, so a frame renders no React tree. */
type View = {
  playing: boolean;
  hold: boolean;
  still: boolean;
  reduced: boolean;
  chapter: Chapter;
  started: boolean;
  end: boolean;
};
type Clock = ReturnType<typeof createClock>;

const cues = settings.cues;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const same = (a: View, b: View) =>
  (Object.keys(a) as (keyof View)[]).every((key) => a[key] === b[key]);

// One normalized clock, 0 to 1, drives every frame. Play, pause, replay, seeking and the chapter buttons only
// move this number, so a position reached forwards or backwards draws the same frame. On narrow screens whatever
// moves the clock also opens the lane of its chapter, unless the visitor chose the lane.
function createClock(openLane: (chapter: Chapter) => void) {
  let stage: HTMLElement | null = null;
  let t = 0;
  let playing = false;
  let hold = false;
  let still: boolean = settings.stillFrames;
  let reduced = false;
  let raf = 0;
  let last = 0;
  const subscribers = new Set<() => void>();
  const drawers = new Set<() => void>();
  const cut = () => still || reduced;
  const stop = () => stopAt(hold);
  const snapshot = (): View => ({
    playing,
    hold,
    still,
    reduced,
    chapter: chapterOf(t),
    started: t > 0,
    end: t >= stop() - 1e-5,
  });
  let view = snapshot();
  // The artwork shows by more than a tenth, below the sticky header and above the screen's bottom edge.
  function seen() {
    if (!stage) return false;
    const box = stage.getBoundingClientRect();
    const header = document.querySelector(".sample-header")?.getBoundingClientRect().bottom ?? 0;
    return Math.min(box.bottom, innerHeight) - Math.max(box.top, header) > box.height / 10;
  }
  function publish() {
    const next = snapshot();
    if (same(next, view)) return;
    view = next;
    subscribers.forEach((fn) => fn());
  }
  function draw() {
    drawers.forEach((fn) => fn());
    publish();
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(raf);
    last = 0;
    publish();
  }
  function tick(now: number) {
    if (!playing) return;
    // Nothing plays where nobody can see it.
    if (document.hidden || !seen()) return pause();
    // About 30 frames a second reads as smooth at this pace and halves the work, since each one rewrites the
    // artwork and moves both lines of the page. A frame later than 140 ms moves the clock 140 ms, so a stalled
    // tab resumes where it stalled instead of jumping ahead.
    if (last && now - last < 24) {
      raf = requestAnimationFrame(tick);
      return;
    }
    const delta = last ? Math.min(140, now - last) : 0;
    last = now;
    const chapter = chapterOf(t);
    t = Math.min(stop(), t + delta / settings.playMs);
    draw();
    if (chapterOf(t) !== chapter) openLane(chapterOf(t));
    if (t >= stop()) pause();
    else raf = requestAnimationFrame(tick);
  }
  function seek(position: number, follow = true) {
    pause();
    t = clamp(position, 0, stop());
    // Still frames show finished frames only, so any position settles on its chapter's frame.
    if (cut()) t = cues[chapterOf(t)];
    draw();
    if (follow) openLane(chapterOf(t));
  }
  function play() {
    if (playing) return pause();
    if (!seen()) stage?.scrollIntoView({ block: "center" });
    if (cut()) return seek(cues[(chapterOf(t) + 1) % (hold ? 2 : 4)]!);
    if (t >= stop() - 1e-5) t = 0;
    playing = true;
    last = 0;
    draw();
    openLane(chapterOf(t));
    raf = requestAnimationFrame(tick);
  }
  return {
    read: () => ({ t, hold, cut: cut(), depth: settings.depthPct / 100 }),
    view: () => view,
    subscribe(fn: () => void) {
      subscribers.add(fn);
      return () => void subscribers.delete(fn);
    },
    drawer(fn: () => void) {
      drawers.add(fn);
      fn();
      return () => void drawers.delete(fn);
    },
    redraw: draw,
    /** The artwork, which a start brings into view and whose leaving the view pauses the clock. */
    setStage(el: HTMLElement | null) {
      stage = el;
    },
    play,
    pause,
    seek,
    cue: (chapter: Chapter) => seek(cues[chapter]),
    /** Jumps to the frame of a lane the visitor opened, which a held walkthrough may not reach. */
    lane: (index: 0 | 1 | 2) => seek(cues[index], false),
    setHold(next: boolean) {
      if (next === hold) return;
      hold = next;
      seek(settings.holdAt);
    },
    setStill(next: boolean) {
      still = next;
      seek(cues[chapterOf(t)], false);
    },
    setReduced(next: boolean, settle: boolean) {
      reduced = next;
      if (settle && cut()) seek(cues[chapterOf(t)], false);
      else {
        pause();
        draw();
      }
    },
  };
}

const RelayContext = createContext<Clock | null>(null);
const useClock = () => useContext(RelayContext)!;
const useView = (clock: Clock) => useSyncExternalStore(clock.subscribe, clock.view, clock.view);
/** The sample response the walkthrough shows, shared by every control that switches it. */
export function useSampleHold() {
  const clock = useClock();
  const hold = () => clock.view().hold;
  return [useSyncExternalStore(clock.subscribe, hold, hold), clock.setHold] as const;
}
const noSubscribe = () => () => {};
/** True while the walkthrough shows finished frames only, by the visitor's choice or the system's. The project
    room has no walkthrough, so there it is always false. */
export function useStillFrames() {
  const clock = useContext(RelayContext);
  return useSyncExternalStore(
    clock?.subscribe ?? noSubscribe,
    () => (clock ? clock.view().still || clock.view().reduced : false),
    () => false,
  );
}

export function RelayProvider({ children }: { children: ReactNode }) {
  const split = useSplit();
  const splitRef = useRef(split);
  splitRef.current = split;
  const [clock] = useState(() =>
    createClock((chapter) => {
      const api = splitRef.current;
      if (api?.narrow) api.setOpen(worldOrder[chapter % 3]!);
    }),
  );
  const view = useView(clock);

  useEffect(() => {
    const motion = matchMedia(reducedQuery);
    clock.setReduced(motion.matches, false);
    const changed = () => clock.setReduced(motion.matches, true);
    const hidden = () => document.hidden && clock.pause();
    motion.addEventListener("change", changed);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      motion.removeEventListener("change", changed);
      document.removeEventListener("visibilitychange", hidden);
      clock.pause();
    };
  }, [clock]);

  // A drag, a lane or a followed link is the visitor taking over, so the walkthrough waits.
  const listen = split?.listen;
  useEffect(
    () =>
      listen?.((event) => {
        if (event.kind === "lane") clock.lane(worldOrder.indexOf(event.world) as 0 | 1 | 2);
        else clock.pause();
      }),
    [listen, clock],
  );

  const setBaton = split?.setBaton;
  useEffect(() => {
    setBaton?.(view.started ? (view.chapter === 3 ? "next" : worldOrder[view.chapter]!) : null);
  }, [setBaton, view.started, view.chapter]);

  return <RelayContext.Provider value={clock}>{children}</RelayContext.Provider>;
}

type Shape = { lines: readonly [number, number]; narrow: boolean; lane: 0 | 1 | 2 };

// The rows beside the artwork keep the height of their tallest breathing layout, so text that wraps as a seam moves
// never pushes the artwork up or down while it plays. Choosing Still frames keeps those heights, so that the button
// stays under the pointer; a system that asks for reduced motion never breathes and needs none.
function fitRows(page: HTMLElement, clock: Clock, shape: Shape) {
  const rows = Array.from(page.querySelectorAll<HTMLElement>(".row3.level"));
  rows.forEach((row) => (row.style.minHeight = ""));
  const { depth } = clock.read();
  if (shape.narrow || clock.view().reduced || depth === 0) return;
  const tallest = rows.map(() => 0);
  // A row is often tallest between two resting layouts, just before a line unwraps, so the whole clock is sampled.
  // The seams move on these rows alone, because moving them on the page would lay all of it out each time.
  for (let i = 0; i <= 20; i++) {
    const frame = relayFrame({ t: i / 20, depth, cut: false, hold: false, ...shape });
    rows.forEach((row) => {
      row.style.setProperty("--a", `${frame.a}%`);
      row.style.setProperty("--b", `${frame.b}%`);
    });
    rows.forEach((row, j) => (tallest[j] = Math.max(tallest[j]!, row.offsetHeight)));
  }
  rows.forEach((row, i) => {
    row.style.removeProperty("--a");
    row.style.removeProperty("--b");
    row.style.minHeight = `${tallest[i]}px`;
  });
}

/** The layered artwork across all three worlds, drawn at its resting frame on the server. */
export function RelayStage() {
  const clock = useClock();
  const { lines, narrow, open, setBreath } = useSplit()!;
  const lane = worldOrder.indexOf(open) as 0 | 1 | 2;
  const host = useRef<HTMLDivElement>(null);
  const art = useMemo(() => ({ __html: relayArt() }), []);
  const shape = useRef<Shape>({ lines, narrow, lane });

  useLayoutEffect(() => {
    const el = host.current!;
    const page = el.closest(".split")!;
    const nodes = new Map<string, Element>();
    el.querySelectorAll("[data-r]").forEach((node) => nodes.set(node.getAttribute("data-r")!, node));
    const shown = new Map<Element, Record<string, string>>();
    const put = (node: Element | null | undefined, name: string, value: string) => {
      if (!node) return;
      const known = shown.get(node) ?? {};
      if (known[name] === value) return;
      known[name] = value;
      shown.set(node, known);
      node.setAttribute(name, value);
    };
    const write = (node: Element | null | undefined, value: string) => {
      if (node && node.textContent !== value) node.textContent = value;
    };
    const all = (selector: string) => Array.from(page.querySelectorAll<HTMLElement>(selector));
    const one = (selector: string) => page.querySelector<HTMLElement>(selector);
    const heroes = worldOrder.map((w) => one(`.hero > .w-${w}`));
    const diffLines = all("[data-play=line]");
    const checks = all("[data-play=check]");
    const score = one("[data-play=score]");
    const count = one("[data-play=count]");
    const bar = one("[data-play=bar]");
    const verdict = one("[data-relay=verdict]");
    const original = one("[data-relay=original]");
    const card = one("[data-relay=build]");
    const seek = page.querySelector<HTMLInputElement>(".relay-seek");
    const position = one(".relay-position");

    clock.setStage(el);
    const undraw = clock.drawer(() => {
      const { t, hold, cut, depth } = clock.read();
      const frame = relayFrame({ t, depth, cut, hold, ...shape.current });
      for (const [key, attrs] of Object.entries(frame.nodes)) {
        const node = nodes.get(key);
        for (const [name, value] of Object.entries(attrs)) put(node, name, String(value));
      }
      for (const [key, value] of Object.entries(frame.text)) write(nodes.get(key), value);
      if (!shape.current.narrow) setBreath(frame.a - shape.current.lines[0], frame.b - shape.current.lines[1]);
      heroes.forEach((cell, i) => cell?.style.setProperty("--lift", String(Math.round(frame.lift[i]! * 1000) / 1000)));

      const { facts } = frame;
      diffLines.forEach((line, i) => put(line, "data-on", String(i === 0 ? facts.struck : facts.added)));
      checks.forEach((check, i) => put(check, "data-on", String(i < facts.checks)));
      write(score, `${facts.checks}/3`);
      write(count, frame.text.num!);
      bar?.style.setProperty("width", `${Math.round(700 * facts.counted) / 10}%`);
      put(card, "data-face", facts.returned ? "next" : "diff");
      write(verdict, facts.verdict);
      put(verdict, "data-hold", String(hold));
      put(original, "data-off", String(!hold));
      if (seek) {
        seek.value = String(Math.round(t * 1000));
        const seconds = ((t * settings.playMs) / 1000).toFixed(1);
        seek.setAttribute("aria-valuetext", `${chapterNames[frame.chapter]} · ${seconds} seconds`);
        write(position, `${seconds}s`);
      }
    });
    return () => {
      clock.setStage(null);
      undraw();
    };
  }, [clock, setBreath]);

  // A moved seam or an opened lane redraws the frame that is showing.
  useLayoutEffect(() => {
    shape.current = { lines, narrow, lane };
    clock.redraw();
  }, [clock, lines, narrow, lane]);

  useLayoutEffect(() => {
    const page = host.current!.closest<HTMLElement>(".split")!;
    // Split syncs its media query after hydration. The narrow grid already sizes these rows.
    if (!narrow && matchMedia(narrowQuery).matches) return;
    const fit = () => fitRows(page, clock, shape.current);
    fit();
    if (narrow) return;
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    let width = page.clientWidth;
    const resized = new ResizeObserver(() => {
      if (page.clientWidth === width) return;
      width = page.clientWidth;
      later();
    });
    resized.observe(page);
    document.fonts?.ready.then(later);
    let { reduced } = clock.view();
    const unsubscribe = clock.subscribe(() => {
      if (clock.view().reduced === reduced) return;
      ({ reduced } = clock.view());
      later();
    });
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      unsubscribe();
    };
  }, [clock, narrow]);

  // Fitting the rows lays them out 21 times, so a dragged or nudged seam waits until it rests.
  useEffect(() => {
    const page = host.current!.closest<HTMLElement>(".split")!;
    const rested = setTimeout(() => fitRows(page, clock, shape.current), motion.press);
    return () => clearTimeout(rested);
  }, [clock, lines]);

  // Still frames stop every other movement on the page too, as reduced motion does.
  useEffect(() => {
    const page = host.current!.closest(".split")!;
    const sync = () => page.toggleAttribute("data-still", clock.read().cut);
    sync();
    return clock.subscribe(sync);
  }, [clock]);

  return <div className="relay-plate" ref={host} dangerouslySetInnerHTML={art} />;
}

/** What comes next: the proposed task, or the hold a mismatched response leaves. */
export function RelayNext({ taskPath, title }: { taskPath: string; title: string }) {
  const [hold, setHold] = useSampleHold();
  const link = useRef<HTMLAnchorElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!hold && moveFocus.current) link.current?.focus();
    moveFocus.current = false;
  }, [hold]);
  return (
    <div className="relay-next">
      <div data-off={hold}>
        <p>
          <small>Proposed task 015</small>
          <strong>{title}</strong>
        </p>
        <a className="relay-go" href={taskPath} ref={link}>
          Open task 015 →
        </a>
      </div>
      <div className="relay-hold" data-off={!hold}>
        <p>
          <small>Sample response · Mismatch</small>
          <strong>Hold the launch brief.</strong>
        </p>
        <button
          type="button"
          className="relay-go"
          onClick={() => {
            moveFocus.current = true;
            setHold(false);
          }}
        >
          Show a match →
        </button>
      </div>
    </div>
  );
}

const chapterNotes = {
  build: "Build: move Team name out of signup.",
  tend: "Tend: check release 014.",
  hold: "Tend: the page served a different commit. Hold the launch brief.",
  grow: "Grow: 42 of 60 finished signup.",
  next: "Proposed task 015: investigate email verification.",
};

const holdInfo = "Tend stops at the wrong commit. Grow still shows the original sample, not a result of this response.";

/** The walkthrough's own controls: transport, scrubber, chapters, the sample response and still frames. */
export function RelayPlayer() {
  const clock = useClock();
  const { ready, narrow } = useSplit()!;
  const view = useView(clock);
  const cut = view.still || view.reduced;
  const toggle = cut ? "Next" : view.playing ? "Pause" : view.end ? "Replay" : "Play";
  const info = view.hold
    ? holdInfo
    : cut
      ? "Choose Build, Tend, Grow or Return to inspect each finished frame."
      : narrow
        ? "Play or scrub the change. Tap a side strip to see another world."
        : "Play, scrub or drag a divider. Switch to Mismatch to see what stops at Tend.";
  return (
    <div className="relay-player" role="group" aria-label="Walk through the signup change">
      <div className="relay-transport">
        <button
          type="button"
          className="relay-toggle"
          data-state={toggle.toLowerCase()}
          disabled={!ready}
          aria-label={{ Next: "Next frame", Pause: "Pause the change", Replay: "Replay the change", Play: "Play the change" }[toggle]}
          onClick={clock.play}
        >
          <i aria-hidden="true" />
          {toggle}
        </button>
        <input
          className="relay-seek"
          type="range"
          min={0}
          max={view.hold ? Math.round(settings.holdAt * 1000) : 1000}
          step={1}
          defaultValue={0}
          disabled={!ready || cut}
          aria-label="Scrub the signup change, forward or backward"
          onChange={(e) => clock.seek(Number(e.currentTarget.value) / 1000)}
        />
        {/* An <output> would be a live region, read aloud ten times a second while playing. */}
        <span className="relay-position">0.0s</span>
      </div>
      <div className="relay-chapters" role="group" aria-label="Jump to a chapter">
        {chapterNames.map((name, i) => (
          <button
            key={name}
            type="button"
            className={`c-${i}`}
            aria-pressed={view.chapter === i}
            disabled={!ready || (view.hold && i > 1)}
            onClick={() => clock.cue(i as Chapter)}
          >
            <span>0{i + 1}</span>
            {name}
          </button>
        ))}
      </div>
      <div className="relay-response" role="group" aria-label="Sample response">
        {[false, true].map((hold) => (
          <button
            key={String(hold)}
            type="button"
            aria-pressed={view.hold === hold}
            disabled={!ready}
            onClick={() => clock.setHold(hold)}
          >
            {hold ? "Mismatch" : "Match"}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="relay-still"
        aria-pressed={cut}
        disabled={!ready || view.reduced}
        onClick={() => clock.setStill(!view.still)}
      >
        {view.reduced ? "System: still frames" : "Still frames"}
      </button>
      <p className="relay-info" role="status" data-room={holdInfo}><span>{info}</span></p>
    </div>
  );
}

/** The header's button, which plays the walkthrough from wherever the page is scrolled. */
export function PlayControls() {
  const clock = useClock();
  const { ready } = useSplit()!;
  const view = useView(clock);
  const cut = view.still || view.reduced;
  const label = cut
    ? "Next frame"
    : view.playing
      ? "Pause the change"
      : view.end
        ? "Replay"
        : view.started
          ? "Resume"
          : "Play the change";
  const note = !view.started
    ? ""
    : view.chapter === 3
      ? chapterNotes.next
      : view.chapter === 1 && view.hold
        ? chapterNotes.hold
        : chapterNotes[worldOrder[view.chapter]!];
  return (
    <span className="play-controls">
      <button
        type="button"
        className="btn"
        data-state={cut ? "next" : view.playing ? "pause" : "play"}
        disabled={!ready}
        onClick={clock.play}
      >
        <i aria-hidden="true" />
        {label}
        {!cut && <span aria-hidden="true">{settings.playMs / 1000}s</span>}
      </button>
      <span className="sr-only" role="status">{note}</span>
    </span>
  );
}
