import { useEffect, useState } from "react";

const BAR_COUNT = 16;
const IDLE_LEVELS = Array.from({ length: BAR_COUNT }, () => 0.18);

export default function AudioWaveform({ active }) {
  const [levels, setLevels] = useState(IDLE_LEVELS);

  useEffect(() => {
    if (!active) {
      setLevels(IDLE_LEVELS);
      return undefined;
    }

    let cancelled = false;
    let rafId = null;
    let audioCtx = null;
    let stream = null;

    const cleanup = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (stream) {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // ignore
          }
        });
        stream = null;
      }
      if (audioCtx && audioCtx.state !== "closed") {
        audioCtx.close().catch(() => {});
        audioCtx = null;
      }
    };

    const start = async () => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          cleanup();
          return;
        }
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) {
          cleanup();
          return;
        }
        audioCtx = new Ctx();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);

        const data = new Uint8Array(analyser.frequencyBinCount);
        const sample = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(data);

          let sumSq = 0;
          for (let i = 0; i < data.length; i += 1) {
            const v = data[i] / 255;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / Math.max(1, data.length));

          const next = Array.from({ length: BAR_COUNT }, (_, idx) => {
            const binIdx = Math.min(data.length - 1, Math.floor((idx / BAR_COUNT) * data.length));
            const binVal = data[binIdx] / 255;
            return Math.max(0.14, Math.min(1, 0.14 + binVal * 0.72 + rms * 0.35));
          });
          setLevels(next);
          rafId = requestAnimationFrame(sample);
        };
        rafId = requestAnimationFrame(sample);
      } catch {
        cleanup();
      }
    };

    start();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [active]);

  return (
    <div aria-label="Microphone audio level" className="flex h-6 items-center gap-[3px] px-1">
      {levels.map((lvl, idx) => (
        <span
          key={idx}
          className="w-[2.5px] rounded-full bg-zinc-900 transition-[height] duration-75 dark:bg-blue-400"
          style={{ height: `${Math.round(lvl * 22)}px` }}
        />
      ))}
    </div>
  );
}
