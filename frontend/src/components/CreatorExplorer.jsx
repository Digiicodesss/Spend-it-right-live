import { memo, useEffect, useMemo, useState } from "react";
import { AlertCircle, Ban, ChevronDown, ChevronUp, Lock, RotateCcw, Search, Unlock } from "lucide-react";
import { formatCompact, formatINR, nicheLabel, youtubeChannelUrl } from "../utils/formatters";

const PAGE_SIZE = 40;

const NICHES = [
  { value: "", label: "All Categories" },
  { value: "skincare_beauty", label: "Skincare & Beauty" },
  { value: "gaming_budget_tech", label: "Gaming & Tech" },
  { value: "fitness_nutrition", label: "Fitness & Nutrition" },
];

const TIERS = ["", "<10k", "10k-50k", "50k-200k", "200k-1M", "1M+"];

const SORTABLE_COLUMNS = [
  { key: "subscriber_count", label: "Subscribers", width: "w-[11%]" },
  { key: "price_per_post_inr", label: "Rate / Post", width: "w-[11%]" },
  { key: "expected_views", label: "Forecast", width: "w-[10%]" },
  { key: "trust_score", label: "Trust", width: "w-[6%]" },
  { key: "fetched_post_count", label: "Posts", width: "w-[5%]" },
];

function trustTextClass(score) {
  if (score !== null && score < 55) return "text-rose-700 dark:text-rose-400";
  if (score !== null && score < 75) return "text-amber-700 dark:text-amber-400";
  return "text-zinc-900 dark:text-white";
}

const CreatorCard = memo(function CreatorCard({
  creator: c,
  isLocked,
  isExcluded,
  onLock,
  onExclude,
}) {
  const handleText = c.handle || "";
  const countryText = c.country && c.country !== "UNSPECIFIED" ? c.country : "";
  const subtitle = [handleText, countryText].filter(Boolean).join(" · ");
  const channelUrl = youtubeChannelUrl(c.channel_id);

  return (
    <div className="space-y-2.5 p-4">
      {/* Row 1: Full creator name, handle, tier badge, and always-visible actions */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {channelUrl ? (
              <a
                href={channelUrl}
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
            <span className="shrink-0 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-zinc-600 tabular-nums dark:border-white/15 dark:bg-gray-800/85 dark:text-gray-300">
              {c.subscriber_tier}
            </span>
          </div>
          {subtitle && (
            <div className="mt-0.5 break-all font-mono text-[10.5px] text-zinc-500 dark:text-gray-400">
              {subtitle}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onLock(c.channel_id, c.channel_title)}
            title={isLocked ? "Unpin creator from plan" : "Pin creator to plan"}
            aria-label={
              isLocked
                ? `Unpin ${c.channel_title} from plan`
                : `Pin ${c.channel_title} to plan`
            }
            className={`flex h-9 w-9 items-center justify-center rounded-md border transition ${
              isLocked
                ? "border-teal-300 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-500/15 dark:text-teal-400"
                : "border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900 dark:border-white/10 dark:bg-black/60 dark:hover:bg-gray-700 dark:hover:text-white"
            }`}
          >
            {isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => onExclude(c.channel_id, c.channel_title)}
            title="Exclude creator from plan"
            aria-label={`Exclude ${c.channel_title} from plan`}
            className={`flex h-9 w-9 items-center justify-center rounded-md border transition ${
              isExcluded
                ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-400"
                : "border-zinc-200 bg-white text-zinc-500 hover:bg-rose-50 hover:text-rose-600 dark:border-white/10 dark:bg-black/60 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
            }`}
          >
            <Ban className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Row 2: Full untruncated Category + Subscribers */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <span className="font-medium text-zinc-600 dark:text-gray-300">
          {nicheLabel(c.niche)}
        </span>
        <span className="font-sans font-semibold text-zinc-900 tabular-nums dark:text-white">
          {formatCompact(c.subscriber_count)}{" "}
          <span className="font-normal text-zinc-500 dark:text-gray-400">subs</span>
        </span>
      </div>

      {/* Row 3: 4-column metric grid (all exact fields from /api/creators) */}
      <div className="grid grid-cols-4 divide-x divide-zinc-200/80 rounded-md border border-zinc-100 bg-zinc-50/70 py-2 text-center font-sans tabular-nums dark:divide-white/10 dark:border-white/10 dark:bg-white/[0.03]">
        <div className="px-1">
          <div className="text-[9.5px] uppercase tracking-wider text-zinc-500 dark:text-gray-400">
            Forecast
          </div>
          <div className="mt-0.5 text-[12px] font-medium text-zinc-900 dark:text-white">
            {c.expected_views !== null ? formatCompact(c.expected_views) : "—"}
          </div>
        </div>
        <div className="px-1">
          <div className="text-[9.5px] uppercase tracking-wider text-zinc-500 dark:text-gray-400">
            Trust
          </div>
          <div className={`mt-0.5 text-[12px] font-semibold ${trustTextClass(c.trust_score)}`}>
            {c.trust_score !== null ? c.trust_score.toFixed(1) : "—"}
          </div>
        </div>
        <div className="px-1">
          <div className="text-[9.5px] uppercase tracking-wider text-zinc-500 dark:text-gray-400">
            Rate
          </div>
          <div className="mt-0.5 text-[12px] font-medium text-zinc-800 dark:text-gray-200">
            {formatCompact(c.price_per_post_inr)}
          </div>
        </div>
        <div className="px-1">
          <div className="text-[9.5px] uppercase tracking-wider text-zinc-500 dark:text-gray-400">
            Posts
          </div>
          <div className="mt-0.5 text-[12px] font-medium text-zinc-700 dark:text-gray-300">
            {c.fetched_post_count}
          </div>
        </div>
      </div>

      {/* Transparency flag note when applicable */}
      {(Number(c.hidden_likes_rate || 0) > 0.4 || Number(c.disabled_comments_rate || 0) > 0.4) && (
        <div className="font-sans text-[11px] leading-snug text-amber-700 tabular-nums dark:text-amber-400">
          {Number(c.hidden_likes_rate || 0) > 0.4
            ? `Likes hidden on ${Math.round(Number(c.hidden_likes_rate) * 100)}% of recent posts`
            : `Comments off on ${Math.round(Number(c.disabled_comments_rate) * 100)}% of recent posts`}
        </div>
      )}
    </div>
  );
});

const CreatorRow = memo(function CreatorRow({
  creator: c,
  isLocked,
  isExcluded,
  onLock,
  onExclude,
}) {
  const handleText = c.handle || "";
  const countryText = c.country && c.country !== "UNSPECIFIED" ? c.country : "";
  const subtitle = [handleText, countryText].filter(Boolean).join(" · ");
  const channelUrl = youtubeChannelUrl(c.channel_id);

  return (
    <tr className="transition-colors hover:bg-zinc-50 dark:hover:bg-white/[0.04]">
      <td className="px-4 py-3 text-left">
        <div className="truncate font-medium text-zinc-900 dark:text-white">
          {channelUrl ? (
            <a
              href={channelUrl}
              target="_blank"
              rel="noreferrer"
              className="decoration-zinc-400 underline-offset-2 hover:underline"
            >
              {c.channel_title}
            </a>
          ) : (
            c.channel_title
          )}
        </div>
        {subtitle && (
          <div className="truncate font-mono text-[10px] text-zinc-500 dark:text-gray-400">
            {subtitle}
          </div>
        )}
      </td>
      <td className="px-4 py-3 text-left text-zinc-600 dark:text-gray-400">
        {nicheLabel(c.niche)}
      </td>
      <td className="px-4 py-3 text-left font-sans text-[11px] text-zinc-600 tabular-nums dark:text-gray-400">
        {c.subscriber_tier}
      </td>
      <td className="px-4 py-3 text-right font-sans font-medium text-zinc-900 tabular-nums dark:text-white">
        {formatCompact(c.subscriber_count)}
      </td>
      <td className="px-4 py-3 text-right font-sans text-zinc-700 tabular-nums dark:text-gray-300">
        {formatINR(c.price_per_post_inr)}
      </td>
      <td className="px-4 py-3 text-right font-sans text-zinc-700 tabular-nums dark:text-gray-300">
        {c.expected_views !== null ? formatCompact(c.expected_views) : "—"}
      </td>
      <td className={`px-4 py-3 text-right font-sans font-medium tabular-nums ${trustTextClass(c.trust_score)}`}>
        {c.trust_score !== null ? c.trust_score.toFixed(1) : "—"}
      </td>
      <td className="px-4 py-3 text-right font-sans text-zinc-500 tabular-nums dark:text-gray-400">
        {c.fetched_post_count}
      </td>
      <td className="px-4 py-3 text-center">
        <div className="inline-flex items-center justify-center gap-1">
          <button
            type="button"
            onClick={() => onLock(c.channel_id, c.channel_title)}
            title={isLocked ? "Unpin creator from plan" : "Pin creator to plan"}
            aria-label={
              isLocked
                ? `Unpin ${c.channel_title} from plan`
                : `Pin ${c.channel_title} to plan`
            }
            className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
              isLocked
                ? "bg-teal-50 text-teal-700 opacity-100 dark:bg-teal-500/15 dark:text-teal-400"
                : "text-zinc-400 opacity-100 hover:bg-zinc-100 hover:text-zinc-800 lg:opacity-75 lg:hover:opacity-100 dark:hover:bg-gray-700 dark:hover:text-white"
            }`}
          >
            {isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => onExclude(c.channel_id, c.channel_title)}
            title="Exclude creator from plan"
            aria-label={`Exclude ${c.channel_title} from plan`}
            className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
              isExcluded
                ? "bg-rose-50 text-rose-700 opacity-100 dark:bg-rose-950/60 dark:text-rose-400"
                : "text-zinc-400 opacity-100 hover:bg-rose-50 hover:text-rose-600 lg:opacity-75 lg:hover:opacity-100 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
            }`}
          >
            <Ban className="h-3.5 w-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
});

function SkeletonCards() {
  return Array.from({ length: 5 }, (_, idx) => (
    <div key={`sk-card-${idx}`} aria-hidden="true" className="space-y-2.5 p-4">
      <div className="flex justify-between">
        <div className="space-y-1.5">
          <div className="h-4 w-36 animate-pulse rounded bg-zinc-200/80 dark:bg-gray-800/85" />
          <div className="h-3 w-24 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85/70" />
        </div>
        <div className="flex gap-1">
          <div className="h-9 w-9 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85" />
          <div className="h-9 w-9 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85" />
        </div>
      </div>
      <div className="h-12 w-full animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85/70" />
    </div>
  ));
}

function SkeletonRows() {
  return Array.from({ length: 6 }, (_, idx) => (
    <tr key={`skeleton-${idx}`} aria-hidden="true">
      <td className="px-4 py-3">
        <div className="h-3.5 w-40 animate-pulse rounded bg-zinc-200/80 dark:bg-gray-800/85" />
        <div className="mt-1.5 h-2.5 w-24 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85/70" />
      </td>
      <td className="px-4 py-3">
        <div className="h-3 w-24 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85" />
      </td>
      <td className="px-4 py-3">
        <div className="h-3 w-12 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85" />
      </td>
      <td className="px-4 py-3">
        <div className="ml-auto h-3 w-14 animate-pulse rounded bg-zinc-200/70 dark:bg-gray-800/85" />
      </td>
      <td className="px-4 py-3">
        <div className="ml-auto h-3 w-16 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85" />
      </td>
      <td className="px-4 py-3">
        <div className="ml-auto h-3 w-12 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85" />
      </td>
      <td className="px-4 py-3">
        <div className="ml-auto h-3 w-8 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85" />
      </td>
      <td className="px-4 py-3">
        <div className="ml-auto h-3 w-8 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85" />
      </td>
      <td className="px-4 py-3">
        <div className="mx-auto h-6 w-14 animate-pulse rounded bg-zinc-100 dark:bg-gray-800/85" />
      </td>
    </tr>
  ));
}

export default function CreatorExplorer({
  creators = [],
  isLoading = false,
  isLoaded = false,
  error = null,
  onRetry,
  lockedIds = [],
  excludedIds = [],
  onLockFromExplorer,
  onExcludeFromExplorer,
}) {
  const [niche, setNiche] = useState("");
  const [tier, setTier] = useState("");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState("subscriber_count");
  const [sortDir, setSortDir] = useState("desc");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  // Reset pagination back to 40 rows whenever filters or sort change.
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [niche, tier, search, sortKey, sortDir]);

  const lockedSet = useMemo(() => new Set(lockedIds), [lockedIds]);
  const excludedSet = useMemo(() => new Set(excludedIds), [excludedIds]);

  const filteredAndSortedCreators = useMemo(() => {
    const q = search.trim().toLowerCase();
    const mult = sortDir === "desc" ? -1 : 1;

    const filtered = creators.filter((c) => {
      if (niche && c.niche !== niche) return false;
      if (tier && c.subscriber_tier !== tier) return false;
      if (q) {
        const titleHit = String(c.channel_title || "").toLowerCase().includes(q);
        const handleHit = String(c.handle || "").toLowerCase().includes(q);
        if (!titleHit && !handleHit) return false;
      }
      return true;
    });

    return filtered.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const aMissing = av === null || av === undefined || Number.isNaN(Number(av));
      const bMissing = bv === null || bv === undefined || Number.isNaN(Number(bv));
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;
      return (Number(av) - Number(bv)) * mult;
    });
  }, [creators, niche, tier, search, sortKey, sortDir]);

  const visibleCreators = useMemo(
    () => filteredAndSortedCreators.slice(0, visibleLimit),
    [filteredAndSortedCreators, visibleLimit]
  );

  const handleSort = (key) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const showInitialSkeleton = !error && (!isLoaded || (isLoading && creators.length === 0));
  const showEmptyFilterState =
    !isLoading &&
    !error &&
    isLoaded &&
    creators.length > 0 &&
    filteredAndSortedCreators.length === 0;
  const hasMore = visibleCreators.length < filteredAndSortedCreators.length;

  return (
    <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white transition-colors duration-150 dark:border-white/10 dark:bg-[#060913]">
      {/* Non-overlapping filter bar */}
      <div className="flex flex-col gap-3 border-b border-zinc-200 px-4 py-3.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between dark:border-white/10">
        <div>
          <h2 className="text-[14px] font-semibold tracking-tight text-zinc-900 dark:text-white">
            Creators
            {isLoaded && !error && (
              <span className="ml-1.5 font-sans text-[12px] font-normal text-zinc-500 tabular-nums dark:text-gray-400">
                {filteredAndSortedCreators.length}
              </span>
            )}
          </h2>
          <p className="text-[12px] text-zinc-500 dark:text-gray-400">
            Search the catalog and pin or exclude channels into the active plan.
          </p>
        </div>

        <div className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center lg:w-auto">
          <div className="relative w-full sm:flex-1 lg:w-56 lg:flex-none">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or @handle…"
              className="h-9 w-full rounded-md border border-zinc-200 bg-white pl-8 pr-3 text-base text-zinc-900 caret-zinc-900 placeholder:text-zinc-400 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600/20 sm:h-8 sm:text-sm dark:border-white/10 dark:bg-black/60 dark:text-white dark:caret-white dark:placeholder:text-gray-500 dark:focus:border-teal-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex">
            <div className="relative sm:flex-none">
              <select
                value={niche}
                onChange={(e) => setNiche(e.target.value)}
                aria-label="Filter by category"
                className="h-9 w-full appearance-none rounded-md border border-zinc-200 bg-white pl-3 pr-8 text-base text-zinc-900 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600/20 sm:h-8 sm:w-44 sm:text-sm dark:border-white/10 dark:bg-black/60 dark:text-white dark:focus:border-teal-500"
              >
                {NICHES.map((n) => (
                  <option key={n.value} value={n.value}>
                    {n.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            </div>

            <div className="relative sm:w-32 sm:shrink-0">
              <select
                value={tier}
                onChange={(e) => setTier(e.target.value)}
                aria-label="Filter by subscriber tier"
                className="h-9 w-full appearance-none rounded-md border border-zinc-200 bg-white pl-3 pr-8 text-base text-zinc-900 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600/20 sm:h-8 sm:text-sm dark:border-white/10 dark:bg-black/60 dark:text-white dark:focus:border-teal-500"
              >
                {TIERS.map((t) => (
                  <option key={t} value={t}>
                    {t || "All Tiers"}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            </div>
          </div>

          {/* Mobile sort control (desktop uses clickable column headers) */}
          <div className="relative md:hidden">
            <select
              value={`${sortKey}:${sortDir}`}
              onChange={(e) => {
                const [k, d] = e.target.value.split(":");
                setSortKey(k);
                setSortDir(d);
              }}
              aria-label="Sort creators"
              className="h-9 w-full appearance-none rounded-md border border-zinc-200 bg-white pl-3 pr-8 text-base text-zinc-900 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600/20 dark:border-white/10 dark:bg-black/60 dark:text-white dark:focus:border-teal-500"
            >
              <option value="subscriber_count:desc">Sort: Subscribers (High → Low)</option>
              <option value="expected_views:desc">Sort: Forecast Views (High → Low)</option>
              <option value="trust_score:desc">Sort: Trust Score (High → Low)</option>
              <option value="price_per_post_inr:asc">Sort: Rate / Post (Low → High)</option>
              <option value="price_per_post_inr:desc">Sort: Rate / Post (High → Low)</option>
              <option value="fetched_post_count:desc">Sort: Posts (Most first)</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          </div>
        </div>
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-900 sm:px-5 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{error}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-[#060913] dark:text-rose-300 dark:hover:bg-rose-950"
            >
              <RotateCcw className="h-3 w-3" />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Mobile stacked cards (< md) — zero horizontal scrolling */}
      <div className="divide-y divide-zinc-200 md:hidden dark:divide-white/10">
        {showInitialSkeleton ? (
          <SkeletonCards />
        ) : (
          visibleCreators.map((c) => (
            <CreatorCard
              key={c.channel_id}
              creator={c}
              isLocked={lockedSet.has(c.channel_id)}
              isExcluded={excludedSet.has(c.channel_id)}
              onLock={onLockFromExplorer}
              onExclude={onExcludeFromExplorer}
            />
          ))
        )}

        {showEmptyFilterState && (
          <div className="px-4 py-10 text-center text-[12px] text-zinc-500 dark:text-gray-400">
            No creators match the current filters.
          </div>
        )}
      </div>

      {/* Tablet / Desktop sticky table (md:+) */}
      <div className="hidden max-h-[calc(100dvh-260px)] overflow-auto overscroll-x-contain md:block">
        <table className="w-full min-w-[780px] table-fixed border-collapse text-left text-[12px]">
          <thead className="sticky top-0 z-10 bg-zinc-50 text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:bg-[#060913] dark:text-gray-400">
            <tr className="border-b border-zinc-200 dark:border-white/10">
              <th className="w-[27%] px-4 py-2.5 text-left">Creator</th>
              <th className="w-[15%] px-4 py-2.5 text-left">Category</th>
              <th className="w-[8%] px-4 py-2.5 text-left">Tier</th>
              {SORTABLE_COLUMNS.map((col) => {
                const active = sortKey === col.key;
                const Icon = sortDir === "asc" ? ChevronUp : ChevronDown;
                return (
                  <th key={col.key} className={`${col.width} px-4 py-2.5 text-right`}>
                    <button
                      type="button"
                      onClick={() => handleSort(col.key)}
                      className={`inline-flex items-center justify-end gap-1 uppercase tracking-wider transition ${
                        active
                          ? "text-zinc-900 dark:text-white"
                          : "text-zinc-500 hover:text-zinc-800 dark:text-gray-400 dark:hover:text-white"
                      }`}
                    >
                      <span>{col.label}</span>
                      <Icon
                        className={`h-3 w-3 shrink-0 ${
                          active ? "opacity-100 text-teal-700 dark:text-teal-400" : "opacity-30"
                        }`}
                      />
                    </button>
                  </th>
                );
              })}
              <th className="w-[7%] px-4 py-2.5 text-center">Actions</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-zinc-200/80 dark:divide-white/10">
            {showInitialSkeleton ? (
              <SkeletonRows />
            ) : (
              visibleCreators.map((c) => (
                <CreatorRow
                  key={c.channel_id}
                  creator={c}
                  isLocked={lockedSet.has(c.channel_id)}
                  isExcluded={excludedSet.has(c.channel_id)}
                  onLock={onLockFromExplorer}
                  onExclude={onExcludeFromExplorer}
                />
              ))
            )}

            {showEmptyFilterState && (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-[12px] text-zinc-500 dark:text-gray-400">
                  No creators match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Crisp pagination footer */}
      {isLoaded && !error && filteredAndSortedCreators.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50/70 px-4 py-2.5 text-[11.5px] text-zinc-600 tabular-nums sm:px-5 dark:border-white/10 dark:bg-white/[0.03] dark:text-gray-400">
          <span>
            Showing{" "}
            <span className="font-medium text-zinc-900 dark:text-white">
              {visibleCreators.length}
            </span>{" "}
            of{" "}
            <span className="font-medium text-zinc-900 dark:text-white">
              {filteredAndSortedCreators.length}
            </span>
          </span>
          {hasMore && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                className="min-h-8 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-50 dark:border-white/10 dark:bg-[#060913] dark:text-gray-300 dark:hover:bg-gray-700"
              >
                Show {Math.min(PAGE_SIZE, filteredAndSortedCreators.length - visibleCreators.length)} more
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(filteredAndSortedCreators.length)}
                className="min-h-8 rounded-md px-2 py-1 text-[11px] font-medium text-teal-700 transition hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-500/10"
              >
                Show all
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
