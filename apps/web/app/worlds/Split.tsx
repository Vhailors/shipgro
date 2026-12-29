"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  split as rest,
  worlds,
  worldOrder,
  type World,
} from "../../../../packages/design/src/tokens";

type Lines = [number, number];
export type Baton = World | "next";
/** Something the visitor did to the split that a running walkthrough should yield to. */
export type SplitEvent = { kind: "seam" } | { kind: "lane"; world: World } | { kind: "navigate" };
type Api = {
  ready: boolean;
  narrow: boolean;
  open: World;
  /** The resting line positions the visitor chose, in percent. */
  lines: Lines;
  setOpen: (w: World) => void;
  /** Shows the lines moved by da and db percent from where they rest, without moving where they rest. */
  setBreath: (da: number, db: number) => void;
  setBaton: (baton: Baton | null) => void;
  widen: (w: World) => void;
  listen: (fn: (event: SplitEvent) => void) => () => void;
};
const SplitContext = createContext<Api | null>(null);
export const useSplit = () => useContext(SplitContext);

export const narrowQuery = "(max-width: 767px)";
export const reducedQuery = "(prefers-reduced-motion: reduce)";
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const round = (v: number) => Math.round(v * 10) / 10;
// Widened layouts: the named world takes the middle share, the other two split the rest.
const wide: Record<World, Lines> = {
  build: [56, 78],
  tend: [22, 78],
  grow: [22, 44],
};

export default function Split({
  children,
  label,
  followWorldLinks = false,
}: {
  children: ReactNode;
  label: string;
  followWorldLinks?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<Lines>([rest.line1, rest.line2]);
  const [open, setOpen] = useState<World>("build");
  const [narrow, setNarrow] = useState(false);
  const [ready, setReady] = useState(false);
  const [easing, setEasing] = useState(false);
  const [baton, setBaton] = useState<Baton | null>(null);
  // The shown lines differ from the resting ones only while a walkthrough breathes them.
  const breath = useRef<Lines>([0, 0]);
  const resting = useRef<Lines>(lines);
  // The lines the visitor set themselves, which a widened world returns to.
  const user = useRef<Lines>([rest.line1, rest.line2]);
  const listeners = useRef(new Set<(event: SplitEvent) => void>());
  const emit = useCallback((event: SplitEvent) => listeners.current.forEach((fn) => fn(event)), []);
  const listen = useCallback((fn: (event: SplitEvent) => void) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);

  useEffect(() => {
    const el = root.current;
    const header = el?.querySelector(".sample-header");
    if (!el || !header) return;
    const observer = new ResizeObserver(() => {
      el.style.setProperty("--header", `${header.getBoundingClientRect().height}px`);
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const mq = matchMedia(narrowQuery);
    const sync = () => setNarrow(mq.matches);
    sync();
    setReady(true);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Lines are written straight to the element so a walkthrough can move them every frame without rendering the
  // page again. Narrow screens leave them to the lane rules in worlds.css. The clamp matches relayFrame's, so the
  // artwork's worlds and the page's worlds meet at the same line.
  const paint = useCallback(() => {
    const el = root.current;
    if (!el) return;
    if (matchMedia(narrowQuery).matches) {
      el.style.removeProperty("--a");
      el.style.removeProperty("--b");
      return;
    }
    const a = clamp(resting.current[0] + breath.current[0], rest.gap, 100 - 2 * rest.gap);
    const b = clamp(resting.current[1] + breath.current[1], a + rest.gap, 100 - rest.gap);
    el.style.setProperty("--a", `${a}%`);
    el.style.setProperty("--b", `${b}%`);
  }, []);
  useLayoutEffect(() => {
    resting.current = lines;
    paint();
  }, [lines, narrow, paint]);
  const setBreath = useCallback((da: number, db: number) => {
    if (da === breath.current[0] && db === breath.current[1]) return;
    breath.current = [da, db];
    paint();
  }, [paint]);

  const [linkedTarget, setLinkedTarget] = useState<{ element: HTMLElement; fromStrip?: boolean }>();
  useEffect(() => {
    const el = root.current;
    if (!followWorldLinks || !narrow || !el) return;
    const follow = (hash: string) => {
      const target = document.getElementById(hash.slice(1));
      if (!target || !el.contains(target)) return;
      const world = worldOrder.find(w => target.closest(`:is(.amain, .apps) > .w-${w}`));
      if (!world) return;
      emit({ kind: "navigate" });
      setOpen(world);
      setLinkedTarget({ element: target });
    };
    const hashChanged = () => follow(location.hash);
    const clicked = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
      if (!link) return;
      // The address does not change here, so no hashchange follows to bring the highlight back.
      if (link.hash === location.hash) el.querySelector(":target")?.removeAttribute("data-entered");
      follow(link.hash);
    };
    hashChanged();
    addEventListener('hashchange', hashChanged);
    el.addEventListener('click', clicked);
    return () => {
      removeEventListener('hashchange', hashChanged);
      el.removeEventListener('click', clicked);
    };
  }, [followWorldLinks, narrow, emit]);
  useEffect(() => {
    linkedTarget?.element.focus({ preventScroll: true });
    if (linkedTarget?.fromStrip) root.current?.scrollIntoView();
    else linkedTarget?.element.scrollIntoView();
  }, [linkedTarget]);

  // A lane that closes and opens again restarts the styles' animations, so on the task page and in the room an
  // element gives up its entrance once it has run. Arriving at it by a link gives it back for the highlight.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const settle = (target: EventTarget | null) => {
      if (target instanceof Element && target.getAnimations().every((a) => !(a instanceof CSSAnimation) || a.playState === "finished"))
        target.setAttribute("data-entered", "");
    };
    const ended = (event: AnimationEvent) => settle(event.target);
    const arrived = () => el.querySelector(":target")?.removeAttribute("data-entered");
    // Entrances that ended before this ran sent their events to nobody.
    el.getAnimations({ subtree: true }).forEach((a) => a.effect instanceof KeyframeEffect && settle(a.effect.target));
    el.addEventListener("animationend", ended);
    addEventListener("hashchange", arrived);
    return () => {
      el.removeEventListener("animationend", ended);
      removeEventListener("hashchange", arrived);
    };
  }, []);

  // Sentences set once per world are scaled so every copy spans the same width.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => {
      const spans = Array.from(el.querySelectorAll<HTMLElement>(".fit > span"));
      if (matchMedia(narrowQuery).matches) {
        spans.forEach((s) => (s.style.fontSize = ""));
        return;
      }
      const target = el.clientWidth * 0.88;
      for (const s of spans) {
        s.style.fontSize = "100px";
        s.style.fontSize = `${clamp((100 * target) / s.offsetWidth, 12, 220)}px`;
      }
    };
    fit();
    document.fonts?.ready.then(fit);
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, []);

  // On wide screens the Build copy of a crossing sentence is the one read aloud and
  // tabbed to; in lanes only the open world's copy is displayed, so it takes that role.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const primary = narrow ? open : "build";
    el.querySelectorAll<HTMLElement>(".rowS > .cp").forEach((cp) => {
      const own = cp.classList.contains(`w-${primary}`);
      if (own) cp.removeAttribute("aria-hidden");
      else cp.setAttribute("aria-hidden", "true");
      cp.querySelectorAll<HTMLElement>("a, button").forEach(
        (c) => (c.tabIndex = own ? 0 : -1),
      );
    });
  }, [narrow, open]);

  // A walkthrough redraws its artwork at the new lines at once, so on its page the worlds move at once too.
  const moveTo = useCallback((next: Lines, ease: boolean) => {
    setEasing(ease && !listeners.current.size && !matchMedia(reducedQuery).matches);
    setLines(next);
  }, []);

  const widen = useCallback(
    (w: World) => {
      emit({ kind: "lane", world: w });
      if (matchMedia(narrowQuery).matches) return setOpen(w);
      const target = wide[w];
      const already = lines[0] === target[0] && lines[1] === target[1];
      moveTo(already ? user.current : target, true);
    },
    [lines, moveTo, emit],
  );

  // A drag sets the resting line under the pointer, less any breathing shown at the time, so the seam stays
  // under the pointer while a paused walkthrough holds its frame.
  function drag(index: 0 | 1, x: number) {
    const box = root.current!.getBoundingClientRect();
    const pct = ((x - box.left) / box.width) * 100 - breath.current[index];
    const [a, b] = lines;
    const next: Lines =
      index === 0
        ? [round(clamp(pct, rest.gap, b - rest.gap)), b]
        : [a, round(clamp(pct, a + rest.gap, 100 - rest.gap))];
    user.current = next;
    moveTo(next, false);
  }
  function nudge(index: 0 | 1, delta: number) {
    const [a, b] = lines;
    const next: Lines =
      index === 0
        ? [round(clamp(a + delta, rest.gap, b - rest.gap)), b]
        : [a, round(clamp(b + delta, a + rest.gap, 100 - rest.gap))];
    user.current = next;
    moveTo(next, false);
  }
  function reset() {
    emit({ kind: "seam" });
    user.current = [rest.line1, rest.line2];
    moveTo(user.current, true);
  }

  const api = useMemo<Api>(
    () => ({ ready, narrow, open, lines, setOpen, setBreath, setBaton, widen, listen }),
    [ready, narrow, open, lines, setBreath, widen, listen],
  );

  return (
    <SplitContext.Provider value={api}>
      <div
        ref={root}
        className={"split" + (easing ? " ease" : "")}
        data-open={open}
        data-baton={baton ?? undefined}
        data-ready={ready ? "" : undefined}
        role="group"
        aria-label={label}
      >
        <div className="bgl" aria-hidden="true">
          {worldOrder.map((w) => (
            <div key={w} className={`w-${w} tex`} />
          ))}
        </div>
        {children}
        {worldOrder.map((w) => (
          <button
            key={w}
            type="button"
            className={`lane-strip strip-${w} w-${w}`}
            onClick={() => {
              emit({ kind: "lane", world: w });
              setOpen(w);
              const lane = root.current?.querySelector<HTMLElement>(`.hero > .w-${w}, .amain > .w-${w}`);
              if (lane) {
                lane.tabIndex = -1;
                setLinkedTarget({ element: lane, fromStrip: true });
              }
            }}
            hidden={!narrow || open === w}
          >
            <span>Open {worlds[w].name}</span>
          </button>
        ))}
        {([0, 1] as const).map((i) => (
          <div key={i} className={`seam s${i}`}>
            {ready && !narrow && (
              <span
                className="knob"
                role="slider"
                tabIndex={0}
                aria-label={
                  i === 0
                    ? "Move the line between Build and Tend"
                    : "Move the line between Tend and Grow"
                }
                aria-valuemin={i === 0 ? rest.gap : lines[0] + rest.gap}
                aria-valuemax={i === 0 ? lines[1] - rest.gap : 100 - rest.gap}
                aria-valuenow={lines[i]}
                aria-valuetext={`${lines[i]}% of the width`}
                onPointerDown={(e) => {
                  emit({ kind: "seam" });
                  const knob = e.currentTarget;
                  knob.setPointerCapture(e.pointerId);
                  const move = (ev: PointerEvent) => drag(i, ev.clientX);
                  const up = () => {
                    knob.removeEventListener("pointermove", move);
                    knob.removeEventListener("pointerup", up);
                    knob.removeEventListener("pointercancel", up);
                  };
                  knob.addEventListener("pointermove", move);
                  knob.addEventListener("pointerup", up);
                  knob.addEventListener("pointercancel", up);
                }}
                onDoubleClick={reset}
                onKeyDown={(e) => {
                  const d =
                    e.key === "ArrowLeft" ? -rest.step : e.key === "ArrowRight" ? rest.step : 0;
                  if (d) {
                    e.preventDefault();
                    emit({ kind: "seam" });
                    nudge(i, d);
                  } else if (e.key === "Home" || e.key === "Escape") {
                    e.preventDefault();
                    reset();
                  }
                }}
              >
                <span className="knob-face" aria-hidden="true" />
              </span>
            )}
          </div>
        ))}
      </div>
    </SplitContext.Provider>
  );
}

export function WorldName({
  world,
  children,
}: {
  world: World;
  children: ReactNode;
}) {
  const api = useSplit();
  return (
    <button
      type="button"
      className="world-name"
      onClick={() => api?.widen(world)}
      aria-label={`Make ${worlds[world].name} wider`}
    >
      {children}
    </button>
  );
}
