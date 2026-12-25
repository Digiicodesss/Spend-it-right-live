import {
  briefShortLabel,
  cleanConflictRationale,
  conflictActionLabel,
  conflictTypeLabel,
  formatCompact,
  formatINR,
  formatLabel,
  formatPct,
  formatUtcTimestamp,
  nicheLabel,
} from "../utils/formatters";

const RULE_LABELS = [
  { key: "total_budget", label: "Total Budget" },
  { key: "min_creators", label: "Min Creators" },
  { key: "max_mega_creators", label: "1M+ Cap" },
  { key: "max_posts_per_creator", label: "Posts / Creator" },
  { key: "max_single_creator_share", label: "Max Single Share" },
];

export default function PrintBrief({ plan, approvedStamp }) {
  if (!plan) return null;

  const pred = plan.predicted_totals || {};
  const checks = plan.constraint_checks || {};
  const creators = plan.selected_creators || [];
  const conflicts = (plan.conflicts_resolved || []).slice(0, 8);
  const briefName =
    plan.brief?.brief_id && plan.brief.brief_id !== "custom"
      ? `${briefShortLabel(plan.brief.brief_id)} Campaign`
      : plan.brief?.title || "Custom Campaign Brief";
  const solverStatus = plan.solver_meta?.status || "Optimal";
  const cutoffDate = plan.as_of_date ? String(plan.as_of_date).slice(0, 10) : "2026-09-25";

  return (
    <div className="print-only print-brief hidden p-0 text-zinc-900">
      {/* Header */}
      <div className="flex items-start justify-between border-b-2 border-zinc-900 pb-3">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
            Spend It Right · Executive Campaign Brief
          </div>
          <h1 className="mt-1 text-[20px] font-bold tracking-tight text-zinc-900">
            {briefName}
          </h1>
          <div className="mt-0.5 text-[10px] text-zinc-600">
            Budget: {formatINR(plan.budget_inr)} · Total Allocated: {formatINR(plan.total_spend_inr)} ({formatPct(plan.budget_utilization_pct, 1)}) · Solver Status: {solverStatus}
          </div>
        </div>

        <div className="text-right text-[10px] text-zinc-600 tabular-nums">
          {approvedStamp ? (
            <>
              <div className="inline-block rounded border border-teal-700 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-teal-800">
                Approved
              </div>
              <div className="mt-1">{formatUtcTimestamp(approvedStamp.approved_at)}</div>
              {approvedStamp.manager_name && <div>Reviewer: {approvedStamp.manager_name}</div>}
              {approvedStamp.plan_digest && (
                <div className="font-mono text-[9px] text-zinc-500">
                  Digest: {String(approvedStamp.plan_digest).slice(0, 16)}
                </div>
              )}
            </>
          ) : (
            <div className="inline-block rounded border border-zinc-400 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-zinc-700">
              Draft Preview
            </div>
          )}
        </div>
      </div>

      {/* Summary Metrics */}
      <div className="mt-3 grid grid-cols-4 gap-3 rounded border border-zinc-300 bg-zinc-50 px-3 py-2 tabular-nums">
        <div>
          <div className="text-[9px] uppercase tracking-wider text-zinc-500">Total Spend</div>
          <div className="text-[13px] font-semibold">{formatINR(plan.total_spend_inr)}</div>
        </div>
        <div>
          <div className="text-[9px] uppercase tracking-wider text-zinc-500">Forecast Views</div>
          <div className="text-[13px] font-semibold">{formatCompact(pred.expected_views)}</div>
          <div className="text-[8.5px] text-zinc-500">
            {formatCompact(pred.low_views)} – {formatCompact(pred.high_views)}
          </div>
        </div>
        <div>
          <div className="text-[9px] uppercase tracking-wider text-zinc-500">Expected Engagement</div>
          <div className="text-[13px] font-semibold">{formatCompact(pred.expected_engagement)}</div>
          <div className="text-[8.5px] text-zinc-500">Likes + comments</div>
        </div>
        <div>
          <div className="text-[9px] uppercase tracking-wider text-zinc-500">Creators Selected</div>
          <div className="text-[13px] font-semibold">{creators.length}</div>
          <div className="text-[8.5px] text-zinc-500">
            {plan.conflicts_resolved_count ?? (plan.conflicts_resolved || []).length} review flags
          </div>
        </div>
      </div>

      {/* Hard Constraint Checks */}
      <div className="mt-3">
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
          Hard Constraint Verification
        </div>
        <div className="grid grid-cols-5 gap-2 text-[9px] tabular-nums">
          {RULE_LABELS.map(({ key, label }) => {
            const item = checks[key];
            const passed = Boolean(item?.passed);
            let val = "—";
            if (key === "total_budget" && item) val = `${formatINR(item.achieved)} / ${formatINR(item.limit)}`;
            else if (key === "min_creators" && item) val = `${item.achieved} (min ${item.limit})`;
            else if ((key === "max_mega_creators" || key === "max_posts_per_creator") && item) {
              val = `${item.achieved} / ${item.limit}`;
            } else if (key === "max_single_creator_share" && item) {
              val = `${formatPct(item.achieved_share_pct, 0)} (max 35%)`;
            }
            return (
              <div key={key} className="rounded border border-zinc-300 px-2 py-1.5">
                <div className="font-semibold text-zinc-800">
                  {passed ? "PASS" : "FAIL"} · {label}
                </div>
                <div className="text-zinc-600">{val}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Creators Table */}
      <div className="mt-3">
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
          Selected Creators
        </div>
        <table className="text-[9.5px] tabular-nums">
          <thead>
            <tr className="text-left text-[8.5px] uppercase tracking-wider text-zinc-600">
              <th>Creator</th>
              <th>Category · Format</th>
              <th className="text-right">Posts</th>
              <th className="text-right">Cost</th>
              <th className="text-right">Share</th>
              <th className="text-right">Trust</th>
              <th className="text-right">Fit</th>
              <th className="text-right">Trend</th>
              <th className="text-right">Views (Low–Exp–High)</th>
            </tr>
          </thead>
          <tbody>
            {creators.map((c) => (
              <tr key={c.channel_id}>
                <td className="font-medium">{c.channel_title}</td>
                <td className="text-zinc-600">
                  {nicheLabel(c.niche)} · {formatLabel(c.dominant_format)}
                </td>
                <td className="text-right">{c.posts_allocated}</td>
                <td className="text-right">{formatINR(c.total_cost_inr)}</td>
                <td className="text-right">{formatPct(c.budget_share_pct, 0)}</td>
                <td className="text-right">{Number(c.scores?.trust_score ?? 0).toFixed(1)}</td>
                <td className="text-right">{Number(c.scores?.brand_fit_score ?? 0).toFixed(1)}</td>
                <td className="text-right">{Number(c.scores?.trend_alignment_score ?? 0).toFixed(1)}</td>
                <td className="text-right">
                  {formatCompact(c.forecast_total?.low_views)}–{formatCompact(c.forecast_total?.expected_views)}–{formatCompact(c.forecast_total?.high_views)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Conflict Decisions */}
      {conflicts.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
            Key Risk Adjustments &amp; Exclusions ({plan.conflicts_resolved.length} total)
          </div>
          <div className="space-y-1">
            {conflicts.map((c, idx) => (
              <div key={`${c.channel_id}-${idx}`} className="border-b border-zinc-200 pb-1 text-[9px]">
                <span className="font-semibold">{c.channel_title}</span>{" "}
                <span className="text-zinc-500">({conflictTypeLabel(c.conflict_type)})</span> —{" "}
                <span className="font-medium">{conflictActionLabel(c.action_taken)}:</span>{" "}
                <span className="text-zinc-700">{cleanConflictRationale(c.rationale)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Footnote */}
      <div className="mt-4 border-t border-zinc-300 pt-2 text-[8.5px] text-zinc-500">
        Forecast cutoff: {cutoffDate} · Dataset: 360 Indian YouTube creators, 46,929 posts (official YouTube Data API v3) · Views reflect LightGBM conformalized 10th–90th quantile intervals. Note: YouTube updated public view-count methodology around Aug 24–27, 2026; visible engagement (likes + comments) is tracked alongside views as a shift-invariant check.
      </div>
    </div>
  );
}
