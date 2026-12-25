import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  briefShortLabel,
  formatCompact,
  formatINR,
  formatInt,
  formatPct,
  formatSignedPct,
  parseCreatorLabelWithId,
  youtubeChannelUrl,
} from "../utils/formatters";

const METRIC_MODES = [
  { id: "views", label: "Views" },
  { id: "engagement", label: "Engagement" },
  { id: "views_per_1k", label: "Views / ₹1K" },
  { id: "eng_per_1k", label: "Eng. / ₹1K" },
];

function pctLift(opt, base) {
  const o = Number(opt);
  const b = Number(base);
  if (!Number.isFinite(o) || !Number.isFinite(b) || b <= 0) return null;
  return ((o - b) / b) * 100;
}

function formatDateShort(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function CustomTooltip({ active, payload, label, isDark }) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div
      className={`rounded-md border px-3 py-2 text-[12px] shadow-sm ${
        isDark
          ? "border-zinc-700 bg-zinc-900 text-zinc-100"
          : "border-zinc-200 bg-white text-zinc-900"
      }`}
    >
      <div className="mb-1.5 font-medium">{label}</div>
      <div className="space-y-1">
        {payload.map((entry) => (
          <div key={entry.dataKey} className="flex items-center justify-between gap-5 tabular-nums">
            <span
              className={`flex items-center gap-1.5 text-[11px] ${
                isDark ? "text-zinc-400" : "text-zinc-600"
              }`}
            >
              <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: entry.color }} />
              {entry.name}
            </span>
            <span className="font-sans text-[11px] font-medium tabular-nums">{formatInt(entry.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

let hasAnimatedBacktestChart = false;

export default function ProofAndBacktest({ backtest, isDark = false }) {
  const [mode, setMode] = useState("views");
  const [liftBasis, setLiftBasis] = useState("raw"); // raw | covered
  const [expandedBrief, setExpandedBrief] = useState(null);
  const [barAnimDuration] = useState(() => (hasAnimatedBacktestChart ? 0 : 400));

  useEffect(() => {
    hasAnimatedBacktestChart = true;
  }, []);

  const gridStroke = isDark ? "rgba(255,255,255,0.10)" : "#E4E4E7";
  const axisColor = isDark ? "#D1D5DB" : "#52525B";
  const tealBar = isDark ? "#14B8A6" : "#0F766E";
  const midGrayBar = isDark ? "#64748B" : "#A1A1AA";
  const darkGrayBar = isDark ? "#CBD5E1" : "#27272A";
  const cursorFill = isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(244, 244, 245, 0.85)";

  const chartData = useMemo(() => {
    if (!backtest?.brief_comparisons) return [];
    const fieldMap = {
      views: "raw_achieved_median_views",
      engagement: "raw_achieved_median_engagement",
      views_per_1k:
        liftBasis === "covered" ? "median_views_per_1k_inr_covered" : "median_views_per_1k_inr_all_spend",
      eng_per_1k:
        liftBasis === "covered" ? "median_eng_per_1k_inr_covered" : "median_eng_per_1k_inr_all_spend",
    };
    const field = fieldMap[mode];
    return Object.entries(backtest.brief_comparisons).map(([bid, b]) => ({
      brief: briefShortLabel(bid),
      optimized: Number(b.ai_optimizer?.eval?.[field] || 0),
      topFollowed: Number(b.top_followed_baseline?.eval?.[field] || 0),
      simpleMedian: Number(b.simple_median_baseline?.eval?.[field] || 0),
    }));
  }, [backtest, mode, liftBasis]);

  if (!backtest) {
    return (
      <div className="rounded-lg border border-zinc-200 bg-white px-6 py-10 text-center text-[12px] text-zinc-500 dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm dark:text-gray-400">
        Loading backtest data…
      </div>
    );
  }

  const im = backtest.intel_metrics || {};
  const split = im.split || {};
  const era = im.views_with_era_flag || {};
  const noEra = im.views_no_era_flag_ablation || {};
  const eng = im.engagement_shift_invariant || {};
  const comparisons = backtest.brief_comparisons || {};

  const metricRows = [
    { label: "Overall (with Aug 2026 flag)", m: era.overall },
    { label: "Shorts (with flag)", m: era.shorts },
    { label: "Long-form (with flag)", m: era.long_form },
    { label: "Overall (no era flag)", m: noEra.overall },
    { label: "Shorts (no era flag)", m: noEra.shorts },
    { label: "Long-form (no era flag)", m: noEra.long_form },
  ].filter((r) => r.m);

  const engRows = [
    { label: "Overall engagement (visible)", m: eng.overall },
    { label: "Shorts engagement", m: eng.by_format?.shorts },
    { label: "Long-form engagement", m: eng.by_format?.long_form },
  ].filter((r) => r.m);

  const coverageIssues = [];
  for (const [bid, b] of Object.entries(comparisons)) {
    for (const [skey, slabel] of [
      ["ai_optimizer", "Optimized Plan"],
      ["top_followed_baseline", "Top-Followed"],
      ["simple_median_baseline", "Simple Median"],
    ]) {
      const ev = b[skey]?.eval || {};
      if ((ev.missing_view_creators || []).length > 0 || (ev.missing_eng_creators || []).length > 0) {
        coverageIssues.push({
          brief: briefShortLabel(bid),
          strategy: slabel,
          viewsCov: ev.coverage_views_creators,
          engCov: ev.coverage_eng_creators,
          missingViews: ev.missing_view_creators || [],
          missingEng: ev.missing_eng_creators || [],
        });
      }
    }
  }

  // Derive Protein Snack trade-off dynamically from artifact if present.
  const proteinCmp = comparisons.protein_snack;
  let proteinTradeoffNote = null;
  if (proteinCmp) {
    const optList = proteinCmp.ai_optimizer?.eval?.per_creator || [];
    const medList = proteinCmp.simple_median_baseline?.eval?.per_creator || [];
    const medGh = medList.find((c) => c.channel_title === "Gharkonnaa");
    const optGh = optList.find((c) => c.channel_title === "Gharkonnaa");
    if (medGh && optGh && medGh.posts_allocated > optGh.posts_allocated) {
      const extraCost = medGh.total_cost_inr - optGh.total_cost_inr;
      proteinTradeoffNote = `On Protein Snack (${formatSignedPct(
        proteinCmp.lifts?.views_vs_simple_median_pct,
        2
      )} vs. Simple Median), the entire gap comes from the final ${formatINR(extraCost)}: Simple Median bought a second ${medGh.channel_title} post (${formatCompact(
        medGh.actual_median_views_per_post
      )} median views/post), whereas the Optimizer spread that ${formatINR(extraCost)} across smaller channels.`;
    }
  }

  return (
    <div className="space-y-6">
      {/* Main Benchmark Comparison */}
      <section className="min-w-0 rounded-lg border border-zinc-200 bg-white p-4 transition-colors duration-150 sm:p-6 dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-white">
              Held-Out Backtest
            </h2>
            <p className="mt-0.5 font-sans text-[12px] text-zinc-500 tabular-nums dark:text-gray-400">
              Forecast cutoff {formatDateShort(split.test_cutoff)} · {formatInt(split.test_posts)} held-out posts · ₹10,00,000 budget, identical rules.
            </p>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <div className="flex max-w-full overflow-x-auto rounded-md border border-zinc-200 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-black/60">
              {METRIC_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`shrink-0 rounded-[5px] px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition sm:py-1 ${
                    mode === m.id
                      ? "bg-white text-zinc-900 ring-1 ring-zinc-200 dark:bg-gray-800/85 dark:text-white dark:ring-white/15"
                      : "text-zinc-600 hover:text-zinc-900 dark:text-gray-400 dark:hover:text-white"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="h-[240px] w-full min-w-0 sm:h-[300px] lg:h-[340px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 4 }} barGap={6}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
              <XAxis
                dataKey="brief"
                tick={{ fontSize: 11, fill: axisColor }}
                axisLine={{ stroke: gridStroke }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => formatCompact(v)}
                tick={{ fontSize: 11, fill: axisColor }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                content={<CustomTooltip isDark={isDark} />}
                cursor={{ fill: cursorFill }}
                wrapperStyle={{ zIndex: 30, maxWidth: "calc(100vw - 2rem)" }}
              />
              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 10, color: axisColor }} iconType="square" />
              <Bar dataKey="optimized" name="Optimized Plan" fill={tealBar} radius={[3, 3, 0, 0]} maxBarSize={44} animationDuration={barAnimDuration} />
              <Bar dataKey="topFollowed" name="Top-Followed" fill={midGrayBar} radius={[3, 3, 0, 0]} maxBarSize={44} animationDuration={barAnimDuration} />
              <Bar dataKey="simpleMedian" name="Simple Median" fill={darkGrayBar} radius={[3, 3, 0, 0]} maxBarSize={44} animationDuration={barAnimDuration} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Comparison Table with Raw vs Coverage-Matched Toggle & Expandable Per-Creator Breakdown */}
        <div className="mt-6 border-t border-zinc-100 pt-4 dark:border-white/10">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-500 dark:text-gray-400">
              {liftBasis === "covered"
                ? "Coverage-matched excludes creators with zero uploads or hidden likes from the denominator."
                : "Raw lift compares total achieved outcome across the full ₹10L budget."}
            </span>
            <div className="inline-flex flex-wrap rounded-md border border-zinc-200 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-black/60">
              {[
                { id: "raw", label: "Raw Lift" },
                { id: "covered", label: "Coverage-Matched" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLiftBasis(opt.id)}
                  className={`min-h-9 rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition sm:min-h-0 sm:py-0.5 ${
                    liftBasis === opt.id
                      ? "bg-white text-zinc-900 ring-1 ring-zinc-200 dark:bg-gray-800/85 dark:text-white dark:ring-white/15"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-gray-400 dark:hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Mobile stacked brief comparison cards (< md) — zero horizontal scrolling */}
          <div className="divide-y divide-zinc-200 rounded-md border border-zinc-200 md:hidden dark:divide-white/10 dark:border-white/10">
            {Object.entries(comparisons).map(([bid, b]) => {
              const lf = b.lifts || {};
              const optEv = b.ai_optimizer?.eval || {};
              const topEv = b.top_followed_baseline?.eval || {};
              const medEv = b.simple_median_baseline?.eval || {};
              const vTop =
                liftBasis === "covered"
                  ? pctLift(optEv.median_views_per_1k_inr_covered, topEv.median_views_per_1k_inr_covered)
                  : lf.views_vs_top_followed_pct;
              const eTop =
                liftBasis === "covered"
                  ? pctLift(optEv.median_eng_per_1k_inr_covered, topEv.median_eng_per_1k_inr_covered)
                  : lf.eng_vs_top_followed_pct;
              const vMed =
                liftBasis === "covered"
                  ? pctLift(optEv.median_views_per_1k_inr_covered, medEv.median_views_per_1k_inr_covered)
                  : lf.views_vs_simple_median_pct;
              const eMed =
                liftBasis === "covered"
                  ? pctLift(optEv.median_eng_per_1k_inr_covered, medEv.median_eng_per_1k_inr_covered)
                  : lf.eng_vs_simple_median_pct;
              const tone = (v) =>
                v >= 0 ? "text-teal-700 font-semibold dark:text-teal-400" : "text-rose-700 font-semibold dark:text-rose-400";
              const isOpen = expandedBrief === bid;

              return (
                <div key={`m-${bid}`} className="p-3.5">
                  <button
                    type="button"
                    onClick={() => setExpandedBrief(isOpen ? null : bid)}
                    className="flex w-full items-center justify-between text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-zinc-900 dark:text-white">
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                      )}
                      {briefShortLabel(bid)}
                    </span>
                    <span className="font-sans text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
                      Active {optEv.coverage_views_creators} / {topEv.coverage_views_creators}
                    </span>
                  </button>

                  <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-md border border-zinc-100 bg-zinc-50/70 p-2.5 text-[11.5px] tabular-nums dark:border-white/10 dark:bg-white/[0.03]">
                    <div>
                      <div className="text-[9.5px] uppercase text-zinc-500">Views vs Top</div>
                      <div className={tone(vTop)}>{formatSignedPct(vTop)}</div>
                    </div>
                    <div>
                      <div className="text-[9.5px] uppercase text-zinc-500">Eng. vs Top</div>
                      <div className={tone(eTop)}>{formatSignedPct(eTop)}</div>
                    </div>
                    <div>
                      <div className="text-[9.5px] uppercase text-zinc-500">Views vs Median</div>
                      <div className={tone(vMed)}>{formatSignedPct(vMed)}</div>
                    </div>
                    <div>
                      <div className="text-[9.5px] uppercase text-zinc-500">Eng. vs Median</div>
                      <div className={tone(eMed)}>{formatSignedPct(eMed)}</div>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="mt-3 space-y-2.5">
                      {[
                        { label: "Optimized Plan", ev: optEv },
                        { label: "Top-Followed Baseline", ev: topEv },
                        { label: "Simple Median Baseline", ev: medEv },
                      ].map((group) => (
                        <div
                          key={group.label}
                          className="overflow-hidden rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm"
                        >
                          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[11px] font-medium text-zinc-700 dark:border-white/10 dark:bg-[#060913] dark:text-gray-300">
                            <span>{group.label}</span>
                            <span className="font-sans text-zinc-500 tabular-nums dark:text-gray-400">
                              {formatCompact(group.ev.raw_achieved_median_views)}
                            </span>
                          </div>
                          <div className="divide-y divide-zinc-100 text-[11px] tabular-nums dark:divide-white/10">
                            {(group.ev.per_creator || []).map((pc) => {
                              const url = youtubeChannelUrl(pc.channel_id);
                              return (
                                <div key={pc.channel_id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                                  <div className="min-w-0">
                                    <div className="truncate font-medium text-zinc-800 dark:text-gray-200">
                                      {url ? (
                                        <a href={url} target="_blank" rel="noreferrer" className="hover:underline">
                                          {pc.channel_title}
                                        </a>
                                      ) : (
                                        pc.channel_title
                                      )}
                                    </div>
                                    <div className="text-[10px] text-zinc-500">
                                      {pc.posts_allocated}p · {formatCompact(pc.total_cost_inr)} · {pc.test_uploads} uploads
                                    </div>
                                  </div>
                                  <span className="shrink-0 font-semibold text-zinc-900 dark:text-white">
                                    {pc.actual_median_views_per_post !== null &&
                                    pc.actual_median_views_per_post !== undefined
                                      ? formatCompact(pc.actual_median_views_per_post)
                                      : "0 uploads"}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Tablet / Desktop table (md:+) */}
          <div className="hidden w-full overflow-x-auto overscroll-x-contain md:block">
            <table className="w-full min-w-[660px] text-left text-[12px]">
              <thead>
                <tr className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-gray-400">
                  <th className="py-1.5 pr-3">Brief</th>
                  <th className="px-3 py-1.5 text-right">Active (Opt / Top)</th>
                  <th className="px-3 py-1.5 text-right">Views vs. Top-Followed</th>
                  <th className="px-3 py-1.5 text-right">Eng. vs. Top-Followed</th>
                  <th className="px-3 py-1.5 text-right">Views vs. Median</th>
                  <th className="pl-3 py-1.5 text-right">Eng. vs. Median</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 tabular-nums dark:divide-white/10">
                {Object.entries(comparisons).map(([bid, b]) => {
                  const lf = b.lifts || {};
                  const optEv = b.ai_optimizer?.eval || {};
                  const topEv = b.top_followed_baseline?.eval || {};
                  const medEv = b.simple_median_baseline?.eval || {};

                  const vTop =
                    liftBasis === "covered"
                      ? pctLift(optEv.median_views_per_1k_inr_covered, topEv.median_views_per_1k_inr_covered)
                      : lf.views_vs_top_followed_pct;
                  const eTop =
                    liftBasis === "covered"
                      ? pctLift(optEv.median_eng_per_1k_inr_covered, topEv.median_eng_per_1k_inr_covered)
                      : lf.eng_vs_top_followed_pct;
                  const vMed =
                    liftBasis === "covered"
                      ? pctLift(optEv.median_views_per_1k_inr_covered, medEv.median_views_per_1k_inr_covered)
                      : lf.views_vs_simple_median_pct;
                  const eMed =
                    liftBasis === "covered"
                      ? pctLift(optEv.median_eng_per_1k_inr_covered, medEv.median_eng_per_1k_inr_covered)
                      : lf.eng_vs_simple_median_pct;

                  const tone = (v) =>
                    v >= 0
                      ? "text-teal-700 font-medium dark:text-teal-400"
                      : "text-rose-700 font-medium dark:text-rose-400";
                  const isOpen = expandedBrief === bid;

                  return (
                    <Fragment key={bid}>
                      <tr
                        onClick={() => setExpandedBrief(isOpen ? null : bid)}
                        className="cursor-pointer transition-colors hover:bg-zinc-50 dark:hover:bg-white/[0.04]"
                      >
                        <td className="py-2.5 pr-3 font-medium text-zinc-900 dark:text-white">
                          <span className="inline-flex items-center gap-1.5">
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                            )}
                            {briefShortLabel(bid)}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-sans text-zinc-600 tabular-nums dark:text-gray-400">
                          {optEv.coverage_views_creators} / {topEv.coverage_views_creators}
                        </td>
                        <td className={`px-3 py-2.5 text-right font-sans tabular-nums ${tone(vTop)}`}>
                          {formatSignedPct(vTop)}
                        </td>
                        <td className={`px-3 py-2.5 text-right font-sans tabular-nums ${tone(eTop)}`}>
                          {formatSignedPct(eTop)}
                        </td>
                        <td className={`px-3 py-2.5 text-right font-sans tabular-nums ${tone(vMed)}`}>
                          {formatSignedPct(vMed)}
                        </td>
                        <td className={`pl-3 py-2.5 text-right font-sans tabular-nums ${tone(eMed)}`}>
                          {formatSignedPct(eMed)}
                        </td>
                      </tr>

                      {isOpen && (
                        <tr>
                          <td colSpan={6} className="bg-zinc-50/70 px-4 py-3 dark:bg-white/[0.03]">
                            <div className="grid gap-4 lg:grid-cols-3">
                              {[
                                { label: "Optimized Plan", ev: optEv },
                                { label: "Top-Followed Baseline", ev: topEv },
                                { label: "Simple Median Baseline", ev: medEv },
                              ].map((group) => (
                                <div
                                  key={group.label}
                                  className="overflow-hidden rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm"
                                >
                                  <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[11px] font-medium text-zinc-700 dark:border-white/10 dark:bg-[#060913] dark:text-gray-300">
                                    <span>{group.label}</span>
                                    <span className="font-sans text-zinc-500 tabular-nums dark:text-gray-400">
                                      {formatCompact(group.ev.raw_achieved_median_views)} views
                                    </span>
                                  </div>
                                  <table className="w-full text-[11px] tabular-nums">
                                    <thead>
                                      <tr className="border-b border-zinc-100 text-[10px] uppercase text-zinc-400 dark:border-white/10">
                                        <th className="px-2.5 py-1 text-left">Creator</th>
                                        <th className="px-1.5 py-1 text-right">Posts</th>
                                        <th className="px-1.5 py-1 text-right">Cost</th>
                                        <th className="px-1.5 py-1 text-right">Uploads</th>
                                        <th className="px-2.5 py-1 text-right">Med/Post</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-zinc-100 dark:divide-white/10">
                                      {(group.ev.per_creator || []).map((pc) => {
                                        const url = youtubeChannelUrl(pc.channel_id);
                                        return (
                                          <tr key={pc.channel_id}>
                                            <td className="max-w-[130px] truncate px-2.5 py-1.5 text-zinc-800 dark:text-gray-200">
                                              {url ? (
                                                <a
                                                  href={url}
                                                  target="_blank"
                                                  rel="noreferrer"
                                                  className="decoration-zinc-400 underline-offset-2 hover:underline"
                                                >
                                                  {pc.channel_title}
                                                </a>
                                              ) : (
                                                pc.channel_title
                                              )}
                                            </td>
                                            <td className="px-1.5 py-1.5 text-right text-zinc-600 dark:text-gray-400">
                                              {pc.posts_allocated}
                                            </td>
                                            <td className="px-1.5 py-1.5 text-right text-zinc-600 dark:text-gray-400">
                                              {formatCompact(pc.total_cost_inr)}
                                            </td>
                                            <td className="px-1.5 py-1.5 text-right text-zinc-500 dark:text-gray-400">
                                              {pc.test_uploads}
                                            </td>
                                            <td className="px-2.5 py-1.5 text-right font-medium text-zinc-900 dark:text-white">
                                              {pc.actual_median_views_per_post !== null &&
                                              pc.actual_median_views_per_post !== undefined
                                                ? formatCompact(pc.actual_median_views_per_post)
                                                : "0 uploads"}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Temporal Split & Forecast Accuracy / Era-Flag Ablation Table */}
      <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm">
        <div className="border-b border-zinc-200 px-4 py-3.5 sm:px-5 dark:border-white/10">
          <div>
            <h3 className="text-[14px] font-semibold text-zinc-900 dark:text-white">
              Forecast Accuracy &amp; Era-Flag Ablation
            </h3>
            <p className="mt-0.5 font-sans text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
              Comparing models with vs. without the Aug 2026 view-count era indicator · Train {formatInt(split.train_posts)} ({formatInt(split.subtrain_posts)} sub-train + {formatInt(split.calibration_posts)} calibration) · Test {formatInt(split.test_posts)} · q̂ = {Number(im.conformal_q_hat_log || 0).toFixed(4)}
            </p>
          </div>
        </div>

        {/* Mobile stacked metric cards (< md) — zero horizontal scrolling */}
        <div className="divide-y divide-zinc-200 md:hidden dark:divide-white/10">
          {metricRows.map((row) => (
            <div key={`m-${row.label}`} className="space-y-2 p-4 text-[11.5px] tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-zinc-900 dark:text-white">{row.label}</span>
                <span className="text-[10.5px] text-zinc-500">{formatInt(row.m.n_posts)} posts</span>
              </div>
              <div className="grid grid-cols-3 gap-2 rounded-md border border-zinc-100 bg-zinc-50/70 p-2 text-center dark:border-white/10 dark:bg-white/[0.03]">
                <div>
                  <div className="text-[9.5px] uppercase text-zinc-500">MAE</div>
                  <div className="font-medium text-zinc-900 dark:text-white">{formatCompact(row.m.mae)}</div>
                </div>
                <div>
                  <div className="text-[9.5px] uppercase text-zinc-500">MdAPE</div>
                  <div className="font-medium text-zinc-900 dark:text-white">{formatPct(row.m.mdape_pct, 1)}</div>
                </div>
                <div>
                  <div className="text-[9.5px] uppercase text-zinc-500">WAPE</div>
                  <div className="font-medium text-zinc-900 dark:text-white">{formatPct(row.m.wape_pct, 1)}</div>
                </div>
                <div>
                  <div className="text-[9.5px] uppercase text-zinc-500">Bias</div>
                  <div className="font-medium text-zinc-800 dark:text-gray-200">{formatSignedPct(row.m.signed_median_bias_pct, 1)}</div>
                </div>
                <div>
                  <div className="text-[9.5px] uppercase text-zinc-500">Pinball</div>
                  <div className="font-medium text-zinc-800 dark:text-gray-200">{Number(row.m.pinball_log_avg || 0).toFixed(3)}</div>
                </div>
                <div>
                  <div className="text-[9.5px] uppercase text-zinc-500">PICP</div>
                  <div className="font-medium text-teal-700 dark:text-teal-400">
                    {formatPct(row.m.raw_picp_pct, 0)}→{formatPct(row.m.conformal_picp_pct, 0)}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Tablet / Desktop table (md:+) */}
        <div className="hidden w-full overflow-x-auto overscroll-x-contain md:block">
          <table className="w-full min-w-[700px] border-collapse text-left text-[12px] tabular-nums">
            <thead className="bg-zinc-50 text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:bg-[#060913] dark:text-gray-400">
              <tr className="border-b border-zinc-200 dark:border-white/10">
                <th className="px-5 py-2.5">Views Slice</th>
                <th className="px-3 py-2.5 text-right">Posts</th>
                <th className="px-3 py-2.5 text-right">MAE</th>
                <th className="px-3 py-2.5 text-right">MdAPE</th>
                <th className="px-3 py-2.5 text-right">WAPE</th>
                <th className="px-3 py-2.5 text-right">Bias</th>
                <th className="px-3 py-2.5 text-right">Pinball</th>
                <th className="px-5 py-2.5 text-right">PICP (Raw → Conformal)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200/80 dark:divide-white/10">
              {metricRows.map((row) => (
                <tr key={row.label} className="hover:bg-zinc-50 dark:hover:bg-white/[0.04]">
                  <td className="px-5 py-2.5 font-medium text-zinc-900 dark:text-white">
                    {row.label}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-zinc-600 tabular-nums dark:text-gray-400">
                    {formatInt(row.m.n_posts)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-zinc-800 tabular-nums dark:text-gray-200">
                    {formatInt(row.m.mae)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-zinc-800 tabular-nums dark:text-gray-200">
                    {formatPct(row.m.mdape_pct, 1)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-zinc-800 tabular-nums dark:text-gray-200">
                    {formatPct(row.m.wape_pct, 1)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-zinc-700 tabular-nums dark:text-gray-300">
                    {formatSignedPct(row.m.signed_median_bias_pct, 1)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-zinc-700 tabular-nums dark:text-gray-300">
                    {Number(row.m.pinball_log_avg || 0).toFixed(4)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-sans text-zinc-900 tabular-nums dark:text-white">
                    {formatPct(row.m.raw_picp_pct, 1)} → {formatPct(row.m.conformal_picp_pct, 1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {engRows.length > 0 && (
          <>
            {/* Mobile engagement cards (< md) */}
            <div className="divide-y divide-zinc-200 border-t border-zinc-200 md:hidden dark:divide-white/10 dark:border-white/10">
              {engRows.map((row) => (
                <div key={`me-${row.label}`} className="space-y-2 p-4 text-[11.5px] tabular-nums">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-900 dark:text-white">{row.label}</span>
                    <span className="text-[10.5px] text-zinc-500">{formatInt(row.m.n_visible_posts)} visible</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 rounded-md border border-zinc-100 bg-zinc-50/70 p-2 text-center dark:border-white/10 dark:bg-white/[0.03]">
                    <div>
                      <div className="text-[9.5px] uppercase text-zinc-500">MAE</div>
                      <div className="font-medium text-zinc-900 dark:text-white">{formatCompact(row.m.mae)}</div>
                    </div>
                    <div>
                      <div className="text-[9.5px] uppercase text-zinc-500">MdAPE</div>
                      <div className="font-medium text-zinc-900 dark:text-white">{formatPct(row.m.mdape_pct, 1)}</div>
                    </div>
                    <div>
                      <div className="text-[9.5px] uppercase text-zinc-500">WAPE</div>
                      <div className="font-medium text-zinc-900 dark:text-white">{formatPct(row.m.wape_pct, 1)}</div>
                    </div>
                    <div>
                      <div className="text-[9.5px] uppercase text-zinc-500">Pinball</div>
                      <div className="font-medium text-zinc-800 dark:text-gray-200">{Number(row.m.pinball_log_q50 || 0).toFixed(3)}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Tablet / Desktop engagement table (md:+) */}
            <div className="hidden w-full overflow-x-auto overscroll-x-contain border-t border-zinc-200 md:block dark:border-white/10">
              <table className="w-full min-w-[640px] border-collapse text-left text-[12px] tabular-nums">
                <thead className="bg-zinc-50 text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:bg-[#060913] dark:text-gray-400">
                  <tr className="border-b border-zinc-200 dark:border-white/10">
                    <th className="px-5 py-2">Shift-Invariant Engagement (Likes + Comments)</th>
                    <th className="px-3 py-2 text-right">Visible Posts</th>
                    <th className="px-3 py-2 text-right">MAE</th>
                    <th className="px-3 py-2 text-right">MdAPE</th>
                    <th className="px-3 py-2 text-right">WAPE</th>
                    <th className="px-5 py-2 text-right">Pinball (q50)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/80 dark:divide-white/10">
                  {engRows.map((row) => (
                    <tr key={row.label} className="hover:bg-zinc-50 dark:hover:bg-white/[0.04]">
                      <td className="px-5 py-2 font-medium text-zinc-900 dark:text-white">
                        {row.label}
                      </td>
                      <td className="px-3 py-2 text-right font-sans text-zinc-600 tabular-nums dark:text-gray-400">
                        {formatInt(row.m.n_visible_posts)}
                      </td>
                      <td className="px-3 py-2 text-right font-sans text-zinc-800 tabular-nums dark:text-gray-200">
                        {formatInt(row.m.mae)}
                      </td>
                      <td className="px-3 py-2 text-right font-sans text-zinc-800 tabular-nums dark:text-gray-200">
                        {formatPct(row.m.mdape_pct, 1)}
                      </td>
                      <td className="px-3 py-2 text-right font-sans text-zinc-800 tabular-nums dark:text-gray-200">
                        {formatPct(row.m.wape_pct, 1)}
                      </td>
                      <td className="px-5 py-2 text-right font-sans text-zinc-700 tabular-nums dark:text-gray-300">
                        {Number(row.m.pinball_log_q50 || 0).toFixed(4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Honest Limitations & Coverage Notes */}
      <section className="rounded-lg border border-zinc-200 bg-white px-5 py-4 text-[12px] leading-relaxed text-zinc-600 dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm dark:text-gray-400">
        <h3 className="text-[13px] font-semibold text-zinc-900 dark:text-white">
          Honest Limitations &amp; Coverage Notes
        </h3>
        <ul className="mt-2 space-y-1.5">
          <li>
            <strong className="font-medium text-zinc-800 dark:text-gray-200">Snapshot cutoff:</strong> Preset plans and backtest forecasts use strictly pre-{formatDateShort(split.test_cutoff)} history so held-out test posts never leak into training or selection.
          </li>
          <li>
            <strong className="font-medium text-zinc-800 dark:text-gray-200">Aug 24–27, 2026 view-count shift:</strong> Because only ~4 weeks of post-change uploads fell inside the training window, adding the era flag slightly increased long-form median bias ({formatSignedPct(era.long_form?.signed_median_bias_pct, 1)} vs. {formatSignedPct(noEra.long_form?.signed_median_bias_pct, 1)} without it). Shift-invariant engagement excludes {formatInt(eng.overall?.n_excluded_hidden_or_disabled)} hidden-like/disabled-comment test posts rather than imputing them as zero.
          </li>
          {proteinTradeoffNote && (
            <li>
              <strong className="font-medium text-zinc-800 dark:text-gray-200">Baseline trade-off:</strong> {proteinTradeoffNote}
            </li>
          )}
          <li>
            <strong className="font-medium text-zinc-800 dark:text-gray-200">Sparse uploads &amp; discovery noise:</strong> Automated YouTube search discovery pulled a small number of cross-category creators (e.g., Gohar Khan, NOT YOUR TYPE), and channels like NOT YOUR TYPE had only 2 uploads in the held-out window—making median-per-post figures noisier.
          </li>
          {coverageIssues.map((item, idx) => {
            const missingList =
              item.missingViews.length > 0 ? item.missingViews : item.missingEng;
            const reasonLabel =
              item.missingViews.length > 0 ? "zero uploads" : "hidden engagement";
            return (
              <li key={idx}>
                <strong className="font-medium text-zinc-800 dark:text-gray-200">
                  {item.brief} · {item.strategy}
                </strong>{" "}
                (<span className="font-sans text-[11px] tabular-nums">views {item.viewsCov}, eng. {item.engCov}</span>)
                {missingList.length > 0 && (
                  <>
                    {" "}
                    — {reasonLabel}:{" "}
                    {missingList.map((raw, i) => {
                      const { name, channelId } = parseCreatorLabelWithId(raw);
                      const url = youtubeChannelUrl(channelId);
                      return (
                        <span key={`${raw}-${i}`}>
                          {i > 0 && ", "}
                          {url ? (
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium text-zinc-800 decoration-zinc-400 underline-offset-2 hover:underline dark:text-gray-200"
                            >
                              {name}
                            </a>
                          ) : (
                            name
                          )}
                        </span>
                      );
                    })}
                    .
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
