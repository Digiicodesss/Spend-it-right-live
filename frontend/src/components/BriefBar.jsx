import { memo, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Loader2 } from "lucide-react";
import { formatINR, formatLabel, nicheLabel } from "../utils/formatters";

const PRESET_BUTTONS = [
  { id: "sunscreen", label: "Sunscreen", shortLabel: "Sunscreen" },
  { id: "gaming_headset", label: "Gaming Headset", shortLabel: "Gaming" },
  { id: "protein_snack", label: "Protein Snack", shortLabel: "Protein" },
];

const BUDGET_CHIPS = [
  { value: 500_000, label: "₹5L" },
  { value: 1_000_000, label: "₹10L" },
  { value: 2_000_000, label: "₹20L" },
];

function BriefBar({
  activePreset,
  activeCustomText,
  activeBudget,
  onSelectPreset,
  onGenerate,
  loading,
  parsedBrief,
}) {
  // Strictly local draft state so typing NEVER re-renders App or heavy siblings.
  const [expanded, setExpanded] = useState(false);
  const [draftText, setDraftText] = useState(activeCustomText || "");
  const [draftBudget, setDraftBudget] = useState(activeBudget || 1_000_000);
  const [validationError, setValidationError] = useState(null);

  useEffect(() => {
    setDraftText(activeCustomText || "");
  }, [activeCustomText]);

  useEffect(() => {
    setDraftBudget(activeBudget || 1_000_000);
  }, [activeBudget]);

  const trimmedDraft = draftText.trim();
  const trimmedActive = (activeCustomText || "").trim();
  const isDirty =
    trimmedDraft !== trimmedActive || Number(draftBudget) !== Number(activeBudget);

  const handleBudgetInput = (e) => {
    const digits = e.target.value.replace(/[^\d]/g, "");
    setDraftBudget(digits ? parseInt(digits, 10) : 0);
    setValidationError(null);
  };

  const handleSubmitGenerate = () => {
    const numericBudget = Number(draftBudget) || 0;
    if (numericBudget < 5_000) {
      setValidationError("Enter a budget of at least ₹5,000.");
      return;
    }
    if (expanded && !trimmedDraft && !trimmedActive) {
      setValidationError("Describe your custom brief, or select a preset pill above.");
      return;
    }
    setValidationError(null);
    onGenerate({
      text: trimmedDraft,
      bud: numericBudget,
    });
  };

  const handlePresetClick = (presetId) => {
    setExpanded(false);
    setDraftText("");
    setValidationError(null);
    onSelectPreset(presetId, Number(draftBudget) >= 5_000 ? Number(draftBudget) : 1_000_000);
  };

  const handleBudgetChipClick = (chipValue) => {
    setDraftBudget(chipValue);
    setValidationError(null);
    onGenerate({
      text: trimmedDraft,
      bud: chipValue,
    });
  };

  const showKeywords =
    parsedBrief && parsedBrief.parser_source !== "preset" && (parsedBrief.keywords || []).length > 0;

  return (
    <section className="rounded-xl border border-zinc-200 bg-white px-3.5 py-3 transition-colors duration-150 sm:px-4 dark:border-white/10 dark:bg-white/[0.03] dark:backdrop-blur-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Brief selector strip (single row on phones & desktop) */}
        <div className="w-full sm:w-auto">
          <div className="grid grid-cols-4 gap-1 rounded-xl border border-zinc-200 bg-zinc-50 p-1.5 sm:inline-flex sm:w-auto sm:flex-nowrap sm:items-center dark:border-white/10 dark:bg-white/[0.03] dark:backdrop-blur-sm">
            {PRESET_BUTTONS.map((p) => {
              const active = activePreset === p.id && !trimmedActive && !expanded;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={loading}
                  onClick={() => handlePresetClick(p.id)}
                  className={`rounded-lg px-1 py-2 text-center text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 sm:shrink-0 sm:px-3.5 sm:py-1.5 sm:text-[12.5px] ${
                    active
                      ? "border border-zinc-200 bg-white text-zinc-900 shadow-sm dark:border-white/15 dark:bg-gray-800 dark:text-white"
                      : "border border-transparent text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-gray-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
                  }`}
                >
                  <span className="sm:hidden">{p.shortLabel}</span>
                  <span className="hidden sm:inline">{p.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => {
                setExpanded((v) => !v);
                setValidationError(null);
              }}
              className={`group inline-flex items-center justify-center gap-1 rounded-lg px-1 py-2 text-center text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 sm:shrink-0 sm:px-3.5 sm:py-1.5 sm:text-[12.5px] ${
                expanded || trimmedActive
                  ? "border border-zinc-200 bg-white text-zinc-900 shadow-sm dark:border-white/15 dark:bg-gray-800 dark:text-white"
                  : "border border-transparent text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-gray-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
              }`}
            >
              <span className="sm:hidden">Custom</span>
              <span className="hidden sm:inline">Custom Brief</span>
              <span className="hidden text-zinc-400 transition-colors group-hover:text-zinc-900 sm:inline-flex dark:text-gray-400 dark:group-hover:text-white">
                {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </span>
            </button>
          </div>
        </div>

        {/* Budget chips + input + primary CTA */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex h-9 items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-1 sm:h-9 dark:border-white/10 dark:bg-white/[0.03]"
            aria-label="Quick budget presets"
          >
            {BUDGET_CHIPS.map((chip) => {
              const active = Number(draftBudget) === chip.value;
              return (
                <button
                  key={chip.value}
                  type="button"
                  disabled={loading}
                  onClick={() => handleBudgetChipClick(chip.value)}
                  className={`rounded-md px-2.5 py-1 font-sans text-[11.5px] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 ${
                    active
                      ? "border border-zinc-200 bg-white text-zinc-900 shadow-sm dark:border-white/15 dark:bg-gray-800/90 dark:text-white"
                      : "border border-transparent text-zinc-600 hover:text-zinc-900 dark:text-gray-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          <label className="flex h-9 flex-1 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-[12px] focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/30 sm:flex-none dark:border-white/15 dark:bg-black/60">
            <span className="shrink-0 text-zinc-500 dark:text-gray-400">Budget</span>
            <span className="ml-0.5 flex items-center gap-0.5 font-sans tabular-nums">
              <span className="text-zinc-400 dark:text-gray-400">₹</span>
              <input
                type="text"
                inputMode="numeric"
                value={draftBudget ? draftBudget.toLocaleString("en-IN") : ""}
                onChange={handleBudgetInput}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSubmitGenerate();
                  }
                }}
                className="w-[88px] bg-transparent font-sans text-base font-medium text-zinc-900 caret-zinc-900 tabular-nums outline-none sm:w-[82px] sm:text-sm dark:text-white dark:caret-white"
                aria-label="Campaign budget in INR"
              />
            </span>
          </label>

          <button
            type="button"
            disabled={loading}
            onClick={handleSubmitGenerate}
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-md bg-zinc-900 px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 disabled:opacity-60 sm:h-9 sm:w-auto sm:text-[12.5px] dark:bg-white dark:text-gray-900 dark:hover:bg-gray-100"
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {loading ? "Generating…" : "Generate Plan"}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="animate-panel-expand mt-3 border-t border-zinc-100 pt-3 dark:border-white/10">
          <textarea
            rows={2}
            value={draftText}
            onChange={(e) => {
              setDraftText(e.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder="Describe the product, target audience, price point, and tone…"
            aria-label="Custom campaign brief"
            className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-base text-zinc-900 caret-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 sm:text-sm dark:border-white/15 dark:bg-black/60 dark:text-white dark:caret-white dark:placeholder:text-gray-500"
          />
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-gray-400">
            <span className="tabular-nums">
              Per-creator cap (35%):{" "}
              <span className="font-sans font-medium text-zinc-800 tabular-nums dark:text-gray-200">
                {formatINR(Math.round((draftBudget || 0) * 0.35))}
              </span>
            </span>
            <div className="flex items-center gap-3">
              {isDirty && !loading && (
                <span className="font-medium text-blue-600 dark:text-blue-400">
                  Changes ready — click Generate Plan
                </span>
              )}
              {draftText.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftText("");
                    setValidationError(null);
                  }}
                  className="font-medium text-zinc-600 hover:text-zinc-900 dark:text-gray-300 dark:hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {!expanded && isDirty && !loading && (
        <div className="mt-2 text-[11px] font-medium text-blue-600 dark:text-blue-400">
          Changes ready — click Generate Plan
        </div>
      )}

      {validationError && (
        <div className="mt-2 text-[11.5px] font-medium text-rose-600 dark:text-rose-400">
          {validationError}
        </div>
      )}

      {showKeywords && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-2.5 text-[11px] text-zinc-500 dark:border-white/10 dark:text-gray-400">
          <span className="font-medium text-zinc-700 dark:text-white">
            {nicheLabel(parsedBrief.primary_niche)}
          </span>
          <span className="text-zinc-300 dark:text-gray-600">·</span>
          <span>{formatLabel(parsedBrief.format_hint)}</span>
          {parsedBrief.keywords.slice(0, 6).map((kw) => (
            <span
              key={kw}
              className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-gray-300"
            >
              {kw}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

export default memo(BriefBar);
