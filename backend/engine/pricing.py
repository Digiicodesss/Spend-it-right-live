"""Canonical Phase 1 pricing tier mapping re-exported for Phase 2 engine & FastAPI.

Tiers (matching creators.parquet):
  - <10k     : ₹5,000
  - 10k-50k  : ₹20,000
  - 50k-200k : ₹60,000
  - 200k-1M  : ₹1,50,000
  - 1M+      : ₹3,00,000
"""

from __future__ import annotations

import pandas as pd

try:
    from data_pipeline.pricing import (
        MEGA_THRESHOLD_SUBSCRIBERS,
        PRICING_TIERS,
        TIER_ORDER,
        PricingTier,
        format_inr,
        get_price_per_post_inr,
        get_pricing_tier,
        get_tier_label,
    )
except ImportError:
    from backend.data_pipeline.pricing import (
        MEGA_THRESHOLD_SUBSCRIBERS,
        PRICING_TIERS,
        TIER_ORDER,
        PricingTier,
        format_inr,
        get_price_per_post_inr,
        get_pricing_tier,
        get_tier_label,
    )


def is_mega_creator(subscriber_count: int) -> bool:
    """Return True if creator has >= 10,00,000 (1M) subscribers."""
    return int(subscriber_count) >= MEGA_THRESHOLD_SUBSCRIBERS


def verify_creator_prices(creators_df: pd.DataFrame) -> dict[str, object]:
    """Sanity-check computed prices & tiers against creators.parquet across all rows."""
    subs = creators_df["subscriber_count"].astype(int)
    computed_prices = subs.map(get_price_per_post_inr)
    computed_tiers = subs.map(get_tier_label)

    price_mismatches = int((computed_prices != creators_df["price_per_post_inr"].astype(int)).sum())
    tier_mismatches = int((computed_tiers != creators_df["subscriber_tier"]).sum())
    ok = (price_mismatches == 0) and (tier_mismatches == 0)
    if not ok:
        raise ValueError(
            f"Pricing mismatch detected against creators.parquet: "
            f"price_mismatches={price_mismatches}, tier_mismatches={tier_mismatches}"
        )
    return {
        "ok": ok,
        "rows_checked": int(len(creators_df)),
        "price_mismatches": price_mismatches,
        "tier_mismatches": tier_mismatches,
        "mega_creator_count": int(subs.map(is_mega_creator).sum()),
    }


__all__ = [
    "MEGA_THRESHOLD_SUBSCRIBERS",
    "PRICING_TIERS",
    "TIER_ORDER",
    "PricingTier",
    "format_inr",
    "get_price_per_post_inr",
    "get_pricing_tier",
    "get_tier_label",
    "is_mega_creator",
    "verify_creator_prices",
]
