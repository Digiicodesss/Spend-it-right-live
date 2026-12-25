import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Copy, Menu, Moon, Sun, X } from "lucide-react";
import AsciiSphere from "./AsciiSphere";
import AsciiTetrahedron from "./AsciiTetrahedron";
import AsciiWave from "./AsciiWave";
import CodePreview from "./CodePreview";
import useRevealObserver from "./useRevealObserver";
import useAnimatedCounter from "./useAnimatedCounter";
import {
  fetchBacktest,
  fetchHealth,
  fetchPresets,
  getCachedBacktest,
  getCachedPresets,
} from "../../lib/api";
import {
  briefShortLabel,
  formatCompact,
  formatPct,
  formatSignedPct,
  stripChannelIds,
} from "../../utils/formatters";

const ROTATING_WORDS = ["forecast", "audit", "allocate", "verify"];

const MARQUEE_ROW_1 = [
  "Budget ≤ ₹10,00,000",
  "Min 4 Creators",
  "Max 2 Mega (1M+)",
  "Max 3 Posts / Creator",
  "Max 35% Share",
];

const MARQUEE_ROW_2 = [
  "Shorts & Long-form Split",
  "Strict Sep 25 Time Split",
  "Shift-Invariant Engagement",
  "Conformal 80% Intervals",
  "Human-in-the-Loop Approval",
];

const WORKFLOW_STEPS = [
  {
    num: "01",
    title: "Trend Scout",
    desc: "Measures 4-week topic velocity against an 8-week baseline separately for Shorts and long-form uploads.",
  },
  {
    num: "02",
    title: "Influencer Intel",
    desc: "Predicts low, expected, and high reach via temporal LightGBM quantiles calibrated with split conformal bounds.",
  },
  {
    num: "03",
    title: "Campaign Auditor",
    desc: "Scores authenticity with IsolationForest peer checks, transparency notes, and TF-IDF brief alignment.",
  },
  {
    num: "04",
    title: "Conflict Resolver & Optimizer",
    desc: "Reconciles agent disagreements, enforces all 5 budget rules via ILP, and returns an auditable schedule.",
  },
];

const INSPECT_TABS = [
  { id: "plan", label: "API Plan" },
  { id: "conflicts", label: "Conflicts" },
  { id: "backtest", label: "Backtest JSON" },
];

function BrandMark({ className = "" }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect x="2" y="10" width="4" height="8" rx="1" fill="currentColor" opacity="0.45" />
      <rect x="8" y="6" width="4" height="12" rx="1" fill="currentColor" opacity="0.72" />
      <rect x="14" y="2" width="4" height="16" rx="1" fill="currentColor" />
    </svg>
  );
}

function AnimatedStat({ label, value }) {
  const { ref, display } = useAnimatedCounter(value ?? 0, 2000);
  const ready = value !== null && value !== undefined && Number.isFinite(Number(value));
  return (
    <div ref={ref} className="px-6 py-5">
      <div className="font-display text-[42px] leading-none tracking-tight text-[var(--fg-hex)] tabular-nums sm:text-[48px]">
        {ready ? display : "—"}
      </div>
      <div className="mt-2 text-[12px] text-[var(--muted-hex)]">{label}</div>
    </div>
  );
}

export default function LandingPage({ isDark, onToggleTheme, onNavigate }) {
  const rootRef = useRef(null);
  const ctaBoxRef = useRef(null);

  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [wordIdx, setWordIdx] = useState(0);
  const [activeStep, setActiveStep] = useState(0);
  const [activeLocIdx, setActiveLocIdx] = useState(0);
  const [locPaused, setLocPaused] = useState(false);
  const [inspectTab, setInspectTab] = useState("plan");
  const [copied, setCopied] = useState(false);
  const [istTime, setIstTime] = useState("");

  // Live background hydration (SWR cached for instant repeat loads, never blocking).
  const [health, setHealth] = useState(null);
  const [sunscreenPlan, setSunscreenPlan] = useState(() => {
    const cached = getCachedPresets();
    const found = (cached?.presets || []).find((p) => p.brief_id === "sunscreen");
    return found?.sample_plan || null;
  });
  const [backtest, setBacktest] = useState(() => getCachedBacktest());
  const [showWakeNote, setShowWakeNote] = useState(false);

  useRevealObserver(rootRef);

  useEffect(() => {
    let active = true;
    let arrived = Boolean(getCachedBacktest());
    const wakeTimer = setTimeout(() => {
      if (active && !arrived) setShowWakeNote(true);
    }, 2500);

    fetchHealth()
      .then((h) => {
        if (!active) return;
        arrived = true;
        setShowWakeNote(false);
        setHealth(h);
      })
      .catch(() => {});
    fetchPresets()
      .then((res) => {
        if (!active) return;
        const found = (res?.presets || []).find((p) => p.brief_id === "sunscreen");
        if (found?.sample_plan) setSunscreenPlan(found.sample_plan);
      })
      .catch(() => {});
    fetchBacktest()
      .then((bt) => {
        if (!active) return;
        arrived = true;
        setShowWakeNote(false);
        setBacktest(bt);
      })
      .catch(() => {});
    return () => {
      active = false;
      clearTimeout(wakeTimer);
    };
  }, []);

  // Scroll state for floating pill header
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Close mobile drawer on Escape & lock body scroll while open
  useEffect(() => {
    if (!mobileOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [mobileOpen]);

  // Rotating hero word (every 2.5s)
  useEffect(() => {
    const id = setInterval(() => setWordIdx((i) => (i + 1) % ROTATING_WORDS.length), 2500);
    return () => clearInterval(id);
  }, []);

  // Auto-progressing How It Works step (every 5s)
  useEffect(() => {
    const id = setInterval(() => setActiveStep((s) => (s + 1) % WORKFLOW_STEPS.length), 5000);
    return () => clearInterval(id);
  }, [activeStep]);

  // Cycling backtest highlight rows (every 2s, pauses on hover)
  useEffect(() => {
    if (locPaused) return undefined;
    const id = setInterval(() => setActiveLocIdx((i) => (i + 1) % 3), 2000);
    return () => clearInterval(id);
  }, [locPaused]);

  // Subtle live IST clock
  useEffect(() => {
    const update = () => {
      try {
        const str = new Intl.DateTimeFormat("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }).format(new Date());
        setIstTime(`${str} IST`);
      } catch {
        setIstTime("");
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, []);

  // Real JSON snapshots for How It Works
  const stepCode = useMemo(() => {
    const topics = (sunscreenPlan?.rising_topics || []).slice(0, 3).map((t) => ({
      term: t.term,
      format: t.is_short ? "short" : "long_form",
      trend_score: t.trend_score,
      momentum_lift_pct: t.momentum_lift_pct,
      recent_post_count: t.recent_post_count,
    }));
    const firstCreator = sunscreenPlan?.selected_creators?.[0];
    const firstConflict = sunscreenPlan?.conflicts_resolved?.[0];

    if (activeStep === 0) {
      return JSON.stringify(
        sunscreenPlan
          ? { agent: "trend_scout", niche: "skincare_beauty", rising_topics: topics }
          : { agent: "trend_scout", status: "awaiting live API snapshot", fields: ["term", "format", "trend_score", "momentum_lift_pct"] },
        null,
        2
      );
    }
    if (activeStep === 1) {
      return JSON.stringify(
        firstCreator
          ? {
              agent: "influencer_intel",
              creator: firstCreator.channel_title,
              posts_allocated: firstCreator.posts_allocated,
              forecast_total: firstCreator.forecast_total,
            }
          : { agent: "influencer_intel", status: "awaiting live API snapshot", fields: ["low_views", "expected_views", "high_views", "expected_engagement"] },
        null,
        2
      );
    }
    if (activeStep === 2) {
      return JSON.stringify(
        firstCreator
          ? {
              agent: "campaign_auditor",
              creator: firstCreator.channel_title,
              trust_score: firstCreator.scores?.trust_score,
              brand_fit_score: firstCreator.scores?.brand_fit_score,
              hidden_likes_rate: firstCreator.hidden_likes_rate,
            }
          : { agent: "campaign_auditor", status: "awaiting live API snapshot", fields: ["trust_score", "brand_fit_score", "evidence_flags"] },
        null,
        2
      );
    }
    return JSON.stringify(
      sunscreenPlan
        ? {
            solver: sunscreenPlan.solver_meta?.solver,
            status: sunscreenPlan.solver_meta?.status,
            total_spend_inr: sunscreenPlan.total_spend_inr,
            all_constraints_passed: sunscreenPlan.all_constraints_passed,
            conflicts_resolved_count: sunscreenPlan.conflicts_resolved_count,
            sample_action: firstConflict
              ? { creator: firstConflict.channel_title, type: firstConflict.conflict_type, action: firstConflict.action_taken }
              : null,
          }
        : { solver: "HiGHS", status: "awaiting live API snapshot", fields: ["total_spend_inr", "constraint_checks", "conflicts_resolved"] },
      null,
      2
    );
  }, [activeStep, sunscreenPlan]);

  // Real JSON snapshots for Inspect Output
  const inspectCode = useMemo(() => {
    if (inspectTab === "plan") {
      if (!sunscreenPlan) {
        return JSON.stringify({ status: "connecting", endpoint: "GET /api/presets" }, null, 2);
      }
      return JSON.stringify(
        {
          brief_id: sunscreenPlan.brief?.brief_id,
          budget_inr: sunscreenPlan.budget_inr,
          total_spend_inr: sunscreenPlan.total_spend_inr,
          all_constraints_passed: sunscreenPlan.all_constraints_passed,
          predicted_totals: sunscreenPlan.predicted_totals,
          selected_creators: (sunscreenPlan.selected_creators || []).map((c) => ({
            channel_title: c.channel_title,
            subscriber_tier: c.subscriber_tier,
            posts_allocated: c.posts_allocated,
            total_cost_inr: c.total_cost_inr,
            trust_score: c.scores?.trust_score,
            brand_fit_score: c.scores?.brand_fit_score,
          })),
        },
        null,
        2
      );
    }
    if (inspectTab === "conflicts") {
      if (!sunscreenPlan) {
        return JSON.stringify({ status: "connecting", endpoint: "GET /api/presets" }, null, 2);
      }
      return JSON.stringify(
        (sunscreenPlan.conflicts_resolved || []).slice(0, 4).map((c) => ({
          creator: c.channel_title,
          tier: c.subscriber_tier,
          conflict_type: c.conflict_type,
          action_taken: c.action_taken,
          rationale: stripChannelIds(c.rationale),
        })),
        null,
        2
      );
    }
    if (!backtest) {
      return JSON.stringify({ status: "connecting", endpoint: "GET /api/backtest" }, null, 2);
    }
    return JSON.stringify(
      {
        split: backtest.intel_metrics?.split,
        views_with_era_flag: backtest.intel_metrics?.views_with_era_flag?.overall,
        engagement_shift_invariant: backtest.intel_metrics?.engagement_shift_invariant?.overall,
        lifts: Object.fromEntries(
          Object.entries(backtest.brief_comparisons || {}).map(([k, v]) => [k, v.lifts])
        ),
      },
      null,
      2
    );
  }, [inspectTab, sunscreenPlan, backtest]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inspectCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleCtaMove = (e) => {
    const box = ctaBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    box.style.setProperty("--spot-x", `${e.clientX - rect.left}px`);
    box.style.setProperty("--spot-y", `${e.clientY - rect.top}px`);
    box.style.setProperty("--spot-opacity", "1");
  };

  const handleCtaLeave = () => {
    const box = ctaBoxRef.current;
    if (!box) return;
    box.style.setProperty("--spot-opacity", "0");
  };

  const scrollToSection = (id) => {
    setMobileOpen(false);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const briefIds = ["sunscreen", "gaming_headset", "protein_snack"];
  const eraOverall = backtest?.intel_metrics?.views_with_era_flag?.overall;
  const creatorsCount = health?.creator_count ?? backtest?.schema_check?.creators_count ?? null;
  const postsCount = health?.post_count ?? backtest?.schema_check?.posts_count ?? null;
  const testPostsCount = backtest?.intel_metrics?.split?.test_posts ?? null;

  return (
    <div ref={rootRef} className="relative min-h-dvh overflow-x-clip bg-[#FAFAFA] text-[#18181B] dark:bg-transparent dark:text-white">
      <div className="midnight-backdrop" aria-hidden="true" />
      {/* 1. Floating Shrinking Header */}
      <header
        className={`site-header ${scrolled ? "is-scrolled px-3 sm:px-4" : "px-0"}`}
        style={{
          paddingTop: scrolled
            ? "max(0.5rem, env(safe-area-inset-top, 0px))"
            : "env(safe-area-inset-top, 0px)",
        }}
      >
        <nav
          className={`site-nav flex items-center justify-between px-4 sm:px-6 ${
            scrolled
              ? "h-14 max-w-[1200px] rounded-2xl border border-zinc-200/80 bg-white/85 backdrop-blur-xl dark:border-white/10 dark:bg-black/75"
              : "h-16 max-w-[1400px] border border-transparent bg-transparent sm:h-20"
          }`}
        >
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
            className="flex items-center gap-2.5 text-[var(--fg-hex)]"
          >
            <BrandMark />
            <span className="font-display text-[24px] leading-none tracking-tight">
              Spend It Right
            </span>
          </button>

          <div className="hidden items-center gap-8 text-[13px] text-[var(--muted-hex)] md:flex">
            <button
              type="button"
              onClick={() => scrollToSection("how-it-works")}
              className="nav-hover-link transition hover:text-[var(--fg-hex)]"
            >
              How it works
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("backtest-proof")}
              className="nav-hover-link transition hover:text-[var(--fg-hex)]"
            >
              Backtest
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("inspect-output")}
              className="nav-hover-link transition hover:text-[var(--fg-hex)]"
            >
              Inspect Output
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-zinc-200 bg-[var(--surface)] text-[var(--muted-hex)] transition hover:text-[var(--fg-hex)] md:h-9 md:w-9 dark:border-white/10"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => onNavigate("/app")}
              className="hidden h-9 items-center gap-1.5 rounded-full bg-[var(--fg-hex)] px-4 text-[13px] font-medium text-[var(--bg-hex)] transition hover:opacity-90 sm:inline-flex"
            >
              Open Planner
            </button>

            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-full border border-zinc-200 bg-[var(--surface)] text-[var(--fg-hex)] md:hidden dark:border-white/10"
            >
              <Menu className="h-4 w-4" />
            </button>
          </div>
        </nav>
      </header>

      {/* Mobile full-screen drawer */}
      {mobileOpen && (
        <div
          className="animate-fade-in fixed inset-0 z-50 flex h-dvh flex-col justify-between overflow-y-auto bg-[var(--bg-hex)] px-5 md:hidden dark:bg-[#050814]"
          style={{
            paddingTop: "max(1.25rem, env(safe-area-inset-top, 0px))",
            paddingBottom: "max(1.25rem, env(safe-area-inset-bottom, 0px))",
          }}
        >
          <div className="flex items-center justify-between">
            <span className="font-display text-[24px]">Spend It Right</span>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-zinc-200 dark:border-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="my-8 flex flex-col gap-5">
            {[
              { label: "How it works", action: () => scrollToSection("how-it-works") },
              { label: "Backtest", action: () => scrollToSection("backtest-proof") },
              { label: "Inspect Output", action: () => scrollToSection("inspect-output") },
              { label: "Creators", action: () => { setMobileOpen(false); onNavigate("/creators"); } },
            ].map((item, idx) => (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                className="animate-char-in text-left font-display text-[38px] leading-tight sm:text-[42px]"
                style={{ animationDelay: `${idx * 60}ms` }}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => { setMobileOpen(false); onNavigate("/app"); }}
            className="h-12 w-full shrink-0 rounded-full bg-[var(--fg-hex)] text-[14px] font-medium text-[var(--bg-hex)]"
          >
            Open Planner
          </button>
        </div>
      )}

      {/* 2. Hero */}
      <section className="noise-overlay relative z-10 overflow-x-clip border-b border-zinc-200 pt-24 pb-14 sm:pt-32 sm:pb-24 dark:border-white/10">
        <div className="relative z-10 mx-auto grid max-w-[1280px] grid-cols-1 items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:gap-12">
          <div className="min-w-0 lg:col-span-7">
            <h1 className="font-display text-[clamp(2.3rem,6vw,4.75rem)] leading-[1.05] tracking-tight text-[var(--fg-hex)]">
              Built to{" "}
              <span className="inline-block italic text-[var(--success)]">
                <span key={ROTATING_WORDS[wordIdx]} className="inline-flex">
                  {ROTATING_WORDS[wordIdx].split("").map((ch, idx) => (
                    <span
                      key={idx}
                      className="animate-char-in"
                      style={{ animationDelay: `${idx * 28}ms` }}
                    >
                      {ch}
                    </span>
                  ))}
                </span>
              </span>
              <br />
              every creator rupee.
            </h1>

            <p className="mt-5 max-w-[540px] text-[15px] leading-relaxed text-[var(--muted-hex)] sm:mt-6 sm:text-[18px]">
              Turn a ₹10,00,000 brief into a verified, auditable YouTube creator plan backed by held-out testing.
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:mt-8 sm:flex-row sm:flex-wrap sm:items-center">
              <button
                type="button"
                onClick={() => onNavigate("/app")}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[var(--fg-hex)] px-6 text-[13px] font-medium text-[var(--bg-hex)] transition hover:opacity-90 sm:w-auto"
              >
                Open Planner
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/backtest")}
                className="inline-flex h-11 w-full items-center justify-center rounded-full border border-zinc-300 bg-transparent px-6 text-[13px] font-medium text-[var(--fg-hex)] transition hover:bg-zinc-100 sm:w-auto dark:border-white/15 dark:hover:bg-zinc-900"
              >
                View Backtest
              </button>
            </div>

            <p className="mt-7 text-[12px] text-[var(--muted-hex)] tabular-nums sm:mt-8">
              360 YouTube creators · 46,929 posts · 5 hard budget rules
            </p>
            {showWakeNote && !health && !backtest && (
              <p className="animate-fade-in mt-2.5 text-[11.5px] text-[var(--muted-hex)]">
                Waking up optimizer server — typically ready in ~30–60s on first load.
              </p>
            )}
          </div>

          <div className="relative mx-auto aspect-square w-full max-w-[260px] sm:max-w-[340px] lg:col-span-5 lg:max-w-none">
            <AsciiSphere className="opacity-95" />
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_58%,#FAFAFA_98%)] dark:bg-none" />
          </div>
        </div>
      </section>

      {/* 3. Dual-Row Marquee (Real Constraints & Properties) */}
      <section className="marquee-shell relative z-10 w-full overflow-x-clip border-b border-zinc-200 py-5 dark:border-white/10">
        <div className="marquee-track marquee flex items-center gap-3 pr-3">
          {[...MARQUEE_ROW_1, ...MARQUEE_ROW_1].map((label, idx) => (
            <span
              key={`r1-${idx}`}
              aria-hidden={idx >= MARQUEE_ROW_1.length}
              className="whitespace-nowrap rounded-full border border-zinc-200 bg-[var(--surface)] px-4 py-1.5 text-[12px] font-medium text-[var(--muted-hex)] tabular-nums dark:border-white/10"
            >
              {label}
            </span>
          ))}
        </div>
        <div className="marquee-track marquee-reverse mt-3 flex items-center gap-3 pr-3">
          {[...MARQUEE_ROW_2, ...MARQUEE_ROW_2].map((label, idx) => (
            <span
              key={`r2-${idx}`}
              aria-hidden={idx >= MARQUEE_ROW_2.length}
              className="whitespace-nowrap rounded-full border border-zinc-200 bg-[var(--surface)] px-4 py-1.5 text-[12px] font-medium text-[var(--muted-hex)] tabular-nums dark:border-white/10"
            >
              {label}
            </span>
          ))}
        </div>
      </section>

      {/* 4. How It Works (4-Step Auto-Progressing Workflow) */}
      <section
        id="how-it-works"
        className="relative z-10 border-b border-zinc-200 py-20 sm:py-24 dark:border-white/10"
      >
        <div className="mx-auto max-w-[1280px] px-6">
          <div data-reveal className="max-w-xl">
            <h2 className="font-display text-[40px] leading-[1.08] tracking-tight sm:text-[52px]">
              Four deterministic checks before a rupee is allocated.
            </h2>
          </div>

          <div className="mt-12 grid items-start gap-10 lg:grid-cols-12">
            <div data-reveal className="space-y-2 lg:col-span-5">
              {WORKFLOW_STEPS.map((step, idx) => {
                const active = activeStep === idx;
                return (
                  <button
                    key={step.num}
                    type="button"
                    onClick={() => setActiveStep(idx)}
                    className={`how-step relative w-full rounded-lg border px-5 py-4 text-left transition ${
                      active
                        ? "border-zinc-300 bg-[var(--surface)] opacity-100 dark:border-white/15"
                        : "border-transparent bg-transparent opacity-55 hover:opacity-85"
                    }`}
                  >
                    <div className="flex items-baseline gap-3">
                      <span className="font-code text-[11px] text-[var(--muted-hex)] tabular-nums">
                        {step.num}
                      </span>
                      <span className="text-[15px] font-semibold tracking-tight text-[var(--fg-hex)]">
                        {step.title}
                      </span>
                    </div>
                    <p className="mt-1.5 pl-7 text-[13px] leading-relaxed text-[var(--muted-hex)]">
                      {step.desc}
                    </p>
                    {active && (
                      <div className="mt-3 ml-7 h-[2px] overflow-hidden rounded-full bg-zinc-200 dark:bg-gray-800/85">
                        <div
                          key={`prog-${activeStep}`}
                          className="progress-bar h-full w-full bg-[var(--fg-hex)]"
                        />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            <div data-reveal className="min-w-0 max-w-full lg:col-span-7">
              <CodePreview
                code={stepCode}
                animKey={`step-${activeStep}-${Boolean(sunscreenPlan)}`}
                label={`${WORKFLOW_STEPS[activeStep].num}_${WORKFLOW_STEPS[activeStep].title
                  .toLowerCase()
                  .replace(/[^a-z]+/g, "_")}.json`}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 5. Held-Out Proof & Metrics */}
      <section
        id="backtest-proof"
        className="relative z-10 border-b border-zinc-200 py-20 sm:py-24 dark:border-white/10"
      >
        <div className="mx-auto max-w-[1280px] px-6">
          <div data-reveal className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-[40px] leading-[1.08] tracking-tight sm:text-[52px]">
                Tested on unseen uploads.
              </h2>
              <p className="mt-2 text-[14px] text-[var(--muted-hex)]">
                Strict temporal split: trained before 25 Sep 2026, evaluated on posts published afterward.
              </p>
            </div>
            {istTime && (
              <div className="text-[12px] text-[var(--muted-hex)] tabular-nums">
                {istTime}
              </div>
            )}
          </div>

          {/* 4 Animated Counters */}
          <div
            data-reveal
            className="mt-10 grid grid-cols-2 divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200 bg-[var(--surface)] lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-white/10 dark:border-white/10"
          >
            <AnimatedStat label="YouTube Creators" value={creatorsCount} />
            <AnimatedStat label="Posts Analyzed" value={postsCount} />
            <AnimatedStat label="Held-Out Test Posts" value={testPostsCount} />
            <AnimatedStat label="Hard Budget Rules" value={5} />
          </div>

          {/* 3 Cycling Brief Highlight Rows */}
          <div
            data-reveal
            onMouseEnter={() => setLocPaused(true)}
            onMouseLeave={() => setLocPaused(false)}
            className="mt-6 overflow-hidden rounded-xl border border-zinc-200 bg-[var(--surface)] dark:border-white/10"
          >
            {briefIds.map((bid, idx) => {
              const comp = backtest?.brief_comparisons?.[bid];
              const ev = comp?.ai_optimizer?.eval;
              const liftViews = comp?.lifts?.views_vs_top_followed_pct;
              const active = activeLocIdx === idx;
              return (
                <div
                  key={bid}
                  className={`loc-row flex flex-col gap-2 border-b border-zinc-200 px-4 py-4 last:border-b-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4 sm:px-6 dark:border-white/10 ${
                    active ? "bg-zinc-100/75 opacity-100 dark:bg-white/[0.06]" : "opacity-75"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="font-code text-[11px] text-[var(--muted-hex)] tabular-nums">
                      0{idx + 1}
                    </span>
                    <span className="text-[14px] font-semibold text-[var(--fg-hex)]">
                      {briefShortLabel(bid)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pl-7 text-[12.5px] tabular-nums sm:gap-6 sm:pl-0 sm:text-[13px]">
                    <div>
                      <span className="text-[var(--muted-hex)]">Median views </span>
                      <span className="font-semibold text-[var(--fg-hex)]">
                        {ev ? formatCompact(ev.raw_achieved_median_views) : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--muted-hex)]">vs. Top-Followed </span>
                      <span className="font-semibold text-[var(--success)]">
                        {liftViews !== undefined ? formatSignedPct(liftViews) : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--muted-hex)]">Coverage </span>
                      <span className="font-medium text-[var(--fg-hex)]">
                        {ev?.coverage_views_creators ?? "—"}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div
            data-reveal
            className="mt-5 flex flex-wrap items-center justify-between gap-3 text-[13px]"
          >
            <p className="text-[var(--muted-hex)] tabular-nums">
              {eraOverall
                ? `Interval coverage (80% target): ${formatPct(eraOverall.raw_picp_pct, 1)} raw → ${formatPct(eraOverall.conformal_picp_pct, 1)} conformalized.`
                : "Connecting to backend for live calibration metrics…"}
            </p>
            <button
              type="button"
              onClick={() => onNavigate("/backtest")}
              className="inline-flex items-center gap-1.5 font-medium text-[var(--fg-hex)] underline-offset-4 hover:underline"
            >
              Explore full backtest &amp; caveats
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* 6. Inspect Output (Tabbed JSON Viewer) */}
      <section
        id="inspect-output"
        className="relative z-10 border-b border-zinc-200 py-20 sm:py-24 dark:border-white/10"
      >
        <div className="mx-auto max-w-[1280px] px-6">
          <div data-reveal className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-[40px] leading-[1.08] tracking-tight sm:text-[52px]">
                Every decision stays inspectable.
              </h2>
              <p className="mt-2 text-[14px] text-[var(--muted-hex)]">
                Exact JSON payloads served by the FastAPI backend—no invented estimates or hidden heuristics.
              </p>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-zinc-300 bg-[var(--surface)] px-4 text-[12px] font-medium text-[var(--fg-hex)] transition hover:bg-zinc-100 dark:border-white/15 dark:hover:bg-gray-700"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy JSON
                </>
              )}
            </button>
          </div>

          <div
            data-reveal
            className="mt-8 flex items-center gap-6 overflow-x-auto whitespace-nowrap border-b border-zinc-200 dark:border-white/10"
            role="tablist"
          >
            {INSPECT_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={inspectTab === t.id}
                onClick={() => setInspectTab(t.id)}
                className={`dev-tab shrink-0 pb-3 text-[13px] font-medium transition ${
                  inspectTab === t.id
                    ? "text-[var(--fg-hex)]"
                    : "text-[var(--muted-hex)] hover:text-[var(--fg-hex)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div data-reveal className="mt-5 min-w-0 max-w-full">
            <CodePreview
              code={inspectCode}
              animKey={`inspect-${inspectTab}-${Boolean(sunscreenPlan)}-${Boolean(backtest)}`}
              label={
                inspectTab === "plan"
                  ? "sample_plan_sunscreen.json"
                  : inspectTab === "conflicts"
                  ? "conflicts_resolved.json"
                  : "backtest_results.json"
              }
            />
          </div>
        </div>
      </section>

      {/* 7. CTA Spotlight Box */}
      <section className="relative z-10 py-20 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-6">
          <div
            id="cta-box"
            ref={ctaBoxRef}
            onMouseMove={handleCtaMove}
            onMouseLeave={handleCtaLeave}
            data-reveal
            className="grid items-center gap-8 rounded-2xl border border-zinc-200 bg-[var(--surface)] p-6 sm:p-10 lg:grid-cols-12 lg:p-14 dark:border-white/10"
          >
            <div className="relative z-10 min-w-0 lg:col-span-7">
              <h2 className="font-display text-[clamp(2.25rem,5vw,3.75rem)] leading-[1.05] tracking-tight">
                Ready to test a ₹10L brief?
              </h2>
              <p className="mt-4 max-w-md text-[15px] leading-relaxed text-[var(--muted-hex)]">
                Pin or exclude creators, inspect risk checks, export CSV, and approve the final schedule in seconds.
              </p>
              <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <button
                  type="button"
                  onClick={() => onNavigate("/app")}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[var(--fg-hex)] px-6 text-[13px] font-medium text-[var(--bg-hex)] transition hover:opacity-90 sm:w-auto"
                >
                  Open Planner
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate("/creators")}
                  className="inline-flex h-11 w-full items-center justify-center rounded-full border border-zinc-300 px-6 text-[13px] font-medium text-[var(--fg-hex)] transition hover:bg-zinc-100 sm:w-auto dark:border-white/15 dark:hover:bg-zinc-900"
                >
                  Browse 360 Creators
                </button>
              </div>
            </div>

            <div className="relative z-10 hidden h-[260px] lg:col-span-5 lg:block">
              <AsciiTetrahedron />
            </div>
          </div>
        </div>
      </section>

      {/* ASCII Footer */}
      <footer className="relative z-10 overflow-hidden border-t border-zinc-200 dark:border-white/10">
        <div className="absolute inset-0 opacity-90">
          <AsciiWave />
        </div>
        <div className="relative z-10 mx-auto flex max-w-[1280px] flex-col items-start justify-between gap-6 px-4 py-10 text-[12px] sm:flex-row sm:flex-wrap sm:items-center sm:px-6 sm:py-12">
          <div>
            <div className="flex items-center gap-2 text-[var(--fg-hex)]">
              <BrandMark />
              <span className="font-display text-[22px] leading-none">Spend It Right</span>
            </div>
            <p className="mt-2 max-w-md text-[var(--muted-hex)]">
              Held-out evaluation: Sep 25, 2026 onward · Aug 2026 YouTube view-count shift documented in Backtest.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 font-medium text-[var(--muted-hex)]">
            <button
              type="button"
              onClick={() => onNavigate("/app")}
              className="transition hover:text-[var(--fg-hex)]"
            >
              Budget Plan
            </button>
            <button
              type="button"
              onClick={() => onNavigate("/backtest")}
              className="transition hover:text-[var(--fg-hex)]"
            >
              Backtest
            </button>
            <button
              type="button"
              onClick={() => onNavigate("/creators")}
              className="transition hover:text-[var(--fg-hex)]"
            >
              Creators
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
