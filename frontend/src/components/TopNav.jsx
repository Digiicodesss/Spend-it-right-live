import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2, Moon, Sun } from "lucide-react";
import AskAiMark from "./AskAiMark";

const TABS = [
  { id: "planner", label: "Budget Plan" },
  { id: "backtest", label: "Backtest" },
  { id: "explorer", label: "Creators" },
];

function BrandMark() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="shrink-0 text-zinc-900 transition-colors group-hover:text-blue-600 dark:text-white dark:group-hover:text-blue-400"
    >
      <rect x="2" y="10" width="4" height="8" rx="1" fill="currentColor" opacity="0.45" />
      <rect x="8" y="6" width="4" height="12" rx="1" fill="currentColor" opacity="0.72" />
      <rect x="14" y="2" width="4" height="16" rx="1" fill="currentColor" />
    </svg>
  );
}

function SlidingTabs({ activeTab, onTabChange, fullWidth = false }) {
  const navRef = useRef(null);
  const tabRefs = useRef({});
  const hasMeasuredRef = useRef(false);
  const [indicator, setIndicator] = useState({ left: 0, width: 0, ready: false, animate: false });

  const measure = useCallback(
    (allowAnimate) => {
      const el = tabRefs.current[activeTab];
      if (!el) return;
      setIndicator({
        left: el.offsetLeft,
        width: el.offsetWidth,
        ready: true,
        animate: allowAnimate,
      });
    },
    [activeTab]
  );

  useLayoutEffect(() => {
    const shouldAnimate = hasMeasuredRef.current;
    measure(shouldAnimate);
    hasMeasuredRef.current = true;
  }, [measure]);

  useEffect(() => {
    const onResize = () => measure(false);
    window.addEventListener("resize", onResize);

    let ro = null;
    if (typeof ResizeObserver !== "undefined" && navRef.current) {
      ro = new ResizeObserver(() => measure(false));
      ro.observe(navRef.current);
    }

    return () => {
      window.removeEventListener("resize", onResize);
      if (ro) ro.disconnect();
    };
  }, [measure]);

  return (
    <nav
      ref={navRef}
      aria-label="Primary navigation"
      className={`relative flex items-center gap-1 rounded-lg border border-zinc-200/80 bg-zinc-50/80 p-0.5 dark:border-white/10 dark:bg-white/[0.03] ${
        fullWidth ? "w-full" : ""
      }`}
    >
      {indicator.ready && (
        <span
          aria-hidden="true"
          className={`tab-indicator pointer-events-none absolute inset-y-0.5 left-0 rounded-md border border-zinc-200 bg-white shadow-sm dark:border-white/15 dark:bg-gray-800/90 ${
            indicator.animate
              ? "transition-[transform,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
              : ""
          }`}
          style={{
            transform: `translateX(${indicator.left}px)`,
            width: `${indicator.width}px`,
          }}
        />
      )}

      {TABS.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              if (node) tabRefs.current[tab.id] = node;
            }}
            type="button"
            onClick={() => onTabChange(tab.id)}
            className={`relative z-10 rounded-md px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 ${
              fullWidth ? "flex-1 py-2 text-center text-[12.5px]" : ""
            } ${
              active
                ? "text-zinc-900 dark:text-white"
                : "text-zinc-600 hover:text-zinc-900 dark:text-gray-300 dark:hover:text-white"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}

export default function TopNav({
  activeTab,
  onTabChange,
  onGoHome,
  healthStatus,
  onToggleAssistant,
  assistantOpen,
  isDark,
  onToggleTheme,
}) {
  const isWaking = healthStatus === "waking";
  const isOffline = healthStatus === "offline";

  return (
    <header className="pt-safe border-b border-zinc-200 bg-white/95 backdrop-blur-md transition-colors duration-150 dark:border-white/10 dark:bg-black/75">
      <div className="mx-auto w-full max-w-[1360px] px-3 sm:px-6 lg:px-8">
        {/* Top Row (Desktop single row / Mobile row 1) */}
        <div className="flex h-14 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-6">
            <button
              type="button"
              onClick={onGoHome}
              title="Return to overview"
              className="group flex shrink-0 items-center gap-2.5 rounded-md transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
            >
              <BrandMark />
              <span className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-white">
                Spend It Right
              </span>
            </button>

            <div className="hidden md:block">
              <SlidingTabs activeTab={activeTab} onTabChange={onTabChange} />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {isOffline && (
              <span className="hidden rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 sm:inline-block dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-300">
                API unreachable
              </span>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 dark:border-white/10 dark:bg-gray-800/80 dark:text-white dark:hover:bg-gray-700"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={onToggleAssistant}
              aria-label="Ask AI"
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md border px-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 md:gap-2 md:px-3.5 ${
                assistantOpen
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-gray-900"
                  : "border-zinc-200 bg-zinc-100 text-zinc-900 hover:bg-zinc-200/80 dark:border-white/10 dark:bg-gray-800/85 dark:text-white dark:hover:bg-gray-700"
              }`}
            >
              <AskAiMark size={16} showDot />
              <span>Ask AI</span>
            </button>
          </div>
        </div>

        {/* Mobile Row 2: Full-width evenly spaced tabs */}
        <div className="border-t border-zinc-100 py-2 md:hidden dark:border-white/10">
          <SlidingTabs activeTab={activeTab} onTabChange={onTabChange} fullWidth />
        </div>
      </div>

      {isWaking && (
        <div className="animate-fade-in border-t border-zinc-200 bg-zinc-50 px-4 py-1.5 text-center text-[12px] text-zinc-600 dark:border-white/10 dark:bg-black/80 dark:text-gray-300">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-teal-700 dark:text-blue-400" />
            Connecting to analytics service (cold start may take up to 30–50 seconds)
          </span>
        </div>
      )}
    </header>
  );
}
