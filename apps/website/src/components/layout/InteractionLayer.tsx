"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * Site-wide, dependency-free interaction effects, attached once with event delegation so server
 * components can opt in with a class or data attribute instead of becoming client components:
 *
 * - `.spotlight` cards get --mx/--my so a soft accent border follows the pointer.
 * - `[data-magnetic]` elements drift a few pixels toward the pointer.
 * - `[data-pointer-glow]` regions get --gx/--gy for the hero dot reveal.
 * - `[data-reveal]` elements are marked revealed when they scroll into view.
 *
 * Pointer effects run only for fine pointers with motion allowed, and at most once per frame.
 */
export function InteractionLayer() {
  const pathname = usePathname();

  // Pointer effects.
  useEffect(() => {
    const fine = window.matchMedia("(pointer: fine)");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let last: PointerEvent | null = null;
    let magnet: HTMLElement | null = null;

    const resetMagnet = () => {
      if (!magnet) return;
      magnet.style.removeProperty("--tx");
      magnet.style.removeProperty("--ty");
      magnet = null;
    };

    const apply = () => {
      frame = 0;
      const e = last;
      if (!e || !(e.target instanceof Element)) return;
      const target = e.target;

      const card = target.closest<HTMLElement>(".spotlight");
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - r.left}px`);
        card.style.setProperty("--my", `${e.clientY - r.top}px`);
      }

      const glow = target.closest<HTMLElement>("[data-pointer-glow]");
      if (glow) {
        const r = glow.getBoundingClientRect();
        glow.style.setProperty("--gx", `${e.clientX - r.left}px`);
        glow.style.setProperty("--gy", `${e.clientY - r.top}px`);
      }

      const m = target.closest<HTMLElement>("[data-magnetic]");
      if (m !== magnet) resetMagnet();
      if (m) {
        magnet = m;
        const r = m.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
        const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
        m.style.setProperty("--tx", `${(dx * 5).toFixed(2)}px`);
        m.style.setProperty("--ty", `${(dy * 4).toFixed(2)}px`);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (!fine.matches || reduce.matches || e.pointerType !== "mouse") return;
      last = e;
      if (!frame) frame = window.requestAnimationFrame(apply);
    };
    const onLeave = () => resetMagnet();

    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      if (frame) window.cancelAnimationFrame(frame);
      resetMagnet();
    };
  }, []);

  // Scroll reveals, re-scanned on every client navigation.
  useEffect(() => {
    const pending = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]")).filter(
      (el) => !el.hasAttribute("data-revealed"),
    );
    if (typeof IntersectionObserver === "undefined") {
      pending.forEach((el) => el.setAttribute("data-revealed", ""));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.setAttribute("data-revealed", "");
            io.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    pending.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [pathname]);

  return null;
}
