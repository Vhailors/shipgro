"use client";
import { useEffect } from "react";
import { useStillFrames } from "./Relay";
import { reducedQuery } from "./Split";

// Each marked block enters once, the first time it comes into view. Only blocks still below the screen when the
// page loads wait for it, so nothing already on screen blinks, and the server's markup stays complete without
// scripts. Still frames and reduced motion show everything at once.
export function Reveal() {
  const still = useStillFrames();
  useEffect(() => {
    const blocks = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]:not([data-shown])"));
    const show = (el: HTMLElement, entrance = true) => {
      el.removeAttribute("data-wait");
      el.setAttribute("data-shown", entrance ? "" : "now");
      // A lane that closes and opens again restarts the styles' animations, so an entrance loses its mark once run.
      if (entrance)
        Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => show(el, false));
    };
    if (still || matchMedia(reducedQuery).matches || !("IntersectionObserver" in window)) {
      blocks.forEach((el) => show(el, false));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          show(entry.target as HTMLElement);
        }
      },
      // A block counts as seen once its top is clear of the screen's bottom edge. Asking for a share of the block
      // instead would leave one much taller than the screen, such as the room's terminals, waiting for ever.
      { rootMargin: "0px 0px -10% 0px" },
    );
    const boxes = blocks.map((el) => el.getBoundingClientRect());
    const bottom = innerHeight;
    for (const [index, el] of blocks.entries()) {
      Array.from(el.children).forEach((child, i) => (child as HTMLElement).style.setProperty("--n", String(i)));
      const box = boxes[index]!;
      // A block in a closed lane has no box yet; it enters when its lane opens.
      const unseen = box.top >= bottom || (box.width === 0 && box.height === 0);
      if (!unseen) {
        show(el, false);
        continue;
      }
      el.setAttribute("data-wait", "");
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [still]);
  return null;
}
