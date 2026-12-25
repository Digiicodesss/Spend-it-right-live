import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  candidateStatusLabel,
  cleanConflictRationale,
  conflictActionLabel,
  conflictTypeLabel,
  formatAgentSummary,
  formatCompact,
  formatINR,
  stripChannelIds,
  youtubeChannelUrl,
} from "../utils/formatters";

function decisionBadgeClass(action = "") {
  const upper = String(action).toUpperCase();
  if (upper.includes("VETO")) {
    return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300";
  }
  if (upper.includes("CAP")) {
    return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300";
  }
  return "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-white/15 dark:bg-gray-800/85 dark:text-gray-300";
}

function isVolatilityCapHighlight(c) {
  if (c?.conflict_type !== "TREND_VS_INTEL") return false;
  if (!String(c?.action_taken || "").toUpperCase().includes("CAP")) return false;
  const auditStr = String(c?.agent_positions?.campaign_auditor || "");
  const trustMatch = auditStr.match(/trust_score=([\d.]+)/);
  const fitMatch = auditStr.match(/brand_fit=([\d.]+)/);
  const trendMatch = String(c?.agent_positions?.trend_scout || "").match(/trend_score=([\d.]+)/);
  const trust = trustMatch ? Number(trustMatch[1]) : 0;
  const fit = fitMatch ? Number(fitMatch[1]) : 0;
  const trend = trendMatch ? Number(trendMatch[1]) : 0;
  return (trust >= 65 && fit >= 65) || trend >= 80;
}

const FILTER_PILLS = [
  { id: "all", label: "All" },
  { id: "excluded", label: "Excluded" },
  { id: "capped", label: "Capped" },
];

export default function ConflictsPanel({ plan, onQuickLock }) {
  const [filterMode, setFilterMode] = useState("all");
  const [showAllConflicts, setShowAllConflicts] = useState(false);
  const [showPool, setShowPool] = useState(false);

  if (!plan) return null;
  const conflicts = plan.conflicts_resolved || [];
  const filteredConflicts = conflicts.filter((c) => {
    const upper = String(c.action_taken || "").toUpperCase();
    if (filterMode === "excluded") return upper.includes("VETO");
    if (filterMode === "capped") return upper.includes("CAP");
    return true;
  });
  const orderedConflicts =
    filterMode === "all"
      ? [...filteredConflicts].sort(
          (a, b) => Number(isVolatilityCapHighlight(b)) - Number(isVolatilityCapHighlight(a))
        )
      : filteredConflicts;
  const visibleConflicts = showAllConflicts ? orderedConflicts : orderedConflicts.slice(0, 4);
  const poolTop = plan.candidate_pool_top || [];

  return (
    <section className="space-y-4">
      <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white transition-colors duration-150 dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-5 py-3.5 dark:border-white/10">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold tracking-tight text-zinc-900 dark:text-white">
              Review &amp; Risk Adjustments
            </h2>
            <span className="font-sans text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
              {filteredConflicts.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {conflicts.length > 3 && (
              <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-black/60">
                {FILTER_PILLS.map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => {
                      setFilterMode(pill.id);
                      setShowAllConflicts(false);
                    }}
                    className={`rounded-[5px] px-2.5 py-0.5 text-[11px] font-medium transition ${
                      filterMode === pill.id
                        ? "bg-white text-zinc-900 ring-1 ring-zinc-200 dark:bg-gray-800/85 dark:text-white dark:ring-white/15"
                        : "text-zinc-500 hover:text-zinc-900 dark:text-gray-400 dark:hover:text-white"
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            )}

            {orderedConflicts.length > 4 && (
              <button
                type="button"
                onClick={() => setShowAllConflicts((v) => !v)}
                className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-white/10 dark:bg-black/60 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                {showAllConflicts ? "Show fewer" : `Show all ${orderedConflicts.length}`}
              </button>
            )}
          </div>
        </div>

        {orderedConflicts.length === 0 ? (
          <div className="px-5 py-4 text-[12px] text-zinc-500 dark:text-gray-400">
            {conflicts.length === 0
              ? "No risk adjustments or exclusions triggered for this brief."
              : "No adjustments match this filter."}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-px bg-zinc-200 md:grid-cols-2 xl:grid-cols-3 dark:bg-gray-800/85">
            {visibleConflicts.map((c, idx) => {
              const url = youtubeChannelUrl(c.channel_id);
              const isVolHighlight = isVolatilityCapHighlight(c);
              return (
                <div
                  key={`${c.channel_id}-${c.conflict_type}-${idx}`}
                  className={`min-w-0 bg-white p-4 transition-colors hover:bg-zinc-50/70 sm:p-5 dark:bg-[#050814]/80 dark:backdrop-blur-sm dark:hover:bg-white/[0.04] ${
                    isVolHighlight
                      ? "border-l-2 border-l-teal-600 bg-teal-50/20 dark:border-l-teal-500 dark:bg-teal-500/[0.03]"
                      : ""
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        {url ? (
                          <a
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[13px] font-semibold text-zinc-900 decoration-zinc-400 underline-offset-2 hover:underline dark:text-white"
                          >
                            {c.channel_title}
                          </a>
                        ) : (
                          <span className="text-[13px] font-semibold text-zinc-900 dark:text-white">
                            {c.channel_title}
                          </span>
                        )}
                        <span className="font-sans text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
                          {c.subscriber_tier}
                        </span>
                        {isVolHighlight && (
                          <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[9.5px] font-medium text-teal-800 dark:border-teal-800/60 dark:bg-teal-950/40 dark:text-teal-300">
                            Volatility cap
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] font-medium text-zinc-500 dark:text-gray-400">
                        {conflictTypeLabel(c.conflict_type)}
                      </div>
                    </div>
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-medium ${decisionBadgeClass(
                        c.action_taken
                      )}`}
                    >
                      {conflictActionLabel(c.action_taken)}
                    </span>
                  </div>

                  <dl className="mt-3 grid gap-2 border-y border-zinc-100 py-2.5 text-[11px] sm:grid-cols-3 dark:border-white/10">
                    <div>
                      <dt className="text-zinc-500 dark:text-gray-400">Trend</dt>
                      <dd className="mt-0.5 font-sans text-zinc-800 tabular-nums dark:text-gray-200">
                        {formatAgentSummary(c.agent_positions?.trend_scout, "trend")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-500 dark:text-gray-400">Forecast</dt>
                      <dd className="mt-0.5 font-sans text-zinc-800 tabular-nums dark:text-gray-200">
                        {formatAgentSummary(c.agent_positions?.influencer_intel, "forecast")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-500 dark:text-gray-400">Trust &amp; Fit</dt>
                      <dd className="mt-0.5 font-sans text-zinc-800 tabular-nums dark:text-gray-200">
                        {formatAgentSummary(c.agent_positions?.campaign_auditor, "audit")}
                      </dd>
                    </div>
                  </dl>

                  <p className="mt-2.5 text-[12px] leading-relaxed text-zinc-600 dark:text-gray-400">
                    {cleanConflictRationale(c.rationale)}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {poolTop.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white transition-colors duration-150 dark:border-white/10 dark:bg-[#050814]/80 dark:backdrop-blur-sm">
          <button
            type="button"
            onClick={() => setShowPool((v) => !v)}
            className="flex w-full items-center justify-between px-5 py-3 text-left transition hover:bg-zinc-50 dark:hover:bg-white/[0.04]"
          >
            <div className="flex items-center gap-2">
              <h3 className="text-[13px] font-semibold text-zinc-900 dark:text-white">
                Non-Selected Candidates
              </h3>
              <span className="font-sans text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
                {poolTop.length}
              </span>
            </div>
            {showPool ? (
              <ChevronUp className="h-4 w-4 text-zinc-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-zinc-500" />
            )}
          </button>

          {showPool && (
            <div className="border-t border-zinc-200 dark:border-white/10">
              {/* Mobile stacked cards (< md) — zero horizontal scrolling */}
              <div className="divide-y divide-zinc-200 md:hidden dark:divide-white/10">
                {poolTop.map((cand) => {
                  const isVeto = cand.status === "VETOED";
                  const url = youtubeChannelUrl(cand.channel_id);
                  return (
                    <div key={cand.channel_id} className="space-y-2.5 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold text-zinc-900 dark:text-white">
                            {url ? (
                              <a
                                href={url}
                                target="_blank"
                                rel="noreferrer"
                                className="decoration-zinc-400 underline-offset-2 hover:underline"
                              >
                                {cand.channel_title}
                              </a>
                            ) : (
                              cand.channel_title
                            )}
                          </div>
                          <div className="mt-0.5 font-sans text-[11px] text-zinc-500 tabular-nums dark:text-gray-400">
                            {cand.subscriber_tier} · {formatCompact(cand.subscriber_count)}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                            isVeto
                              ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                              : cand.status === "NOT_SELECTED_PENALIZED"
                              ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                              : "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-white/15 dark:bg-gray-800/85 dark:text-gray-300"
                          }`}
                        >
                          {candidateStatusLabel(cand.status)}
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5 rounded-md border border-zinc-100 bg-zinc-50/70 px-2.5 py-2 text-center font-sans text-[11px] tabular-nums dark:border-white/10 dark:bg-white/[0.03]">
                        <div>
                          <div className="text-[9.5px] uppercase text-zinc-500">Rate</div>
                          <div className="font-medium text-zinc-900 dark:text-white">
                            {formatCompact(cand.price_per_post_inr)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[9.5px] uppercase text-zinc-500">Forecast</div>
                          <div className="font-medium text-zinc-900 dark:text-white">
                            {formatCompact(cand.expected_views)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[9.5px] uppercase text-zinc-500">Trust</div>
                          <div className="font-medium text-zinc-900 dark:text-white">
                            {Number(cand.trust_score).toFixed(1)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[9.5px] uppercase text-zinc-500">Fit</div>
                          <div className="font-medium text-zinc-900 dark:text-white">
                            {Number(cand.brand_fit_score).toFixed(1)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-end justify-between gap-3">
                        <p className="text-[11.5px] leading-relaxed text-zinc-600 dark:text-gray-400">
                          {stripChannelIds(cand.reason)}
                        </p>
                        {!isVeto && (
                          <button
                            type="button"
                            onClick={() => onQuickLock(cand.channel_id, cand.channel_title)}
                            className="min-h-9 shrink-0 rounded-md border border-zinc-200 bg-white px-3 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-white/15 dark:bg-[#060913] dark:text-gray-300 dark:hover:bg-gray-700"
                          >
                            Lock
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Tablet / Desktop table (md:+) */}
              <div className="hidden w-full overflow-x-auto overscroll-x-contain md:block">
                <table className="w-full min-w-[780px] table-fixed border-collapse text-left text-[12px]">
                <thead className="bg-zinc-50 text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:bg-[#060913] dark:text-gray-400">
                  <tr className="border-b border-zinc-200 dark:border-white/10">
                    <th className="w-[22%] px-5 py-2.5 text-left">Creator</th>
                    <th className="w-[12%] px-3 py-2.5 text-left">Outcome</th>
                    <th className="w-[10%] px-3 py-2.5 text-right">Rate</th>
                    <th className="w-[10%] px-3 py-2.5 text-right">Forecast</th>
                    <th className="w-[7%] px-3 py-2.5 text-right">Trust</th>
                    <th className="w-[7%] px-3 py-2.5 text-right">Fit</th>
                    <th className="w-[25%] px-4 py-2.5 text-left">Reason</th>
                    <th className="w-[7%] px-4 py-2.5 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/80 dark:divide-white/10">
                  {poolTop.map((cand) => {
                    const isVeto = cand.status === "VETOED";
                    const url = youtubeChannelUrl(cand.channel_id);
                    return (
                      <tr key={cand.channel_id} className="hover:bg-zinc-50 dark:hover:bg-white/[0.04]">
                        <td className="px-5 py-2.5">
                          <div className="truncate font-medium text-zinc-900 dark:text-white">
                            {url ? (
                              <a
                                href={url}
                                target="_blank"
                                rel="noreferrer"
                                className="decoration-zinc-400 underline-offset-2 hover:underline"
                              >
                                {cand.channel_title}
                              </a>
                            ) : (
                              cand.channel_title
                            )}
                          </div>
                          <div className="font-sans text-[10px] text-zinc-500 tabular-nums dark:text-gray-400">
                            {cand.subscriber_tier} · {formatCompact(cand.subscriber_count)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                              isVeto
                                ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                                : cand.status === "NOT_SELECTED_PENALIZED"
                                ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                                : "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-white/15 dark:bg-gray-800/85 dark:text-gray-300"
                            }`}
                          >
                            {candidateStatusLabel(cand.status)}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-sans tabular-nums text-zinc-700 dark:text-gray-300">
                          {formatINR(cand.price_per_post_inr)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-sans font-medium tabular-nums text-zinc-900 dark:text-white">
                          {formatCompact(cand.expected_views)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-sans tabular-nums text-zinc-700 dark:text-gray-300">
                          {Number(cand.trust_score).toFixed(1)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-sans tabular-nums text-zinc-700 dark:text-gray-300">
                          {Number(cand.brand_fit_score).toFixed(1)}
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-zinc-600 dark:text-gray-400">
                          {stripChannelIds(cand.reason)}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          {!isVeto && (
                            <button
                              type="button"
                              onClick={() => onQuickLock(cand.channel_id, cand.channel_title)}
                              className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-white/15 dark:bg-[#060913] dark:text-gray-300 dark:hover:bg-gray-700"
                            >
                              Lock
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
