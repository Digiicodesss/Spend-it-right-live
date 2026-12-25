import { useEffect } from "react";
import { prefersReducedMotion } from "./canvasTheme";

export default function useRevealObserver(containerRef) {
  useEffect(() => {
    const root = containerRef?.current;
    if (!root) return undefined;

    const nodes = Array.from(root.querySelectorAll("[data-reveal]"));
    if (nodes.length === 0) return undefined;

    if (prefersReducedMotion() || typeof IntersectionObserver === "undefined") {
      nodes.forEach((el) => el.classList.add("is-visible"));
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -32px 0px" }
    );

    nodes.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [containerRef]);
}
