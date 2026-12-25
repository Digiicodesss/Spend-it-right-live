import { useEffect, useRef } from "react";
import { observeThemeChange, prefersReducedMotion, readForegroundRgb } from "./canvasTheme";

const EDGE_CHARS = "─│╱╲+·░▒";
const FACE_CHARS = "·░▒▓";

const VERTICES = [
  { x: 1, y: 1, z: 1 },
  { x: -1, y: -1, z: 1 },
  { x: -1, y: 1, z: -1 },
  { x: 1, y: -1, z: -1 },
];

const EDGES = [
  [0, 1],
  [0, 2],
  [0, 3],
  [1, 2],
  [1, 3],
  [2, 3],
];

const FACES = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 2, 3],
  [1, 2, 3],
];

export default function AsciiTetrahedron({ className = "" }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    const reduced = prefersReducedMotion();
    const lgQuery = window.matchMedia("(min-width: 1024px)");
    let rgb = readForegroundRgb();
    let width = 0;
    let height = 0;
    let visible = true;
    let rafId = null;
    let a = 0.5;
    let b = 0.35;

    const rotate = (v) => {
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const cb = Math.cos(b);
      const sb = Math.sin(b);
      const x1 = v.x * ca - v.z * sa;
      const z1 = v.x * sa + v.z * ca;
      const y2 = v.y * cb - z1 * sb;
      const z2 = v.y * sb + z1 * cb;
      return { x: x1, y: y2, z: z2 };
    };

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
      if (width === 0 || height === 0 || !lgQuery.matches) return;
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.5;
      const scale = Math.min(width, height) * 0.32;
      const rv = VERTICES.map(rotate);

      const proj = rv.map((v) => {
        const p = 2.6 / (3.8 - v.z);
        return { sx: cx + v.x * scale * p, sy: cy + v.y * scale * p, z: v.z };
      });

      ctx.font = `400 12px "JetBrains Mono", "IBM Plex Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Soft face shading dots
      for (const [i0, i1, i2] of FACES) {
        const avgZ = (rv[i0].z + rv[i1].z + rv[i2].z) / 3;
        const alpha = Math.max(0.06, Math.min(0.32, 0.14 + (avgZ + 1) * 0.09));
        const chIdx = Math.min(
          FACE_CHARS.length - 1,
          Math.max(0, Math.floor(((avgZ + 1) / 2) * FACE_CHARS.length))
        );
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
        const steps = 6;
        for (let u = 1; u < steps; u += 1) {
          for (let v = 1; v < steps - u; v += 1) {
            const fu = u / steps;
            const fv = v / steps;
            const fw = 1 - fu - fv;
            const sx = proj[i0].sx * fw + proj[i1].sx * fu + proj[i2].sx * fv;
            const sy = proj[i0].sy * fw + proj[i1].sy * fu + proj[i2].sy * fv;
            ctx.fillText(FACE_CHARS[chIdx], sx, sy);
          }
        }
      }

      // Wireframe edges
      for (const [i0, i1] of EDGES) {
        const p0 = proj[i0];
        const p1 = proj[i1];
        const steps = 16;
        for (let s = 0; s <= steps; s += 1) {
          const t = s / steps;
          const sx = p0.sx + (p1.sx - p0.sx) * t;
          const sy = p0.sy + (p1.sy - p0.sy) * t;
          const z = p0.z + (p1.z - p0.z) * t;
          const alpha = Math.max(0.22, Math.min(0.92, 0.35 + (z + 1) * 0.28));
          const ch = s === 0 || s === steps ? "█" : EDGE_CHARS[(s + i0 + i1) % EDGE_CHARS.length];
          ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
          ctx.fillText(ch, sx, sy);
        }
      }
    };

    const tick = () => {
      if (!visible || !lgQuery.matches || width === 0 || height === 0) {
        rafId = null;
        return;
      }
      a += 0.008;
      b += 0.005;
      drawFrame();
      rafId = requestAnimationFrame(tick);
    };

    const startIfReady = () => {
      if (!lgQuery.matches) return;
      if (reduced) {
        drawFrame();
        return;
      }
      if (visible && width > 0 && height > 0 && rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const onMediaChange = () => {
      if (!lgQuery.matches && rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      } else {
        resize();
        startIfReady();
      }
    };

    resize();
    startIfReady();

    lgQuery.addEventListener("change", onMediaChange);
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
      lgQuery.removeEventListener("change", onMediaChange);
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
