import { useEffect, useRef } from "react";
import { observeThemeChange, prefersReducedMotion, readForegroundRgb } from "./canvasTheme";

const CHARS = "·∘○◯◌●◉";

export default function AsciiWave({ className = "" }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    const reduced = prefersReducedMotion();
    let rgb = readForegroundRgb();
    let width = 0;
    let height = 0;
    let visible = true;
    let rafId = null;
    let phase = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(0, Math.floor(rect.width));
      height = Math.max(0, Math.floor(rect.height));
      if (width === 0 || height === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = () => {
      if (width === 0 || height === 0) return;
      ctx.clearRect(0, 0, width, height);

      const cellX = 22;
      const cellY = 18;
      const cols = Math.ceil(width / cellX);
      const rows = Math.ceil(height / cellY);

      ctx.font = `400 12px "JetBrains Mono", "IBM Plex Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const wave =
            Math.sin(c * 0.22 + phase) * 0.5 +
            Math.cos(r * 0.35 - phase * 0.7) * 0.5;
          const norm = (wave + 1) / 2;
          const idx = Math.min(CHARS.length - 1, Math.max(0, Math.floor(norm * CHARS.length)));
          const alpha = 0.04 + norm * 0.14;
          ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
          ctx.fillText(CHARS[idx], c * cellX + cellX * 0.5, r * cellY + cellY * 0.5);
        }
      }
    };

    const tick = () => {
      if (!visible || width === 0 || height === 0) {
        rafId = null;
        return;
      }
      phase += 0.018;
      drawFrame();
      rafId = requestAnimationFrame(tick);
    };

    const startIfReady = () => {
      if (reduced) {
        drawFrame();
        return;
      }
      if (visible && width > 0 && height > 0 && rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
    };

    resize();
    startIfReady();

    const resizeObserver = new ResizeObserver(() => {
      resize();
      if (reduced) drawFrame();
      else startIfReady();
    });
    resizeObserver.observe(canvas);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        visible = entries.some((e) => e.isIntersecting);
        if (visible) startIfReady();
        else if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      },
      { threshold: 0.01 }
    );
    intersectionObserver.observe(canvas);

    const stopTheme = observeThemeChange(() => {
      rgb = readForegroundRgb();
      drawFrame();
    });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      stopTheme();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none block h-full w-full select-none ${className}`}
    />
  );
}
