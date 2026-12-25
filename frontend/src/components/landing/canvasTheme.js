export function readForegroundRgb() {
  if (typeof window === "undefined") return [24, 24, 27];
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue("--fg-hex")
    .trim();

  if (raw.startsWith("#")) {
    const hex = raw.slice(1);
    const full =
      hex.length === 3
        ? hex
            .split("")
            .map((c) => c + c)
            .join("")
        : hex;
    const n = parseInt(full, 16);
    if (!Number.isNaN(n)) {
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
  }
  return document.documentElement.classList.contains("dark")
    ? [255, 255, 255]
    : [24, 24, 27];
}

export function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function observeThemeChange(callback) {
  if (typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(() => callback());
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}
