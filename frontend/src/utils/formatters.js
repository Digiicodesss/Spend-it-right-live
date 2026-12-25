const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const intFormatter = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 0,
});

const NICHE_LABELS = {
  skincare_beauty: "Skincare & Beauty",
  gaming_budget_tech: "Gaming & Tech",
  fitness_nutrition: "Fitness & Nutrition",
  mixed: "Cross-Niche",
};

const BRIEF_LABELS = {
  sunscreen: "Sunscreen",
  gaming_headset: "Gaming Headset",
  protein_snack: "Protein Snack",
};

const CONFLICT_TYPE_LABELS = {
  INTEL_VS_AUDITOR: "Reach vs. Trust Check",
  TREND_VS_INTEL: "Trend vs. Forecast Variance",
  FIT_VS_ACTIVITY: "Brand Fit vs. Activity",
  FIT_VS_ACTIVITY_TRANSPARENCY: "Brand Fit vs. Activity",
};

const CANDIDATE_STATUS_LABELS = {
  VETOED: "Excluded",
  NOT_SELECTED: "Outranked",
  NOT_SELECTED_PENALIZED: "Risk-adjusted",
};

const FORMAT_LABELS = {
  short: "Shorts-led",
  long_form: "Long-form",
  balanced: "Balanced",
  unknown: "Mixed",
};

function titleCaseFallback(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatINR(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  return inrFormatter.format(Math.round(Number(value)));
}

export function formatInt(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  return intFormatter.format(Math.round(Number(value)));
}

export function formatCompact(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  const n = Number(value);
  if (Math.abs(n) >= 1_00_00_000) return `${(n / 1_00_00_000).toFixed(2)}Cr`;
  if (Math.abs(n) >= 1_00_000) return `${(n / 1_00_000).toFixed(1)}L`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function formatPct(value, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  return `${Number(value).toFixed(digits)}%`;
}

export function formatSignedPct(value, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  const n = Number(value);
  return `${n >= 0 ? "+" : ""}${n.toFixed(digits)}%`;
}

export function formatUtcTimestamp(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

export function nicheLabel(niche) {
  return NICHE_LABELS[niche] || titleCaseFallback(niche);
}

export function briefShortLabel(briefId) {
  return BRIEF_LABELS[briefId] || titleCaseFallback(briefId);
}

export function conflictTypeLabel(code) {
  return CONFLICT_TYPE_LABELS[code] || titleCaseFallback(code);
}

export function conflictActionLabel(action = "") {
  const upper = String(action).toUpperCase();
  if (upper.includes("VETO")) return "Excluded";
  if (upper.includes("CAP")) return "Capped at 1 post";
  if (upper.includes("PENALTY") || upper.includes("DISCOUNT")) return "Risk-adjusted";
  return titleCaseFallback(action);
}

export function candidateStatusLabel(status) {
  return CANDIDATE_STATUS_LABELS[status] || titleCaseFallback(status);
}

export function formatLabel(fmt) {
  return FORMAT_LABELS[fmt] || titleCaseFallback(fmt);
}

export function stripChannelIds(text) {
  if (text === null || text === undefined) return "";
  return String(text)
    .replace(/\s*\(UC[A-Za-z0-9_-]{22}\)/g, "")
    .replace(/\bUC[A-Za-z0-9_-]{22}\b/g, "")
    .replace(/\s*\((?:null|undefined|NaN)\)/gi, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/ {2,}/g, " ")
    .trim();
}

export function cleanAuditMessage(text) {
  return stripChannelIds(text)
    .replace(/(\d+(?:\.\d+)?[kKmM+]?)::long_form/g, "$1 long-form")
    .replace(/(\d+(?:\.\d+)?[kKmM+]?)::short/g, "$1 Shorts")
    .replace(/\s*\(IF score=[^)]+\)/g, "")
    .replace(/Transparency warning \(not proof of fraud\):\s*/i, "Transparency note: ")
    .trim();
}

export function formatAuditorFlag(message) {
  const cleaned = cleanAuditMessage(message);
  if (!cleaned) return "";

  const spikeMatch = cleaned.match(/View p95\/median ratio is ([\d.]+)[x×]/i);
  if (spikeMatch) {
    return `Uneven reach: top videos spike ${spikeMatch[1]}× above typical`;
  }

  const recentSpikeMatch = cleaned.match(/Recent max video reached ([\d.]+)[x×]/i);
  if (recentSpikeMatch) {
    return `Recent spike: peak video hit ${recentSpikeMatch[1]}× typical views`;
  }

  const lowLikeMatch = cleaned.match(/Median like\/view ratio \(([\d.]+%)\) is below/i);
  if (lowLikeMatch) {
    return `Like rate below tier peers (${lowLikeMatch[1]})`;
  }

  const highLikeMatch = cleaned.match(/Median like\/view ratio \(([\d.]+%)\) exceeds/i);
  if (highLikeMatch) {
    return `Like rate unusual for tier (${highLikeMatch[1]})`;
  }

  const highCommMatch = cleaned.match(/Median comment\/view ratio \(([\d.]+%)\) exceeds/i);
  if (highCommMatch) {
    return `Comment rate unusual for tier (${highCommMatch[1]})`;
  }

  const lowCommMatch = cleaned.match(/Median comment\/view ratio \(([\d.]+%)\) is below/i);
  if (lowCommMatch) {
    return `Comment rate below tier peers (${lowCommMatch[1]})`;
  }

  const hiddenLikesMatch = cleaned.match(/(\d+(?:\.\d+)?)% of recent uploads hide public like/i);
  if (hiddenLikesMatch) {
    return `Likes hidden on ${hiddenLikesMatch[1]}% of recent posts`;
  }

  const disabledCommsMatch = cleaned.match(/(\d+(?:\.\d+)?)% of recent uploads disable comments/i);
  if (disabledCommsMatch) {
    return `Comments off on ${disabledCommsMatch[1]}% of recent posts`;
  }

  const dormantMatch = cleaned.match(/(\d+)d since last upload/i);
  if (dormantMatch) {
    return `Inactive for ${dormantMatch[1]} days`;
  }

  if (/outlier vs/i.test(cleaned)) {
    return "Engagement profile differs from tier peers";
  }

  return cleaned;
}

export function cleanConflictRationale(text) {
  return cleanAuditMessage(text)
    .replace(/Influencer Intel projects top-35% views/i, "High forecasted reach")
    .replace(/Campaign Auditor flagged/i, "flagged for")
    .replace(/Trend Scout reports high alignment/i, "Strong trend alignment")
    .replace(/Influencer Intel shows unstable forecast/i, "wide forecast variance")
    .replace(/Auditor flagged/i, "flagged for")
    .replace(/uncertainty_ratio=/g, "spread ")
    .replace(/momentum_share=/g, "trend share ")
    .replace(/Trust Score /g, "trust ")
    .replace(/penalized objective/i, "reduced ranking score")
    .replace(/discounted downside/i, "applied downside discount");
}

export function formatAgentSummary(raw = "", agent = "") {
  const s = String(raw || "");
  if (agent === "trend") {
    const score = s.match(/trend_score=([\d.]+)/);
    const share = s.match(/momentum_share=([\d.]+)/);
    const parts = [];
    if (score) parts.push(`Score ${Number(score[1]).toFixed(1)}`);
    if (share) parts.push(`${Math.round(Number(share[1]) * 100)}% rising topics`);
    return parts.join(" · ") || stripChannelIds(s);
  }
  if (agent === "forecast") {
    const views = s.match(/expected_views=([\d,]+)/);
    const spread = s.match(/uncertainty_ratio=([\d.]+)/);
    const parts = [];
    if (views) parts.push(`${views[1]} views`);
    if (spread) parts.push(`${Number(spread[1]).toFixed(1)}× range`);
    return parts.join(" · ") || stripChannelIds(s);
  }
  if (agent === "audit") {
    const trust = s.match(/trust_score=([\d.]+)/);
    const fit = s.match(/brand_fit=([\d.]+)/);
    const dormant = /dormant=True/i.test(s);
    const hidLikes = s.match(/hidden_likes=([\d.]+%)/);
    const disComms = s.match(/disabled_comments=([\d.]+%)/);
    const parts = [];
    if (trust) parts.push(`Trust ${Number(trust[1]).toFixed(1)}`);
    if (fit) parts.push(`Fit ${Number(fit[1]).toFixed(1)}`);
    if (dormant) parts.push("Dormant");
    if (hidLikes && hidLikes[1] !== "0%") parts.push(`${hidLikes[1]} hidden likes`);
    if (disComms && disComms[1] !== "0%") parts.push(`${disComms[1]} comments off`);
    return parts.join(" · ") || stripChannelIds(s);
  }
  return stripChannelIds(s);
}

export function youtubeChannelUrl(channelId) {
  if (typeof channelId !== "string") return null;
  const trimmed = channelId.trim();
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(trimmed)) return null;
  return `https://www.youtube.com/channel/${trimmed}`;
}

export function parseCreatorLabelWithId(raw) {
  if (raw === null || raw === undefined) return { name: "", channelId: null };
  const str = String(raw).trim();
  const match = str.match(/^(.*?)\s*\((UC[A-Za-z0-9_-]{22})\)\s*$/);
  if (match) {
    return { name: match[1].trim(), channelId: match[2] };
  }
  return { name: stripChannelIds(str), channelId: null };
}

export function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadPlanCsv(plan, filename) {
  const rows = plan?.selected_creators || [];
  const headers = [
    "Channel ID",
    "Creator",
    "Handle",
    "Category",
    "Subscriber Tier",
    "Subscribers",
    "Posts Allocated",
    "Rate per Post (INR)",
    "Total Cost (INR)",
    "Budget Share (%)",
    "Trust Score",
    "Brand Fit Score",
    "Trend Score",
    "Low Views (Total)",
    "Expected Views (Total)",
    "High Views (Total)",
    "Expected Engagement (Total)",
    "Format",
  ];
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((c) =>
      [
        c.channel_id,
        c.channel_title,
        c.handle || "",
        nicheLabel(c.niche),
        c.subscriber_tier,
        c.subscriber_count,
        c.posts_allocated,
        c.price_per_post_inr,
        c.total_cost_inr,
        c.budget_share_pct,
        c.scores?.trust_score ?? "",
        c.scores?.brand_fit_score ?? "",
        c.scores?.trend_alignment_score ?? "",
        c.forecast_total?.low_views ?? "",
        c.forecast_total?.expected_views ?? "",
        c.forecast_total?.high_views ?? "",
        c.forecast_total?.expected_engagement ?? "",
        formatLabel(c.dominant_format),
      ]
        .map(escapeCsvCell)
        .join(",")
    ),
  ];

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
