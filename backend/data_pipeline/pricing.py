"""Canonical subscriber tier and INR per-post pricing rules for Spend It Right.

Hard constraints (see AGENTS.md):
- Price per post scales from ₹5,000 (<10,000 followers) to ₹3,00,000 (>=10,00,000 followers).
- Total budget <= ₹10,00,000.
- At most 2 creators with >= 10,00,000 followers.
- At most 35% of total budget (₹3,50,000) on any single creator.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class PricingTier:
    tier_label: str
    min_subscribers: int
    max_subscribers: int | None  # Exclusive upper bound; None means unbounded.
    price_per_post_inr: int
    is_mega: bool


PRICING_TIERS: tuple[PricingTier, ...] = (
    PricingTier("<10k", 0, 10_000, 5_000, False),
    PricingTier("10k-50k", 10_000, 50_000, 20_000, False),
    PricingTier("50k-200k", 50_000, 200_000, 60_000, False),
    PricingTier("200k-1M", 200_000, 1_000_000, 150_000, False),
    PricingTier("1M+", 1_000_000, None, 300_000, True),
)

TIER_ORDER: tuple[str, ...] = tuple(tier.tier_label for tier in PRICING_TIERS)
MEGA_THRESHOLD_SUBSCRIBERS: int = 1_000_000


def get_pricing_tier(subscriber_count: int) -> PricingTier:
    """Map a non-negative subscriber count to its canonical PricingTier."""
    if subscriber_count < 0:
        raise ValueError(f"subscriber_count must be non-negative, got {subscriber_count}")

    for tier in PRICING_TIERS:
        if tier.max_subscribers is None or subscriber_count < tier.max_subscribers:
            return tier

    return PRICING_TIERS[-1]


def get_tier_label(subscriber_count: int) -> str:
    """Return canonical subscriber tier label."""
    return get_pricing_tier(subscriber_count).tier_label


def get_price_per_post_inr(subscriber_count: int) -> int:
    """Return deterministic price per sponsored post in INR."""
    return get_pricing_tier(subscriber_count).price_per_post_inr


def format_inr(amount: int) -> str:
    """Format integer INR amount using Indian numbering (e.g. ₹10,00,000)."""
    sign = "-" if amount < 0 else ""
    digits = str(abs(int(amount)))
    if len(digits) <= 3:
        return f"{sign}₹{digits}"
    last_three = digits[-3:]
    rest = digits[:-3]
    groups: list[str] = []
    while len(rest) > 2:
        groups.append(rest[-2:])
        rest = rest[:-2]
    if rest:
        groups.append(rest)
    groups.reverse()
    return f"{sign}₹{','.join(groups)},{last_three}"
