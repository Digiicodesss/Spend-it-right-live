"""Phase 1 dataset validation and Markdown summary generator for Spend It Right.

Verifies:
  - >= 300 valid creators with >= 40 posts and >= 12 months (>= 365 days) history span
  - Canonical subscriber tier and INR per-post pricing mapping (₹5,000 to ₹3,00,000)
  - Niche distribution, tier distribution, date range, Shorts vs long-form breakdown
  - Duplicate checks, referential integrity, non-negative bounds, and null audit
  - Temporal train/test readiness (first 9 months train, last 3 months test)

Outputs a clean Markdown report to stdout and optionally saves it to disk.

Usage:
  python -m data_pipeline.validate_data
  python -m data_pipeline.validate_data --save-report backend/data/validation_report.md
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd

from .pricing import (
    MEGA_THRESHOLD_SUBSCRIBERS,
    TIER_ORDER,
    format_inr,
    get_price_per_post_inr,
    get_tier_label,
)

BACKEND_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = BACKEND_DIR / "data"
CREATORS_PATH = DATA_DIR / "creators.parquet"
POSTS_PATH = DATA_DIR / "posts.parquet"

MIN_VALID_CREATORS = 300
MIN_POSTS_PER_CREATOR = 40
MIN_HISTORY_DAYS = 365
AUG_2026_METHODOLOGY_DATE = pd.Timestamp("2026-08-27T00:00:00Z")

CRITICAL_CREATOR_COLS = (
    "channel_id",
    "channel_title",
    "niche",
    "subscriber_count",
    "subscriber_tier",
    "price_per_post_inr",
    "fetched_post_count",
    "earliest_post_at",
    "latest_post_at",
    "history_span_days",
)
CRITICAL_POST_COLS = (
    "video_id",
    "channel_id",
    "niche",
    "published_at",
    "duration_sec",
    "is_short",
    "view_count",
)


def _status_badge(ok: bool) -> str:
    return "PASS" if ok else "FAIL"


def build_report(creators: pd.DataFrame, posts: pd.DataFrame) -> tuple[str, bool]:
    """Validate datasets and return (markdown_report, all_critical_passed)."""
    creators = creators.copy()
    posts = posts.copy()

    creators["earliest_post_at"] = pd.to_datetime(
        creators["earliest_post_at"], format="ISO8601", utc=True
    )
    creators["latest_post_at"] = pd.to_datetime(
        creators["latest_post_at"], format="ISO8601", utc=True
    )
    posts["published_at"] = pd.to_datetime(posts["published_at"], format="ISO8601", utc=True)

    # Apply canonical pricing tier mapping deterministically.
    creators["mapped_tier"] = creators["subscriber_count"].astype(int).map(get_tier_label)
    creators["mapped_price_inr"] = (
        creators["subscriber_count"].astype(int).map(get_price_per_post_inr)
    )
    pricing_matches = bool(
        (creators["subscriber_tier"] == creators["mapped_tier"]).all()
        and (creators["price_per_post_inr"] == creators["mapped_price_inr"]).all()
    )

    # Compute post-level integrity metrics directly from posts.parquet.
    post_agg = posts.groupby("channel_id").agg(
        actual_posts=("video_id", "count"),
        actual_min_dt=("published_at", "min"),
        actual_max_dt=("published_at", "max"),
    )
    post_agg["actual_span_days"] = (post_agg["actual_max_dt"] - post_agg["actual_min_dt"]).dt.days
    merged = creators.merge(post_agg, on="channel_id", how="left")
    merged["actual_posts"] = merged["actual_posts"].fillna(0).astype(int)
    merged["actual_span_days"] = merged["actual_span_days"].fillna(0).astype(int)

    valid_mask = (merged["actual_posts"] >= MIN_POSTS_PER_CREATOR) & (
        merged["actual_span_days"] >= MIN_HISTORY_DAYS
    )
    valid_creator_count = int(valid_mask.sum())

    dup_channels = int(creators["channel_id"].duplicated().sum())
    dup_videos = int(posts["video_id"].duplicated().sum())
    orphan_posts = int((~posts["channel_id"].isin(set(creators["channel_id"]))).sum())

    neg_subs = int((creators["subscriber_count"] < 0).sum())
    neg_views = int((posts["view_count"] < 0).sum())
    nonpos_dur = int((posts["duration_sec"] <= 0).sum())

    critical_creator_nulls = {
        col: int(creators[col].isna().sum())
        for col in CRITICAL_CREATOR_COLS
        if col in creators.columns
    }
    critical_post_nulls = {
        col: int(posts[col].isna().sum())
        for col in CRITICAL_POST_COLS
        if col in posts.columns
    }
    total_critical_nulls = sum(critical_creator_nulls.values()) + sum(critical_post_nulls.values())

    # Temporal validation readiness (9 months train / 3 months test relative to latest post).
    min_post_dt = posts["published_at"].min()
    max_post_dt = posts["published_at"].max()
    test_cutoff_dt = max_post_dt - pd.Timedelta(days=90)
    train_start_dt = test_cutoff_dt - pd.Timedelta(days=275)
    train_window_posts = int(
        ((posts["published_at"] >= train_start_dt) & (posts["published_at"] < test_cutoff_dt)).sum()
    )
    test_window_posts = int((posts["published_at"] >= test_cutoff_dt).sum())
    pre_aug27_posts = int((posts["published_at"] < AUG_2026_METHODOLOGY_DATE).sum())
    post_aug27_posts = int((posts["published_at"] >= AUG_2026_METHODOLOGY_DATE).sum())

    mega_count = int((creators["subscriber_count"] >= MEGA_THRESHOLD_SUBSCRIBERS).sum())

    checks = [
        (f"Valid creators >= {MIN_VALID_CREATORS} (>=40 posts & >=365d span)", valid_creator_count >= MIN_VALID_CREATORS, f"{valid_creator_count} / {len(creators)}"),
        ("Duplicate channel_id count == 0", dup_channels == 0, str(dup_channels)),
        ("Duplicate video_id count == 0", dup_videos == 0, str(dup_videos)),
        ("Orphan posts (missing channel FK) == 0", orphan_posts == 0, str(orphan_posts)),
        ("Pricing tier & INR mapping consistent", pricing_matches, f"{len(creators)} mapped"),
        ("Non-negative subs/views & positive duration", (neg_subs + neg_views + nonpos_dur) == 0, f"bad_subs={neg_subs}, bad_views={neg_views}, bad_dur={nonpos_dur}"),
        ("Zero nulls in critical columns", total_critical_nulls == 0, str(total_critical_nulls)),
    ]
    all_passed = all(ok for _, ok, _ in checks)

    lines: list[str] = []
    lines.append("# Phase 1 Dataset Validation Report — Spend It Right")
    lines.append("")
    lines.append("## 1. Core Validation Checks")
    lines.append("")
    lines.append("| Check | Status | Value |")
    lines.append("| :--- | :---: | :--- |")
    for label, ok, value in checks:
        lines.append(f"| {label} | **{_status_badge(ok)}** | {value} |")

    lines.append("")
    lines.append("## 2. Creators per Niche")
    lines.append("")
    lines.append("| Niche | Creators | Share | Median Subscribers | Total Posts | Shorts % |")
    lines.append("| :--- | ---: | ---: | ---: | ---: | ---: |")
    for niche, grp in creators.groupby("niche", sort=True):
        niche_posts = posts[posts["niche"] == niche]
        shorts_pct = (niche_posts["is_short"].mean() * 100.0) if len(niche_posts) else 0.0
        lines.append(
            f"| `{niche}` | {len(grp)} | {len(grp) / len(creators) * 100:.1f}% | "
            f"{int(grp['subscriber_count'].median()):,} | {len(niche_posts):,} | {shorts_pct:.1f}% |"
        )
    lines.append(
        f"| **Total** | **{len(creators)}** | **100.0%** | "
        f"**{int(creators['subscriber_count'].median()):,}** | **{len(posts):,}** | "
        f"**{posts['is_short'].mean() * 100:.1f}%** |"
    )

    lines.append("")
    lines.append("## 3. Subscriber Tier & INR Pricing Distribution")
    lines.append("")
    lines.append("| Subscriber Tier | Price / Post (INR) | Creators | Share | Total Posts | Shorts % |")
    lines.append("| :--- | ---: | ---: | ---: | ---: | ---: |")
    for tier_label in TIER_ORDER:
        t_creators = creators[creators["mapped_tier"] == tier_label]
        if t_creators.empty:
            lines.append(f"| `{tier_label}` | — | 0 | 0.0% | 0 | 0.0% |")
            continue
        price = int(t_creators["mapped_price_inr"].iloc[0])
        t_ids = set(t_creators["channel_id"])
        t_posts = posts[posts["channel_id"].isin(t_ids)]
        shorts_pct = (t_posts["is_short"].mean() * 100.0) if len(t_posts) else 0.0
        lines.append(
            f"| `{tier_label}` | {format_inr(price)} | {len(t_creators)} | "
            f"{len(t_creators) / len(creators) * 100:.1f}% | {len(t_posts):,} | {shorts_pct:.1f}% |"
        )
    lines.append("")
    lines.append(f"- Mega creators (`>= 10,00,000` subscribers, ILP cap: max 2 selected): **{mega_count}**")

    lines.append("")
    lines.append("## 4. Date Range & Temporal Split Readiness")
    lines.append("")
    lines.append("| Metric | Value |")
    lines.append("| :--- | :--- |")
    lines.append(f"| Earliest Post (UTC) | `{min_post_dt.strftime('%Y-%m-%d %H:%M UTC')}` |")
    lines.append(f"| Latest Post (UTC) | `{max_post_dt.strftime('%Y-%m-%d %H:%M UTC')}` |")
    lines.append(f"| Creator History Span (min / median / max) | {int(merged['actual_span_days'].min())}d / {int(merged['actual_span_days'].median())}d / {int(merged['actual_span_days'].max())}d |")
    lines.append(f"| Posts per Creator (min / median / max) | {int(merged['actual_posts'].min())} / {int(merged['actual_posts'].median())} / {int(merged['actual_posts'].max())} |")
    lines.append(f"| 9-Month Train Window (`{train_start_dt.strftime('%Y-%m-%d')}` to `{test_cutoff_dt.strftime('%Y-%m-%d')}`) | {train_window_posts:,} posts |")
    lines.append(f"| 3-Month Test Window (`>= {test_cutoff_dt.strftime('%Y-%m-%d')}`) | {test_window_posts:,} posts |")
    lines.append(f"| Posts Before `2026-08-27` / On or After `2026-08-27` | {pre_aug27_posts:,} / {post_aug27_posts:,} |")

    lines.append("")
    lines.append("## 5. Shorts vs Long-Form Breakdown")
    lines.append("")
    lines.append("| Format | Posts | Share | Median Views | Median Duration (sec) |")
    lines.append("| :--- | ---: | ---: | ---: | ---: |")
    for is_short, label in [(True, "Shorts"), (False, "Long-form")]:
        grp = posts[posts["is_short"] == is_short]
        if grp.empty:
            lines.append(f"| {label} | 0 | 0.0% | 0 | 0 |")
            continue
        lines.append(
            f"| {label} | {len(grp):,} | {len(grp) / len(posts) * 100:.1f}% | "
            f"{int(grp['view_count'].median()):,} | {int(grp['duration_sec'].median()):,} |"
        )
    if "short_classification_reason" in posts.columns:
        reason_counts = posts["short_classification_reason"].value_counts().to_dict()
        lines.append("")
        lines.append(f"- Classification rule counts: `{reason_counts}`")

    lines.append("")
    lines.append("## 6. Country Field Coverage (`creators.parquet`)")
    lines.append("")
    country_series = creators["country"].fillna("UNSPECIFIED")
    lines.append("| Country Code | Creators | Share |")
    lines.append("| :--- | ---: | ---: |")
    for code, count in country_series.value_counts().items():
        lines.append(f"| `{code}` | {int(count)} | {int(count) / len(creators) * 100:.1f}% |")

    lines.append("")
    lines.append("## 7. Null Audit")
    lines.append("")
    lines.append("| Table | Column | Null Count | Null % | Notes |")
    lines.append("| :--- | :--- | ---: | ---: | :--- |")
    optional_notes = {
        "handle": "Optional custom URL",
        "country": "Optional creator setting",
        "default_language": "Optional creator/video setting",
        "default_audio_language": "Optional video setting",
        "category_id": "Rarely omitted by API",
        "like_count": "Hidden when likes_hidden=True (never imputed as 0)",
        "comment_count": "Missing when comments_disabled=True (never imputed as 0)",
    }
    for tbl_name, df, crit_cols in [
        ("creators", creators, set(CRITICAL_CREATOR_COLS)),
        ("posts", posts, set(CRITICAL_POST_COLS)),
    ]:
        for col in df.columns:
            if col in {"mapped_tier", "mapped_price_inr"}:
                continue
            nulls = int(df[col].isna().sum())
            if nulls > 0 or col in crit_cols:
                note = "Critical" if col in crit_cols else optional_notes.get(col, "Optional")
                lines.append(
                    f"| `{tbl_name}` | `{col}` | {nulls:,} | {nulls / len(df) * 100:.2f}% | {note} |"
                )

    lines.append("")
    lines.append("## 8. Data Caveat for Final Report")
    lines.append("")
    lines.append(
        "> **YouTube Public View-Count Methodology Change (August 27, 2026):** "
        "YouTube updated how public view counts are calculated effective August 27, 2026. "
        "Because our >=12-month history spans both pre- and post-August 27, 2026 uploads "
        f"({pre_aug27_posts:,} posts before vs. {post_aug27_posts:,} posts on/after `2026-08-27`), "
        "absolute view-count comparisons and temporal train/test residuals across this boundary "
        "must be interpreted with caution. Phase 2 feature engineering should separate Shorts from "
        "long-form content and explicitly account for post-Aug 27, 2026 methodology effects "
        "(e.g., era indicator / sensitivity check) rather than treating pre- and post-change raw "
        "counts as strictly identical units."
    )
    lines.append("")

    return "\n".join(lines), all_passed


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Validate Phase 1 YouTube Parquet datasets.")
    parser.add_argument("--creators", type=Path, default=CREATORS_PATH)
    parser.add_argument("--posts", type=Path, default=POSTS_PATH)
    parser.add_argument(
        "--save-report",
        type=Path,
        default=None,
        help="Optional path to save the Markdown validation report.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if not args.creators.exists() or not args.posts.exists():
        print(
            f"ERROR: Missing dataset files.\n"
            f"  Expected creators: {args.creators} (exists={args.creators.exists()})\n"
            f"  Expected posts:    {args.posts} (exists={args.posts.exists()})\n"
            f"Run `python -m data_pipeline.collect_youtube` first.",
            file=sys.stderr,
        )
        return 1

    creators_df = pd.read_parquet(args.creators)
    posts_df = pd.read_parquet(args.posts)
    report, all_passed = build_report(creators_df, posts_df)
    print(report)

    if args.save_report is not None:
        args.save_report.parent.mkdir(parents=True, exist_ok=True)
        args.save_report.write_text(report, encoding="utf-8")
        print(f"Saved report to {args.save_report}", file=sys.stderr)

    return 0 if all_passed else 1


if __name__ == "__main__":
    sys.exit(main())
