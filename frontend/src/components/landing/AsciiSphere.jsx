import { useEffect, useRef } from "react";
import { observeThemeChange, prefersReducedMotion, readForegroundRgb } from "./canvasTheme";

const CHARS = "░▒▓█▀▄▌▐│─┤├┴┬╭╮╰╯";

export default function AsciiSphere({ className = "" }) {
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
    let angleY = 0.4;
    let angleX = 0.25;

    // Precompute sphere surface points once (Fibonacci lattice for even density).
    const numPoints = 620;
    const points = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < numPoints; i += 1) {
      const y = 1 - (i / (numPoints - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      points.push({ x, y, z, idx: i });
    }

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

      const radius = Math.min(width, height) * 0.42;
      const cx = width * 0.5;
      const cy = height * 0.5;
      const cosY = Math.cos(angleY);
      const sinY = Math.sin(angleY);
      const cosX = Math.cos(angleX);
      const sinX = Math.sin(angleX);

      const projected = points.map((p) => {
        // Rotate around Y then X
        const x1 = p.x * cosY - p.z * sinY;
        const z1 = p.x * sinY + p.z * cosY;
        const y2 = p.y * cosX - z1 * sinX;
        const z2 = p.y * sinX + z1 * cosX;

        const perspective = 1.9 / (2.9 - z2);
        return {
          sx: cx + x1 * radius * perspective * 1.15,
          sy: cy + y2 * radius * perspective * 1.15,
          z: z2,
          idx: p.idx,
        };
      });

      projected.sort((a, b) => a.z - b.z);

      const fontSize = Math.max(10, Math.min(15, Math.round(radius / 14)));
      ctx.font = `400 ${fontSize}px "JetBrains Mono", "IBM Plex Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let i = 0; i < projected.length; i += 1) {
        const pt = projected[i];
        const alpha = Math.max(0.08, Math.min(0.95, 0.2 + (pt.z + 1) * 0.4));
        const charIdx = Math.min(
          CHARS.length - 1,
          Math.max(0, Math.floor(((pt.z + 1) / 2) * (CHARS.length - 1)))
        );
        const ch = CHARS[(charIdx + (pt.idx % 3 === 0 ? 1 : 0)) % CHARS.length];
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
        ctx.fillText(ch, pt.sx, pt.sy);
      }
    };

    const tick = () => {
      if (!visible || width === 0 || height === 0) {
        rafId = null;
        return;
      }
      angleY += 0.0045;
      angleX = 0.22 + Math.sin(angleY * 0.6) * 0.12;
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
      className={`block h-full w-full select-none ${className}`}
    />
  );
}
