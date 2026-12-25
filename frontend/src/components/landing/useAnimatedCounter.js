import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "./canvasTheme";

export default function useAnimatedCounter(target, durationMs = 2000) {
  const ref = useRef(null);
  const [value, setValue] = useState(0);
  const hasRunRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    const numericTarget = Number(target);
    if (!Number.isFinite(numericTarget)) return undefined;

    if (prefersReducedMotion()) {
      setValue(numericTarget);
      hasRunRef.current = true;
      return undefined;
    }

    let rafId = null;

    const startAnimation = () => {
      if (hasRunRef.current) {
        setValue(numericTarget);
        return;
      }
      hasRunRef.current = true;
      const startTime = performance.now();

      const tick = (now) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        // Cubic ease-out
        const eased = 1 - Math.pow(1 - t, 3);
        setValue(Math.round(numericTarget * eased));
        if (t < 1) {
          rafId = requestAnimationFrame(tick);
        } else {
          setValue(numericTarget);
        }
      };

      rafId = requestAnimationFrame(tick);
    };

    if (!el || typeof IntersectionObserver === "undefined") {
      startAnimation();
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          startAnimation();
          observer.disconnect();
        }
      },
      { threshold: 0.2 }
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [target, durationMs]);

  return { ref, display: value.toLocaleString("en-IN") };
}
