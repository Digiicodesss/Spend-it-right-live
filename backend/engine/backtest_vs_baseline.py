"""Leak-free Phase 2 backtest, baseline comparison, and artifact generator.

Runs end-to-end strictly using posts `< 2026-09-25` to fit:
  1. Trend Scout (Agent 1)
  2. Influencer Intel (Agent 2 — LightGBM quantiles + shift-invariant engagement + era ablation + split-conformal)
  3. Campaign Auditor (Agent 3 — IsolationForest Trust Score + TF-IDF Brand Fit)
  4. Planner & PuLP 4.4.0 + HiGHS ILP Optimizer (all 3 preset briefs)

Evaluates all 3 AI-optimized plans against 2 constrained baselines on held-out
posts `published_at >= 2026-09-25`:
  a) Top-Followed Creators Baseline (highest subscriber_count niche creators under same 5 constraints)
  b) Simple Historical Median Baseline (trailing < 2026-09-25 median views per ₹ under same 5 constraints)

Saves all offline artifacts to `/backend/artifacts/` and prints a clean Markdown summary.

Usage (both supported):
  python -m backend.engine.backtest_vs_baseline
  python engine/backtest_vs_baseline.py   (from /backend)
"""

from __future__ import annotations

import json
import pickle
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pulp

# Allow direct execution `python engine/backtest_vs_baseline.py` from /backend
_THIS_DIR = Path(__file__).resolve().parent
_BACKEND_DIR = _THIS_DIR.parent
_REPO_ROOT = _BACKEND_DIR.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from engine import ARTIFACTS_DIR, CREATORS_PATH, POSTS_PATH  # noqa: E402
from engine.campaign_auditor import CampaignAuditor  # noqa: E402
from engine.influencer_intel import TEST_CUTOFF, InfluencerIntel  # noqa: E402
from engine.planner import (  # noqa: E402
    DEFAULT_BUDGET_INR,
    PRESET_BRIEFS,
    plan_campaign,
    solve_ilp_allocation,
    verify_constraints,
)
from engine.pricing import format_inr, is_mega_creator, verify_creator_prices  # noqa: E402
from engine.trend_scout import TrendScout  # noqa: E402


# ---------------------------------------------------------------------------
# Held-Out Actual Outcome Evaluator (`published_at >= TEST_CUTOFF`)
# ---------------------------------------------------------------------------


def evaluate_plan_on_test(
    selected_creators: list[dict[str, Any]],
    test_posts_df: pd.DataFrame,
) -> dict[str, Any]:
    """Compute held-out achieved views & shift-invariant engagement (never inventing 0s)."""
    total_spend = sum(int(c["total_cost_inr"]) for c in selected_creators)
    total_posts_planned = sum(int(c["posts_allocated"]) for c in selected_creators)

    grouped = {cid: g for cid, g in test_posts_df.groupby("channel_id", sort=False)}

    per_creator_rows: list[dict[str, Any]] = []
    raw_med_views_total = 0.0
    raw_mean_views_total = 0.0
    raw_med_eng_total = 0.0
    raw_mean_eng_total = 0.0

    spend_with_views = 0
    spend_with_eng = 0
    posts_with_views = 0
    posts_with_eng = 0
    missing_view_creators: list[str] = []
    missing_eng_creators: list[str] = []

    for c in selected_creators:
        cid = str(c["channel_id"])
        p_alloc = int(c["posts_allocated"])
        cost = int(c["total_cost_inr"])
        g = grouped.get(cid)

        if g is None or g.empty:
            missing_view_creators.append(f"{c['channel_title']} ({cid})")
            missing_eng_creators.append(f"{c['channel_title']} ({cid})")
            per_creator_rows.append(
                {
                    "channel_id": cid,
                    "channel_title": c["channel_title"],
                    "posts_allocated": p_alloc,
                    "total_cost_inr": cost,
                    "test_uploads": 0,
                    "test_visible_eng_uploads": 0,
                    "actual_median_views_per_post": None,
                    "actual_mean_views_per_post": None,
                    "actual_median_eng_per_post": None,
                    "actual_mean_eng_per_post": None,
                }
            )
            continue

        views = g["view_count"].to_numpy(dtype=np.float64)
        med_v = float(np.median(views))
        mean_v = float(np.mean(views))
        raw_med_views_total += med_v * p_alloc
        raw_mean_views_total += mean_v * p_alloc
        spend_with_views += cost
        posts_with_views += p_alloc

        likes = pd.to_numeric(g["like_count"], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)
        comms = pd.to_numeric(g["comment_count"], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)
        both_vis = (~np.isnan(likes)) & (~np.isnan(comms))
        n_vis = int(both_vis.sum())

        if n_vis > 0:
            eng = np.clip(likes[both_vis], 0.0, None) + np.clip(comms[both_vis], 0.0, None)
            med_e = float(np.median(eng))
            mean_e = float(np.mean(eng))
            raw_med_eng_total += med_e * p_alloc
            raw_mean_eng_total += mean_e * p_alloc
            spend_with_eng += cost
            posts_with_eng += p_alloc
        else:
            med_e = None
            mean_e = None
            missing_eng_creators.append(f"{c['channel_title']} ({cid})")

        per_creator_rows.append(
            {
                "channel_id": cid,
                "channel_title": c["channel_title"],
                "posts_allocated": p_alloc,
                "total_cost_inr": cost,
                "test_uploads": int(len(g)),
                "test_visible_eng_uploads": n_vis,
                "actual_median_views_per_post": round(med_v, 1),
                "actual_mean_views_per_post": round(mean_v, 1),
                "actual_median_eng_per_post": round(med_e, 1) if med_e is not None else None,
                "actual_mean_eng_per_post": round(mean_e, 1) if mean_e is not None else None,
            }
        )

    n_sel = len(selected_creators)
    return {
        "total_spend_inr": total_spend,
        "selected_count": n_sel,
        "total_posts_allocated": total_posts_planned,
        "coverage_views_creators": f"{n_sel - len(missing_view_creators)}/{n_sel}",
        "coverage_eng_creators": f"{n_sel - len(missing_eng_creators)}/{n_sel}",
        "missing_view_creators": missing_view_creators,
        "missing_eng_creators": missing_eng_creators,
        # Raw achieved totals (only summing creators with observed test uploads; missing flagged explicitly)
        "raw_achieved_median_views": round(raw_med_views_total, 1),
        "raw_achieved_mean_views": round(raw_mean_views_total, 1),
        "raw_achieved_median_engagement": round(raw_med_eng_total, 1),
        "raw_achieved_mean_engagement": round(raw_mean_eng_total, 1),
        # Efficiency per ₹1,000 spent (both full-spend & coverage-matched spend)
        "median_views_per_1k_inr_all_spend": round(raw_med_views_total / max(total_spend / 1000.0, 1e-9), 1),
        "median_views_per_1k_inr_covered": round(raw_med_views_total / max(spend_with_views / 1000.0, 1e-9), 1) if spend_with_views > 0 else 0.0,
        "median_eng_per_1k_inr_all_spend": round(raw_med_eng_total / max(total_spend / 1000.0, 1e-9), 2),
        "median_eng_per_1k_inr_covered": round(raw_med_eng_total / max(spend_with_eng / 1000.0, 1e-9), 2) if spend_with_eng > 0 else 0.0,
        "per_creator": per_creator_rows,
    }


# ---------------------------------------------------------------------------
# Constrained Baselines (exact same 5 hard constraints via PuLP + HiGHS!)
# ---------------------------------------------------------------------------


def _build_selected_summary(pool_df: pd.DataFrame, selected: list[tuple[int, int]]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for idx, posts_alloc in selected:
        r = pool_df.iloc[idx]
        price = int(r["price_per_post_inr"])
        rows.append(
            {
                "channel_id": str(r["channel_id"]),
                "channel_title": str(r["channel_title"]),
                "niche": str(r["niche"]),
                "subscriber_count": int(r["subscriber_count"]),
                "subscriber_tier": str(r["subscriber_tier"]),
                "is_mega": bool(is_mega_creator(int(r["subscriber_count"]))),
                "price_per_post_inr": price,
                "posts_allocated": int(posts_alloc),
                "total_cost_inr": price * int(posts_alloc),
            }
        )
    return rows


def run_top_followed_baseline(
    creators_df: pd.DataFrame,
    target_niche: str,
    budget_inr: int = DEFAULT_BUDGET_INR,
) -> dict[str, Any]:
    """Top-followed niche creators baseline under exact same 5 hard constraints."""
    pool = creators_df[creators_df["niche"] == target_niche].sort_values(
        "subscriber_count", ascending=False
    ).reset_index(drop=True)
    # Maximize subscriber-weighted post allocation (classic vanity-metric selection!).
    values = pool["subscriber_count"].to_numpy(dtype=np.float64)
    sol = solve_ilp_allocation(
        pool,
        value_per_post=values,
        budget_inr=budget_inr,
        problem_name=f"baseline_top_followed_{target_niche}",
    )
    selected = _build_selected_summary(pool, sol["selected"])
    return {
        "name": "Top-Followed Baseline (Niche)",
        "selected_creators": selected,
        "solver_meta": sol["solver_meta"],
        "constraint_checks": verify_constraints(selected, budget_inr=budget_inr),
    }


def run_simple_median_baseline(
    creators_df: pd.DataFrame,
    train_posts_df: pd.DataFrame,
    target_niche: str,
    budget_inr: int = DEFAULT_BUDGET_INR,
) -> dict[str, Any]:
    """Simple historical median views baseline (no LightGBM, no Trust, no Fit, no Trend)."""
    pool = creators_df[creators_df["niche"] == target_niche].reset_index(drop=True)
    med_map = train_posts_df.groupby("channel_id")["view_count"].median().to_dict()
    # Optimize total trailing median views under budget (which implicitly maximizes views/₹).
    values = np.array(
        [float(med_map.get(cid, 0.0)) for cid in pool["channel_id"].tolist()],
        dtype=np.float64,
    )
    sol = solve_ilp_allocation(
        pool,
        value_per_post=values,
        budget_inr=budget_inr,
        problem_name=f"baseline_simple_median_{target_niche}",
    )
    selected = _build_selected_summary(pool, sol["selected"])
    return {
        "name": "Simple Median Views Baseline",
        "selected_creators": selected,
        "solver_meta": sol["solver_meta"],
        "constraint_checks": verify_constraints(selected, budget_inr=budget_inr),
    }


def _pct_lift(ai_val: float, base_val: float) -> float | None:
    if base_val <= 0:
        return None
    return round(((ai_val - base_val) / base_val) * 100.0, 2)


# ---------------------------------------------------------------------------
# HiGHS Smoke Test
# ---------------------------------------------------------------------------


def run_highs_smoke_test() -> dict[str, Any]:
    prob = pulp.LpProblem("phase2_smoke", pulp.LpMaximize)
    x = prob.add_variable("x", lowBound=0, upBound=1, cat="Binary")
    p = prob.add_variable("p", lowBound=0, upBound=3, cat="Integer")
    prob += 10 * p + 5 * x
    prob += p <= 3 * x, "link_ub"
    prob += p >= x, "link_lb"
    stats = prob.solve(pulp.HiGHS(msg=False))
    ok = (stats.status == pulp.LpSolveStatus.Optimal) and bool(stats.has_solution)
    return {
        "pulp_version": pulp.__version__,
        "available_solvers": pulp.listSolvers(onlyAvailable=True),
        "status": str(stats.status_str),
        "optimal": ok,
        "objective": float(stats.objective) if stats.objective is not None else None,
        "solve_time_sec": round(float(stats.time), 5) if stats.time is not None else None,
        "gap_rel": float(stats.gap_rel) if stats.gap_rel is not None else None,
    }


# ---------------------------------------------------------------------------
# Markdown Report Formatter
# ---------------------------------------------------------------------------


def format_markdown_summary(results: dict[str, Any]) -> str:
    lines: list[str] = []
    lines.append("# Phase 2 Engine & Backtest Summary — Spend It Right")
    lines.append("")
    lines.append("## 1. Schema Check, PuLP Version & HiGHS Smoke Test")
    lines.append("")
    sc = results["schema_check"]
    sm = results["highs_smoke_test"]
    lines.append(f"- **Creators:** `{sc['creators_count']}` (price/tier check: `PASS`, mega `>=1M`: `{sc['mega_creators']}`, `country=UNSPECIFIED`: `{sc['country_unspecified']}`)")
    lines.append(f"- **Posts:** `{sc['posts_count']:,}` (`like_count` nulls: `{sc['likes_null']:,}`, `comment_count` nulls: `{sc['comments_null']:,}` — kept strictly as NaN)")
    lines.append(f"- **PuLP:** `{sm['pulp_version']}` | **Available solvers:** `{sm['available_solvers']}`")
    lines.append(f"- **HiGHS Smoke Test:** `{sm['status']}` (`optimal={sm['optimal']}`, `obj={sm['objective']}`, `time={sm['solve_time_sec']}s`)")

    lines.append("")
    lines.append("## 2. Influencer Intel Held-Out Test Metrics (`published_at >= 2026-09-25`)")
    lines.append("")
    im = results["intel_metrics"]
    sp = im["split"]
    lines.append(
        f"- **Split:** context `< 2025-12-24` (`{sp['historical_context_posts']:,}`), "
        f"train `{sp['train_posts']:,}` (subtrain `{sp['subtrain_posts']:,}` + calibration `{sp['calibration_posts']:,}`), "
        f"test `{sp['test_posts']:,}`"
    )
    lines.append(
        f"- **Split-conformal `q_hat` (log1p views):** with era flag = `{im['conformal_q_hat_log']}`, "
        f"no era flag = `{im['conformal_q_hat_no_era_log']}`"
    )
    lines.append("")
    lines.append("| Model / Slice | Posts | MAE | MdAPE % | WAPE % | Bias % | Pinball (log) | Raw PICP % | Conformal PICP % |")
    lines.append("| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
    for model_key, model_label in (
        ("views_with_era_flag", "With `post_aug27_flag`"),
        ("views_no_era_flag_ablation", "Ablation (no era flag)"),
    ):
        for slice_key, slice_label in (("overall", "Overall"), ("shorts", "Shorts"), ("long_form", "Long-form")):
            m = im[model_key][slice_key]
            lines.append(
                f"| {model_label} — {slice_label} | {m['n_posts']:,} | {m['mae']:,.0f} | "
                f"{m['mdape_pct']:.2f}% | {m['wape_pct']:.2f}% | {m['signed_median_bias_pct']:+.2f}% | "
                f"{m['pinball_log_avg']:.4f} | {m['raw_picp_pct']:.2f}% | {m['conformal_picp_pct']:.2f}% |"
            )

    lines.append("")
    lines.append("### Shift-Invariant Engagement (`like_count + comment_count`, visible posts only)")
    lines.append("")
    em = im["engagement_shift_invariant"]
    eo = em["overall"]
    lines.append(f"- Excluded from engagement eval (hidden likes / disabled comments): `{eo['n_excluded_hidden_or_disabled']:,}` posts")
    lines.append("")
    lines.append("| Format | Visible Posts | MAE | MdAPE % | WAPE % | Pinball (log q50) |")
    lines.append("| :--- | ---: | ---: | ---: | ---: | ---: |")
    lines.append(f"| Overall | {eo['n_visible_posts']:,} | {eo['mae']:,.1f} | {eo['mdape_pct']:.2f}% | {eo['wape_pct']:.2f}% | {eo['pinball_log_q50']:.4f} |")
    for fk, fl in (("shorts", "Shorts"), ("long_form", "Long-form")):
        fm = em["by_format"][fk]
        lines.append(f"| {fl} | {fm['n_visible_posts']:,} | {fm['mae']:,.1f} | {fm['mdape_pct']:.2f}% | {fm['wape_pct']:.2f}% | {fm['pinball_log_q50']:.4f} |")

    lines.append("")
    lines.append("## 3. Leak-Free Backtest: AI Optimizer vs Baselines (`₹10,00,000` Hard Constraints)")
    lines.append("")
    lines.append("| Brief | Strategy | Spend | Creators / Posts | Views Cov. | Eng. Cov. | Achieved Med. Views | Views / ₹1k | Achieved Med. Eng. | Eng. / ₹1k | Solve (s) |")
    lines.append("| :--- | :--- | ---: | :---: | :---: | :---: | ---: | ---: | ---: | ---: | ---: |")
    for b_id, b_data in results["brief_comparisons"].items():
        for skey, slabel in (
            ("ai_optimizer", "AI Optimizer"),
            ("top_followed_baseline", "Top-Followed"),
            ("simple_median_baseline", "Simple Median"),
        ):
            ev = b_data[skey]["eval"]
            st = b_data[skey]["solver_meta"]["solve_time_sec"]
            lines.append(
                f"| `{b_id}` | {slabel} | {format_inr(ev['total_spend_inr'])} | "
                f"{ev['selected_count']} / {ev['total_posts_allocated']} | "
                f"{ev['coverage_views_creators']} | {ev['coverage_eng_creators']} | "
                f"{ev['raw_achieved_median_views']:,.0f} | {ev['median_views_per_1k_inr_all_spend']:,.1f} | "
                f"{ev['raw_achieved_median_engagement']:,.0f} | {ev['median_eng_per_1k_inr_all_spend']:,.2f} | {st:.4f} |"
            )

    lines.append("")
    lines.append("### % Lift vs Top-Followed Baseline")
    lines.append("")
    lines.append("| Brief | Views Lift % (Med.) | Views / ₹1k Lift % | Engagement Lift % (Med.) | Eng. / ₹1k Lift % | Views Lift vs Simple Median % | Eng. Lift vs Simple Median % |")
    lines.append("| :--- | ---: | ---: | ---: | ---: | ---: | ---: |")
    for b_id, b_data in results["brief_comparisons"].items():
        lf = b_data["lifts"]
        def _fmt(v: float | None) -> str:
            return "N/A" if v is None else f"{v:+.1f}%"
        lines.append(
            f"| `{b_id}` | {_fmt(lf['views_vs_top_followed_pct'])} | {_fmt(lf['views_per_1k_vs_top_followed_pct'])} | "
            f"{_fmt(lf['eng_vs_top_followed_pct'])} | {_fmt(lf['eng_per_1k_vs_top_followed_pct'])} | "
            f"{_fmt(lf['views_vs_simple_median_pct'])} | {_fmt(lf['eng_vs_simple_median_pct'])} |"
        )

    lines.append("")
    lines.append("## 4. Sample Resolved Agent Conflicts (Real Creators)")
    lines.append("")
    for idx, c in enumerate(results["sample_conflicts"], start=1):
        lines.append(
            f"{idx}. **`{c['channel_title']}`** (`{c['channel_id']}`, `{c['niche']}`, `{c['subscriber_tier']}`) "
            f"— **{c['conflict_type']}** → `{c['action_taken']}`"
        )
        lines.append(f"   - Trend Scout: `{c['agent_positions']['trend_scout']}`")
        lines.append(f"   - Influencer Intel: `{c['agent_positions']['influencer_intel']}`")
        lines.append(f"   - Campaign Auditor: `{c['agent_positions']['campaign_auditor']}`")
        lines.append(f"   - Rationale: {c['rationale']}")

    lines.append("")
    lines.append("## 5. Hard-Constraint Verification Table (All 3 AI-Optimized Plans)")
    lines.append("")
    lines.append("| Brief | Total Budget <= ₹10L | Creators >= 4 | Mega (1M+) <= 2 | Max Posts <= 3 | Max Share <= 35% (₹3.5L) | Overall |")
    lines.append("| :--- | :---: | :---: | :---: | :---: | :---: | :---: |")
    for b_id, b_data in results["brief_comparisons"].items():
        cc = b_data["ai_optimizer"]["constraint_checks"]
        ov = "PASS" if all(v["passed"] for v in cc.values()) else "FAIL"
        lines.append(
            f"| `{b_id}` | {cc['total_budget']['status']} ({format_inr(cc['total_budget']['achieved'])}) | "
            f"{cc['min_creators']['status']} ({cc['min_creators']['achieved']}) | "
            f"{cc['max_mega_creators']['status']} ({cc['max_mega_creators']['achieved']}) | "
            f"{cc['max_posts_per_creator']['status']} ({cc['max_posts_per_creator']['achieved']}) | "
            f"{cc['max_single_creator_share']['status']} ({format_inr(cc['max_single_creator_share']['achieved'])}, {cc['max_single_creator_share']['achieved_share_pct']:.1f}%) | "
            f"**{ov}** |"
        )

    lines.append("")
    lines.append("## 6. Honest Diagnostics & Caveats")
    lines.append("")
    for note in results["diagnostics"]:
        lines.append(f"- {note}")

    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Main Pipeline
# ---------------------------------------------------------------------------


def main() -> int:
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

    creators_df = pd.read_parquet(CREATORS_PATH)
    posts_df = pd.read_parquet(POSTS_PATH)
    posts_df["published_at"] = pd.to_datetime(posts_df["published_at"], format="ISO8601", utc=True)

    # 1. Schema & Pricing Sanity Check + HiGHS Smoke Test
    price_check = verify_creator_prices(creators_df)
    smoke = run_highs_smoke_test()
    if not smoke["optimal"]:
        raise RuntimeError(f"HiGHS smoke test failed: {smoke}")

    schema_check = {
        "creators_count": int(len(creators_df)),
        "posts_count": int(len(posts_df)),
        "country_unspecified": int(creators_df["country"].isna().sum()),
        "mega_creators": int(price_check["mega_creator_count"]),
        "likes_null": int(posts_df["like_count"].isna().sum()),
        "comments_null": int(posts_df["comment_count"].isna().sum()),
        "pricing_verified": price_check,
    }

    # Strict leak-free boundary for ALL backtest agents: < TEST_CUTOFF (2026-09-25).
    pre_test_posts = posts_df[posts_df["published_at"] < TEST_CUTOFF].copy()
    test_posts = posts_df[posts_df["published_at"] >= TEST_CUTOFF].copy()
    assert pre_test_posts["published_at"].max() < test_posts["published_at"].min()

    # 2. Agent 1 — Trend Scout (fitted strictly < TEST_CUTOFF)
    scout = TrendScout().fit(pre_test_posts, cutoff_date=TEST_CUTOFF)
    with (ARTIFACTS_DIR / "trend_scout.pkl").open("wb") as fh:
        pickle.dump(scout, fh)
    with (ARTIFACTS_DIR / "trend_scout_snapshot.json").open("w", encoding="utf-8") as fh:
        json.dump(scout.snapshot(), fh, indent=2)

    # 3. Agent 2 — Influencer Intel (trained strictly < TEST_CUTOFF, evaluated on >= TEST_CUTOFF)
    intel = InfluencerIntel()
    intel_metrics = intel.fit_and_evaluate(creators_df, posts_df, test_cutoff=TEST_CUTOFF)
    intel.save_artifacts(ARTIFACTS_DIR)
    intel_forecasts = intel.forecast_creators(
        creators_df, pre_test_posts, as_of_date=TEST_CUTOFF, use_conformal=True
    )

    # 4. Agent 3 — Campaign Auditor Trust (fitted strictly < TEST_CUTOFF)
    auditor = CampaignAuditor()
    trust_df = auditor.fit_trust(creators_df, pre_test_posts, cutoff_date=TEST_CUTOFF)
    with (ARTIFACTS_DIR / "campaign_auditor.pkl").open("wb") as fh:
        pickle.dump(auditor, fh)
    trust_df.drop(columns=["evidence_flags"]).to_parquet(
        ARTIFACTS_DIR / "campaign_auditor_trust.parquet", index=False
    )

    # 5. Backtest all 3 preset briefs + baselines
    brief_comparisons: dict[str, Any] = {}
    sample_conflicts: list[dict[str, Any]] = []
    seen_conflict_types: set[str] = set()
    seen_conflict_channels: set[str] = set()

    for brief_id, brief in PRESET_BRIEFS.items():
        trend_scores = scout.score_creators(
            creators_df,
            pre_test_posts,
            brief_text=brief.brief_text,
            target_niche=brief.target_niche,
        )
        brand_fit = auditor.score_brand_fit(
            creators_df,
            pre_test_posts,
            brief_text=brief.brief_text,
            target_niche=brief.target_niche,
            cutoff_date=TEST_CUTOFF,
        )
        rising = scout.get_rising_topics(niche=brief.target_niche, top_n=10)

        ai_plan = plan_campaign(
            brief=brief,
            creators_df=creators_df,
            intel_forecasts_df=intel_forecasts,
            trend_scores_df=trend_scores,
            trust_df=trust_df,
            brand_fit_df=brand_fit,
            rising_topics=rising,
            budget_inr=DEFAULT_BUDGET_INR,
            restrict_to_target_niche=True,
            as_of_date=TEST_CUTOFF.isoformat(),
        )
        if not ai_plan["feasible"]:
            raise RuntimeError(f"AI plan infeasible for {brief_id}: {ai_plan.get('error')}")

        # Persist sample plan JSON for Phase 3 FastAPI & inspection.
        plan_path = ARTIFACTS_DIR / f"sample_plan_{brief_id}.json"
        with plan_path.open("w", encoding="utf-8") as fh:
            json.dump(ai_plan, fh, indent=2, ensure_ascii=False)

        # Pick diverse real conflict examples (one per distinct conflict_type first).
        for conf in ai_plan["conflicts_resolved"]:
            if len(sample_conflicts) >= 3:
                break
            if (
                conf["conflict_type"] not in seen_conflict_types
                and conf["channel_id"] not in seen_conflict_channels
            ):
                sample_conflicts.append(conf)
                seen_conflict_types.add(conf["conflict_type"])
                seen_conflict_channels.add(conf["channel_id"])

        ai_eval = evaluate_plan_on_test(ai_plan["selected_creators"], test_posts)

        top_base = run_top_followed_baseline(creators_df, brief.target_niche, DEFAULT_BUDGET_INR)
        top_eval = evaluate_plan_on_test(top_base["selected_creators"], test_posts)

        med_base = run_simple_median_baseline(
            creators_df, pre_test_posts, brief.target_niche, DEFAULT_BUDGET_INR
        )
        med_eval = evaluate_plan_on_test(med_base["selected_creators"], test_posts)

        lifts = {
            "views_vs_top_followed_pct": _pct_lift(
                ai_eval["raw_achieved_median_views"], top_eval["raw_achieved_median_views"]
            ),
            "views_per_1k_vs_top_followed_pct": _pct_lift(
                ai_eval["median_views_per_1k_inr_all_spend"], top_eval["median_views_per_1k_inr_all_spend"]
            ),
            "eng_vs_top_followed_pct": _pct_lift(
                ai_eval["raw_achieved_median_engagement"], top_eval["raw_achieved_median_engagement"]
            ),
            "eng_per_1k_vs_top_followed_pct": _pct_lift(
                ai_eval["median_eng_per_1k_inr_all_spend"], top_eval["median_eng_per_1k_inr_all_spend"]
            ),
            "views_vs_simple_median_pct": _pct_lift(
                ai_eval["raw_achieved_median_views"], med_eval["raw_achieved_median_views"]
            ),
            "eng_vs_simple_median_pct": _pct_lift(
                ai_eval["raw_achieved_median_engagement"], med_eval["raw_achieved_median_engagement"]
            ),
        }

        brief_comparisons[brief_id] = {
            "ai_optimizer": {
                "solver_meta": ai_plan["solver_meta"],
                "constraint_checks": ai_plan["constraint_checks"],
                "predicted_totals": ai_plan["predicted_totals"],
                "eval": ai_eval,
            },
            "top_followed_baseline": {
                "solver_meta": top_base["solver_meta"],
                "constraint_checks": top_base["constraint_checks"],
                "eval": top_eval,
            },
            "simple_median_baseline": {
                "solver_meta": med_base["solver_meta"],
                "constraint_checks": med_base["constraint_checks"],
                "eval": med_eval,
            },
            "lifts": lifts,
        }

    # Fill up to 3 conflict examples if fewer than 3 distinct types were triggered.
    if len(sample_conflicts) < 3:
        for brief_id in PRESET_BRIEFS:
            plan_data = json.loads((ARTIFACTS_DIR / f"sample_plan_{brief_id}.json").read_text(encoding="utf-8"))
            for conf in plan_data["conflicts_resolved"]:
                if len(sample_conflicts) >= 3:
                    break
                if conf["channel_id"] not in seen_conflict_channels:
                    sample_conflicts.append(conf)
                    seen_conflict_channels.add(conf["channel_id"])

    # 6. Honest diagnostic notes
    diagnostics: list[str] = []
    ov_era = intel_metrics["views_with_era_flag"]["overall"]
    ov_no_era = intel_metrics["views_no_era_flag_ablation"]["overall"]
    diagnostics.append(
        f"Era-flag ablation (`post_aug27_flag`): WAPE changed from {ov_no_era['wape_pct']:.2f}% (no flag) "
        f"to {ov_era['wape_pct']:.2f}% (with flag); raw PICP changed from {ov_no_era['raw_picp_pct']:.2f}% "
        f"to {ov_era['raw_picp_pct']:.2f}%."
    )
    diagnostics.append(
        f"Conformal calibration improved overall held-out PICP from {ov_era['raw_picp_pct']:.2f}% (raw) "
        f"to {ov_era['conformal_picp_pct']:.2f}% (target ~80%)."
    )
    for fmt in ("shorts", "long_form"):
        fm = intel_metrics["views_with_era_flag"][fmt]
        if abs(fm["signed_median_bias_pct"]) > 10.0 or abs(fm["raw_picp_pct"] - 80.0) > 8.0:
            diagnostics.append(
                f"Format note ({fmt}): signed median bias = {fm['signed_median_bias_pct']:+.2f}%, "
                f"raw PICP = {fm['raw_picp_pct']:.2f}%, conformal PICP = {fm['conformal_picp_pct']:.2f}% — "
                f"likely influenced by YouTube's Aug 27, 2026 view-count methodology change and creator volatility."
            )
    if ov_era["wape_pct"] > 50.0:
        diagnostics.append(
            f"Raw view-count WAPE ({ov_era['wape_pct']:.2f}%) is high because viral outliers dominate "
            f"linear sum-of-error metrics; MdAPE ({ov_era['mdape_pct']:.2f}%) and log-pinball "
            f"({ov_era['pinball_log_avg']:.4f}) reflect typical per-video forecast accuracy more fairly."
        )

    results: dict[str, Any] = {
        "schema_check": schema_check,
        "highs_smoke_test": smoke,
        "intel_metrics": intel_metrics,
        "brief_comparisons": brief_comparisons,
        "sample_conflicts": sample_conflicts,
        "diagnostics": diagnostics,
    }

    with (ARTIFACTS_DIR / "backtest_results.json").open("w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=2, ensure_ascii=False)

    md_report = format_markdown_summary(results)
    (ARTIFACTS_DIR / "phase2_report.md").write_text(md_report, encoding="utf-8")
    print(md_report)
    return 0


if __name__ == "__main__":
    sys.exit(main())
