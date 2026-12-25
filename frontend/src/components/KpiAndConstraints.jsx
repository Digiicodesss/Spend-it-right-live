import { ArrowRight, Check, X } from "lucide-react";
import { formatCompact, formatINR, formatPct, formatSignedPct } from "../utils/formatters";

const CONSTRAINT_ORDER = [
  { key: "total_budget", label: "Budget" },
  { key: "min_creators", label: "Creators" },
  { key: "max_mega_creators", label: "1M+ Cap" },
  { key: "max_posts_per_creator", label: "Posts / Creator" },
  { key: "max_single_creator_share", label: "Max Share" },
];

function formatConstraintValue(key, item) {
  if (!item) return "—";
  if (key === "total_budget") return `${formatINR(item.achieved)} / ${formatINR(item.limit)}`;
  if (key === "min_creators") return `${item.achieved} (min ${item.limit})`;
  if (key === "max_mega_creators" || key === "max_posts_per_creator") {
    return `${item.achieved} / ${item.limit}`;
  }
  if (key === "max_single_creator_share") {
    return `${formatPct(item.achieved_share_pct, 0)} (max 35%)`;
  }
  return String(item.achieved);
}

export default function KpiAndConstraints({
  plan,
  backtest,
  isBenchmarkContext = false,
  onOpenBacktest,
}) {
  if (!plan) return null;

  const pred = plan.predicted_totals || {};
  const checks = plan.constraint_checks || {};
  const utilPct = Math.min(100, Math.max(0, Number(plan.budget_utilization_pct || 0)));
  const selectedCount = (plan.selected_creators || []).length;
  const conflictsCount = plan.conflicts_resolved_count ?? (plan.conflicts_resolved || []).length;
  const remaining = Math.max(0, (plan.budget_inr || 0) - (plan.total_spend_inr || 0));

  const briefId = plan.brief?.brief_id;
  const cmp = isBenchmarkContext && briefId ? backtest?.brief_comparisons?.[briefId] : null;
  let comparisonSummary = null;
  if (cmp) {
    const optEv = cmp.ai_optimizer?.eval || {};
    const topEv = cmp.top_followed_baseline?.eval || {};
    const hasMissingTop =
      (topEv.missing_view_creators || []).length > 0 ||
      (topEv.missing_eng_creators || []).length > 0;

    const viewsLift = hasMissingTop && topEv.median_views_per_1k_inr_covered
      ? ((Number(optEv.median_views_per_1k_inr_covered || 0) - Number(topEv.median_views_per_1k_inr_covered)) /
          Number(topEv.median_views_per_1k_inr_covered)) * 100
      : cmp.lifts?.views_vs_top_followed_pct;

    const engLift = hasMissingTop && topEv.median_eng_per_1k_inr_covered
      ? ((Number(optEv.median_eng_per_1k_inr_covered || 0) - Number(topEv.median_eng_per_1k_inr_covered)) /
          Number(topEv.median_eng_per_1k_inr_covered)) * 100
      : cmp.lifts?.eng_vs_top_followed_pct;

    const optCov = (topEv.missing_view_creators || []).length > 0
      ? optEv.coverage_views_creators
      : optEv.coverage_eng_creators;
    const topCov = (topEv.missing_view_creators || []).length > 0
      ? topEv.coverage_views_creators
      : topEv.coverage_eng_creators;

    comparisonSummary = {
      viewsLift,
      engLift,
      optCov,
      topCov,
      isCoverageMatched: hasMissingTop,
      covKind: (topEv.missing_view_creators || []).length > 0 ? "active" : "visible eng.",
    };
  }

  return (
    <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white transition-colors duration-150 dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm">
      {/* Single flat horizontal metric strip (2x2 mobile/tablet, 1x4 desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4">
        <div className="min-w-0 border-r border-b border-zinc-200 px-4 py-3.5 sm:px-5 sm:py-4 lg:border-b-0 dark:border-white/10">
          <div className="text-[10.5px] font-medium uppercase tracking-wider text-zinc-500 sm:text-[11px] dark:text-gray-400">
            Spend
          </div>
          <div className="mt-1 truncate font-sans text-xl font-semibold tracking-tight text-zinc-900 tabular-nums sm:text-2xl lg:text-[26px] dark:text-white">
            {formatINR(plan.total_spend_inr)}
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-gray-800/85">
              <div
                className="h-full rounded-full bg-teal-700 transition-all dark:bg-teal-500"
                style={{ width: `${utilPct}%` }}
              />
            </div>
            <span className="font-sans tabular-nums">{formatPct(plan.budget_utilization_pct, 0)}</span>
          </div>
        </div>

        <div className="min-w-0 border-b border-zinc-200 px-4 py-3.5 sm:px-5 sm:py-4 lg:border-r lg:border-b-0 dark:border-white/10">
          <div className="text-[10.5px] font-medium uppercase tracking-wider text-zinc-500 sm:text-[11px] dark:text-gray-400">
            Forecasted Views
          </div>
          <div className="mt-1 truncate font-sans text-xl font-semibold tracking-tight text-zinc-900 tabular-nums sm:text-2xl lg:text-[26px] dark:text-white">
            {formatCompact(pred.expected_views)}
          </div>
          <div className="mt-1.5 font-sans text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
            {formatCompact(pred.low_views)} – {formatCompact(pred.high_views)} range
          </div>
        </div>

        <div className="min-w-0 border-r border-zinc-200 px-4 py-3.5 sm:px-5 sm:py-4 dark:border-white/10">
          <div className="text-[10.5px] font-medium uppercase tracking-wider text-zinc-500 sm:text-[11px] dark:text-gray-400">
            Expected Engagement
          </div>
          <div className="mt-1 truncate font-sans text-xl font-semibold tracking-tight text-zinc-900 tabular-nums sm:text-2xl lg:text-[26px] dark:text-white">
            {formatCompact(pred.expected_engagement)}
          </div>
          <div className="mt-1.5 text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
            Likes + comments ·{" "}
            <span className="font-sans text-zinc-700 tabular-nums dark:text-gray-300">
              {plan.total_spend_inr
                ? `${(Number(pred.expected_engagement || 0) / (plan.total_spend_inr / 1000)).toFixed(1)}`
                : "—"}
            </span>{" "}
            / ₹1K
          </div>
        </div>

        <div className="min-w-0 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="text-[10.5px] font-medium uppercase tracking-wider text-zinc-500 sm:text-[11px] dark:text-gray-400">
            Creators Selected
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-sans text-xl font-semibold tracking-tight text-zinc-900 tabular-nums sm:text-2xl lg:text-[26px] dark:text-white">
            <span>{selectedCount}</span>
            <span className="text-[11px] font-normal text-zinc-500 sm:text-[12px] dark:text-gray-400">
              of {plan.candidate_pool_size ?? "—"} eligible
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
            {conflictsCount} review flags ·{" "}
            <span className="font-sans tabular-nums">{formatINR(remaining)}</span> left
          </div>
        </div>
      </div>

      {/* Live Benchmark Strip (Preset @ ₹10L with zero overrides) */}
      {comparisonSummary && (
        <button
          type="button"
          onClick={onOpenBacktest}
          className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-zinc-200 bg-teal-50/50 px-4 py-2 text-left text-[11.5px] transition hover:bg-teal-50 sm:px-5 dark:border-white/10 dark:bg-teal-500/[0.06] dark:hover:bg-teal-500/[0.11]"
        >
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-sans text-zinc-700 tabular-nums dark:text-gray-300">
            <span className="font-medium text-zinc-900 dark:text-white">
              Backtest vs. Top-Followed:
            </span>
            <span className="font-medium text-teal-700 dark:text-teal-400">
              {formatSignedPct(comparisonSummary.viewsLift, 1)} median views
            </span>
            <span className="text-zinc-400">·</span>
            <span className="font-medium text-teal-700 dark:text-teal-400">
              {formatSignedPct(comparisonSummary.engLift, 1)} engagement
            </span>
            {comparisonSummary.isCoverageMatched && (
              <span className="text-zinc-500 dark:text-gray-400">(coverage-matched)</span>
            )}
            <span className="text-zinc-400">·</span>
            <span className="text-zinc-600 dark:text-gray-400">
              {comparisonSummary.optCov} vs. {comparisonSummary.topCov} {comparisonSummary.covKind}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 font-medium text-teal-700 dark:text-teal-400">
            View backtest
            <ArrowRight className="h-3 w-3" />
          </span>
        </button>
      )}

      {/* Restrained Constraint Checklist Strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-zinc-200 bg-zinc-50/70 px-4 py-2 text-[11px] sm:gap-x-5 sm:px-5 dark:border-white/10 dark:bg-white/[0.03]">
        <span className="font-medium uppercase tracking-wider text-zinc-500 dark:text-gray-400">
          Rules
        </span>
        {CONSTRAINT_ORDER.map(({ key, label }) => {
          const item = checks[key];
          const passed = Boolean(item?.passed);
          return (
            <div key={key} className="inline-flex items-center gap-1.5 tabular-nums">
              {passed ? (
                <Check className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
              ) : (
                <X className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
              )}
              <span className="text-zinc-600 dark:text-gray-400">{label}</span>
              <span
                className={`font-sans font-medium tabular-nums ${
                  passed ? "text-zinc-900 dark:text-white" : "text-rose-700 dark:text-rose-400"
                }`}
              >
                {formatConstraintValue(key, item)}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
