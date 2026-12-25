import { useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  FileSpreadsheet,
  Lock,
  Printer,
  RotateCcw,
  Undo2,
  Unlock,
  X,
} from "lucide-react";
import {
  downloadJson,
  downloadPlanCsv,
  formatAuditorFlag,
  formatCompact,
  formatINR,
  formatLabel,
  formatPct,
  formatUtcTimestamp,
  nicheLabel,
  stripChannelIds,
  youtubeChannelUrl,
} from "../utils/formatters";

function ViewIntervalBar({ low, expected, high, maxHigh, posts, perPostExpected, fullWidth = false }) {
  const cap = Math.max(maxHigh, high, 1);
  const leftPct = Math.min(100, Math.max(0, (low / cap) * 100));
  const rightPct = Math.min(100, Math.max(leftPct, (high / cap) * 100));
  const expPct = Math.min(rightPct, Math.max(leftPct, (expected / cap) * 100));
  const widthPct = Math.max(2, rightPct - leftPct);

  return (
    <div className={fullWidth ? "w-full" : "ml-auto w-[160px]"}>
      <div className="relative h-1.5 w-full rounded-full bg-zinc-200/80 dark:bg-gray-800/85">
        <div
          className="absolute top-0 h-1.5 rounded-full bg-teal-600/30 dark:bg-teal-400/35"
          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
        />
        <div
          className="absolute top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-900 dark:bg-zinc-100"
          style={{ left: `${expPct}%` }}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between font-sans text-[10px] text-zinc-500 tabular-nums dark:text-gray-400">
        <span>{formatCompact(low)}</span>
        <span className="font-medium text-zinc-900 dark:text-white">
          {formatCompact(expected)}
        </span>
        <span>{formatCompact(high)}</span>
      </div>
      {posts > 1 && (
        <div className="mt-0.5 text-right font-sans text-[10px] text-zinc-400 tabular-nums dark:text-gray-400">
          {formatCompact(perPostExpected)}/post
        </div>
      )}
    </div>
  );
}

export default function AllocationTable({
  plan,
  lockedIds,
  excludedIds,
  creatorNamesById,
  onToggleLock,
  onExclude,
  onRemoveLock,
  onRemoveExclude,
  onResetOverrides,
  infeasibleError,
  errorKind = "infeasible",
  onRetryOptimize,
  onDismissError,
  onUndoLastOverride,
  onApprove,
  approvedStamp,
  approving,
  modalOpen: controlledModalOpen,
  onOpenModal,
  onCloseModal,
  loading,
}) {
  const [internalModalOpen, setInternalModalOpen] = useState(false);
  const modalOpen = controlledModalOpen !== undefined ? controlledModalOpen : internalModalOpen;
  const openModal = onOpenModal || (() => setInternalModalOpen(true));
  const closeModal = onCloseModal || (() => setInternalModalOpen(false));
  const [managerName, setManagerName] = useState("");
  const [notes, setNotes] = useState("");

  const creators = plan?.selected_creators || [];
  const maxHigh = Math.max(
    ...creators.map((c) => Number(c.forecast_total?.high_views || 0)),
    1
  );
  const hasOverrides = lockedIds.length > 0 || excludedIds.length > 0;
  const briefSlug = plan?.brief?.brief_id || "custom";

  const submitApproval = async (e) => {
    e.preventDefault();
    const ok = await onApprove({
      manager_name: managerName.trim() || null,
      notes: notes.trim() || null,
    });
    if (ok) closeModal();
  };

  return (
    <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white transition-colors duration-150 dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3.5 sm:px-5 dark:border-white/10">
        <h2 className="text-[14px] font-semibold tracking-tight text-zinc-900 dark:text-white">
          Allocation Schedule
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          {plan && (
            <button
              type="button"
              onClick={() => downloadPlanCsv(plan, `spend-it-right-${briefSlug}.csv`)}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-700 transition hover:bg-zinc-50 sm:h-8 dark:border-white/10 dark:bg-black/60 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-zinc-500" />
              Export CSV
            </button>
          )}

          <button
            type="button"
            disabled={!plan || !plan.all_constraints_passed || approving}
            onClick={openModal}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-teal-700 px-3 text-[12px] font-medium text-white transition hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 disabled:opacity-50 sm:h-8 dark:bg-white dark:text-gray-900 dark:hover:bg-gray-100"
          >
            <Check className="h-3.5 w-3.5" />
            {approvedStamp ? "Re-approve" : "Approve"}
          </button>
        </div>
      </div>

      {approvedStamp && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-5 py-2 text-[12px] text-zinc-700 dark:border-white/10 dark:bg-[#060913] dark:text-gray-300">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded bg-teal-700 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white dark:bg-teal-500 dark:text-zinc-950">
              <Check className="h-3 w-3" />
              Approved
            </span>
            {plan?.solver_meta?.status && (
              <span className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:border-white/15 dark:bg-black/60 dark:text-gray-400">
                {plan.solver_meta.status}
              </span>
            )}
            <span className="font-sans text-[11px] text-zinc-600 tabular-nums dark:text-gray-400">
              {formatUtcTimestamp(approvedStamp.approved_at)}
            </span>
            {approvedStamp.manager_name && (
              <>
                <span className="text-zinc-300 dark:text-zinc-700">·</span>
                <span>{approvedStamp.manager_name}</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {approvedStamp.notes && (
              <span className="text-[11px] text-zinc-500 dark:text-gray-400">
                &ldquo;{approvedStamp.notes}&rdquo;
              </span>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-700 underline-offset-2 hover:text-zinc-950 hover:underline dark:text-gray-300 dark:hover:text-white"
            >
              <Printer className="h-3 w-3" />
              Print Brief
            </button>
            <button
              type="button"
              onClick={() =>
                downloadJson(
                  { ...plan, approval: approvedStamp },
                  `spend-it-right-${briefSlug}.json`
                )
              }
              className="text-[11px] font-medium text-teal-700 underline-offset-2 hover:underline dark:text-teal-400"
            >
              Download audit JSON
            </button>
          </div>
        </div>
      )}

      {infeasibleError && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-5 py-3 text-[12px] text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <div className="font-medium">
                {errorKind === "network" ? "Unable to reach optimizer" : "Hard constraint conflict"}
              </div>
              <div className="mt-0.5 text-rose-800 dark:text-rose-300">
                {stripChannelIds(infeasibleError)}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {errorKind === "network" ? (
              <button
                type="button"
                onClick={onRetryOptimize}
                className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-[#060913] dark:text-rose-300 dark:hover:bg-rose-950"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onUndoLastOverride}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-[#060913] dark:text-rose-300 dark:hover:bg-rose-950"
                >
                  <Undo2 className="h-3 w-3" />
                  Undo
                </button>
                {hasOverrides && (
                  <button
                    type="button"
                    onClick={onResetOverrides}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-[#060913] dark:text-rose-300 dark:hover:bg-rose-950"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset Overrides
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={onDismissError}
              className="rounded p-1 text-rose-500 hover:bg-rose-100 dark:text-rose-400 dark:hover:bg-rose-950"
              aria-label="Dismiss error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {hasOverrides && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 bg-zinc-50/70 px-5 py-2 text-[11px] dark:border-white/10 dark:bg-white/[0.03]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-zinc-500 dark:text-gray-400">Overrides:</span>
            {lockedIds.map((id) => (
              <span
                key={`lock-${id}`}
                className="inline-flex items-center gap-1 rounded border border-zinc-300 bg-white px-2 py-0.5 text-zinc-800 dark:border-white/15 dark:bg-gray-800/85 dark:text-gray-200"
              >
                <Lock className="h-2.5 w-2.5 text-teal-700 dark:text-teal-400" />
                {creatorNamesById[id] || "Pinned creator"}
                <button
                  type="button"
                  onClick={() => onRemoveLock(id)}
                  className="ml-0.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                  aria-label={`Unlock ${creatorNamesById[id] || "creator"}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {excludedIds.map((id) => (
              <span
                key={`excl-${id}`}
                className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
              >
                <Ban className="h-2.5 w-2.5" />
                {creatorNamesById[id] || "Excluded creator"}
                <button
                  type="button"
                  onClick={() => onRemoveExclude(id)}
                  className="ml-0.5 text-rose-400 hover:text-rose-800 dark:hover:text-rose-200"
                  aria-label={`Include ${creatorNamesById[id] || "creator"}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={onResetOverrides}
            className="inline-flex items-center gap-1 font-medium text-zinc-600 hover:text-zinc-900 dark:text-gray-400 dark:hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>
      )}

      {/* Mobile Card List (< md) */}
      <div className={`divide-y divide-zinc-200 md:hidden dark:divide-white/10 transition-opacity duration-150 ${loading ? "opacity-60" : "opacity-100"}`}>
        {creators.map((c) => {
          const isLocked = lockedIds.includes(c.channel_id);
          const warnFlags = (c.evidence_flags || []).filter((f) => f.severity === "WARNING");
          const trust = Number(c.scores?.trust_score ?? 0);
          const trustClass =
            trust >= 75
              ? "text-zinc-900 dark:text-white"
              : trust >= 55
              ? "text-amber-700 dark:text-amber-400"
              : "text-rose-700 dark:text-rose-400";
          const url = youtubeChannelUrl(c.channel_id);

          return (
            <div key={c.channel_id} className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {url ? (
                      <a
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[14px] font-semibold text-zinc-900 decoration-zinc-400 underline-offset-2 hover:underline dark:text-white"
                      >
                        {c.channel_title}
                      </a>
                    ) : (
                      <span className="text-[14px] font-semibold text-zinc-900 dark:text-white">
                        {c.channel_title}
                      </span>
                    )}
                    {c.is_mega && (
                      <span className="rounded border border-zinc-200 bg-zinc-50 px-1 py-0.5 font-sans text-[9.5px] font-medium text-zinc-600 tabular-nums dark:border-white/15 dark:bg-gray-800/85 dark:text-gray-300">
                        1M+
                      </span>
                    )}
                    <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-zinc-700 tabular-nums dark:border-white/15 dark:bg-gray-800/85 dark:text-gray-300">
                      {c.posts_allocated} {c.posts_allocated === 1 ? "post" : "posts"}
                    </span>
                  </div>
                  <div className="mt-0.5 font-sans text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
                    {nicheLabel(c.niche)} · {formatCompact(c.subscriber_count)} · {formatLabel(c.dominant_format)}
                  </div>
                </div>

                <div className="shrink-0 text-right tabular-nums">
                  <div className="font-sans text-[14px] font-semibold text-zinc-900 dark:text-white">
                    {formatINR(c.total_cost_inr)}
                  </div>
                  <div className="font-sans text-[10.5px] text-zinc-500 dark:text-gray-400">
                    {formatINR(c.price_per_post_inr)}/post · {formatPct(c.budget_share_pct, 0)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 rounded-md border border-zinc-100 bg-zinc-50/70 px-3 py-2 text-center tabular-nums dark:border-white/10 dark:bg-white/[0.03]">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 dark:text-gray-400">Trust</div>
                  <div className={`font-sans text-[13px] font-semibold ${trustClass}`}>{trust.toFixed(1)}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 dark:text-gray-400">Fit</div>
                  <div className="font-sans text-[13px] font-medium text-zinc-800 dark:text-gray-200">
                    {Number(c.scores?.brand_fit_score ?? 0).toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 dark:text-gray-400">Trend</div>
                  <div
                    className="font-sans text-[13px] font-medium text-zinc-800 dark:text-gray-200"
                    title={
                      Number(c.scores?.trend_alignment_score ?? 0) === 0
                        ? "No recent posts matched rising 4-week keywords"
                        : undefined
                    }
                  >
                    {Number(c.scores?.trend_alignment_score ?? 0).toFixed(1)}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500 dark:text-gray-400">
                  Forecasted Views (Low – Exp – High)
                </div>
                <ViewIntervalBar
                  fullWidth
                  low={Number(c.forecast_total?.low_views || 0)}
                  expected={Number(c.forecast_total?.expected_views || 0)}
                  high={Number(c.forecast_total?.high_views || 0)}
                  maxHigh={maxHigh}
                  posts={Number(c.posts_allocated || 1)}
                  perPostExpected={Number(c.forecast_per_post?.expected_views || 0)}
                />
              </div>

              {warnFlags.length > 0 && (
                <div
                  className="font-sans text-[11px] leading-snug text-amber-700 tabular-nums dark:text-amber-400"
                  title={warnFlags[0].message}
                >
                  {formatAuditorFlag(warnFlags[0].message)}
                </div>
              )}

              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onToggleLock(c.channel_id, c.channel_title)}
                  className={`inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md border text-[12px] font-medium transition ${
                    isLocked
                      ? "border-teal-300 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-500/15 dark:text-teal-400"
                      : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-white/10 dark:bg-black/60 dark:text-gray-300 dark:hover:bg-gray-700"
                  }`}
                >
                  {isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                  {isLocked ? "Unpin" : "Pin"}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onExclude(c.channel_id, c.channel_title)}
                  className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md border border-zinc-200 bg-white text-[12px] font-medium text-rose-700 transition hover:bg-rose-50 dark:border-white/10 dark:bg-black/60 dark:text-rose-400 dark:hover:bg-rose-950/50"
                >
                  <Ban className="h-3.5 w-3.5" />
                  Exclude
                </button>
              </div>
            </div>
          );
        })}
        {creators.length === 0 && (
          <div className="px-4 py-10 text-center text-[12px] text-zinc-500 dark:text-gray-400">
            No plan loaded. Select a brief above to generate an allocation.
          </div>
        )}
      </div>

      {/* Tablet / Desktop Table (md:+) */}
      <div className={`hidden overflow-x-auto overscroll-x-contain transition-opacity duration-150 md:block ${loading ? "opacity-60" : "opacity-100"}`}>
        <table className="w-full min-w-[820px] table-fixed border-collapse text-left text-[12px]">
          <thead className="bg-zinc-50 text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:bg-[#060913] dark:text-gray-400">
            <tr className="border-b border-zinc-200 dark:border-white/10">
              <th className="w-[26%] px-5 py-2.5 text-left">Creator</th>
              <th className="w-[6%] px-3 py-2.5 text-right">Posts</th>
              <th className="w-[12%] px-3 py-2.5 text-right">Cost</th>
              <th className="w-[7%] px-3 py-2.5 text-right">Share</th>
              <th className="w-[7%] px-3 py-2.5 text-right">Trust</th>
              <th className="w-[7%] px-3 py-2.5 text-right">Fit</th>
              <th className="w-[7%] px-3 py-2.5 text-right">Trend</th>
              <th className="w-[20%] px-4 py-2.5 text-right">Views (Low – Exp – High)</th>
              <th className="w-[8%] px-4 py-2.5 text-center">Actions</th>
            </tr>
          </thead>
          <tbody key={briefSlug} className="animate-fade-in divide-y divide-zinc-200/80 dark:divide-white/10">
            {creators.map((c) => {
              const isLocked = lockedIds.includes(c.channel_id);
              const warnFlags = (c.evidence_flags || []).filter((f) => f.severity === "WARNING");
              const trust = Number(c.scores?.trust_score ?? 0);
              const trustClass =
                trust >= 75
                  ? "text-zinc-900 dark:text-white"
                  : trust >= 55
                  ? "text-amber-700 dark:text-amber-400"
                  : "text-rose-700 dark:text-rose-400";
              const url = youtubeChannelUrl(c.channel_id);

              return (
                <tr
                  key={c.channel_id}
                  className="group transition-colors hover:bg-zinc-50 dark:hover:bg-white/[0.04]"
                >
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-1.5">
                      {url ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate font-medium text-zinc-900 decoration-zinc-400 underline-offset-2 hover:underline dark:text-white"
                        >
                          {c.channel_title}
                        </a>
                      ) : (
                        <span className="truncate font-medium text-zinc-900 dark:text-white">
                          {c.channel_title}
                        </span>
                      )}
                      {c.is_mega && (
                        <span className="shrink-0 rounded border border-zinc-200 bg-zinc-50 px-1 py-0.5 font-sans text-[9px] font-medium text-zinc-600 tabular-nums dark:border-white/15 dark:bg-gray-800/85 dark:text-gray-300">
                          1M+
                        </span>
                      )}
                      {isLocked && (
                        <Lock className="h-3 w-3 shrink-0 text-teal-700 dark:text-teal-400" />
                      )}
                    </div>
                    <div className="mt-0.5 truncate font-sans text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
                      {nicheLabel(c.niche)} · {formatCompact(c.subscriber_count)} ·{" "}
                      {formatLabel(c.dominant_format)}
                    </div>
                    {warnFlags.length > 0 && (
                      <div
                        className="mt-1 font-sans text-[11px] leading-snug text-amber-700 tabular-nums dark:text-amber-400"
                        title={warnFlags[0].message}
                      >
                        {formatAuditorFlag(warnFlags[0].message)}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right font-sans font-medium text-zinc-900 tabular-nums dark:text-white">
                    {c.posts_allocated}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    <div className="font-sans font-medium text-zinc-900 tabular-nums dark:text-white">
                      {formatINR(c.total_cost_inr)}
                    </div>
                    <div className="font-sans text-[10px] text-zinc-500 tabular-nums dark:text-gray-400">
                      {formatINR(c.price_per_post_inr)}/post
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right font-sans text-zinc-600 tabular-nums dark:text-gray-400">
                    {formatPct(c.budget_share_pct, 0)}
                  </td>
                  <td className={`px-3 py-3 text-right font-sans font-medium tabular-nums ${trustClass}`}>
                    {trust.toFixed(1)}
                  </td>
                  <td className="px-3 py-3 text-right font-sans text-zinc-700 tabular-nums dark:text-gray-300">
                    {Number(c.scores?.brand_fit_score ?? 0).toFixed(1)}
                  </td>
                  <td
                    className="px-3 py-3 text-right font-sans text-zinc-700 tabular-nums dark:text-gray-300"
                    title={
                      Number(c.scores?.trend_alignment_score ?? 0) === 0
                        ? "No recent posts matched rising 4-week keywords"
                        : undefined
                    }
                  >
                    {Number(c.scores?.trend_alignment_score ?? 0).toFixed(1)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <ViewIntervalBar
                      low={Number(c.forecast_total?.low_views || 0)}
                      expected={Number(c.forecast_total?.expected_views || 0)}
                      high={Number(c.forecast_total?.high_views || 0)}
                      maxHigh={maxHigh}
                      posts={Number(c.posts_allocated || 1)}
                      perPostExpected={Number(c.forecast_per_post?.expected_views || 0)}
                    />
                  </td>
                  <td className="px-4 py-3 text-center">
                    <div className="inline-flex items-center justify-center gap-1">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => onToggleLock(c.channel_id, c.channel_title)}
                        title={isLocked ? "Unpin creator from plan" : "Pin creator to plan"}
                        aria-label={isLocked ? `Unpin ${c.channel_title} from plan` : `Pin ${c.channel_title} to plan`}
                        className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
                          isLocked
                            ? "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400"
                            : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-gray-700 dark:hover:text-white"
                        }`}
                      >
                        {isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => onExclude(c.channel_id, c.channel_title)}
                        title="Exclude creator from plan"
                        aria-label={`Exclude ${c.channel_title} from plan`}
                        className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                      >
                        <Ban className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {creators.length === 0 && (
              <tr>
                <td colSpan={9} className="px-5 py-10 text-center text-[12px] text-zinc-500 dark:text-gray-400">
                  No plan loaded. Select a brief above to generate an allocation.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-3 backdrop-blur-[1px] sm:p-4 dark:bg-black/70">
          <div className="animate-panel-expand max-h-[90dvh] w-[calc(100%-24px)] overflow-y-auto rounded-lg border border-zinc-200 bg-white p-5 shadow-lg sm:max-w-lg dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm">
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-zinc-900 dark:text-white">
                Approve Budget Plan
              </h3>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close modal"
                className="inline-flex h-9 w-9 items-center justify-center rounded text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 sm:h-7 sm:w-7 dark:hover:bg-gray-700 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-[12px] text-zinc-500 dark:text-gray-400">
              All 5 budget rules are re-verified before recording approval.
            </p>
            <form onSubmit={submitApproval} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-zinc-700 dark:text-gray-300">
                  Reviewer name
                </label>
                <input
                  type="text"
                  value={managerName}
                  onChange={(e) => setManagerName(e.target.value)}
                  placeholder="e.g., Priya Sharma"
                  className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-base text-zinc-900 caret-zinc-900 placeholder:text-zinc-400 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600/20 sm:text-sm dark:border-white/10 dark:bg-black/60 dark:text-white dark:caret-white dark:placeholder:text-gray-500 dark:focus:border-teal-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-zinc-700 dark:text-gray-300">
                  Notes (optional)
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional campaign note…"
                  className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-base text-zinc-900 caret-zinc-900 placeholder:text-zinc-400 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600/20 sm:text-sm dark:border-white/10 dark:bg-black/60 dark:text-white dark:caret-white dark:placeholder:text-gray-500 dark:focus:border-teal-500"
                />
              </div>
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:items-center sm:justify-end">
                <button
                  type="button"
                  onClick={closeModal}
                  className="min-h-10 w-full rounded-md border border-zinc-200 px-3 py-1.5 text-[12px] font-medium text-zinc-700 hover:bg-zinc-50 sm:min-h-0 sm:w-auto dark:border-white/10 dark:text-gray-300 dark:hover:bg-gray-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={approving}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 disabled:opacity-60 sm:min-h-0 sm:w-auto dark:bg-white dark:text-gray-900 dark:hover:bg-gray-100"
                >
                  <Check className="h-3.5 w-3.5" />
                  {approving ? "Saving…" : "Confirm Approval"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
