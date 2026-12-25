"""Orchestrator, Multi-Agent Conflict Resolver, and PuLP 4.4.0 + HiGHS ILP Optimizer.

Combines deterministic outputs from:
  - Agent 1: Trend Scout (`trend_alignment_score`, rising topic evidence)
  - Agent 2: Influencer Intel (LightGBM quantile view forecasts + engagement forecast)
  - Agent 3: Campaign Auditor (IsolationForest Trust Score, TF-IDF Brand Fit, evidence flags)

Resolves inter-agent conflicts deterministically with transparent rationale, then solves
the exact Integer Linear Program using PuLP 4.4.0 native API + HiGHS enforcing all 5 hard
constraints from AGENTS.md:
  1. Total spend <= budget (default ₹10,00,000)
  2. At least 4 creators selected
  3. At most 2 mega creators (>= 10,00,000 subscribers)
  4. At most 3 posts per creator (0 <= p_i <= 3)
  5. At most 35% of budget (₹3,50,000 at ₹10L) on any single creator
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
import pulp

try:
    from engine.pricing import (
        MEGA_THRESHOLD_SUBSCRIBERS,
        format_inr,
        get_price_per_post_inr,
        is_mega_creator,
    )
except ImportError:
    from backend.engine.pricing import (
        MEGA_THRESHOLD_SUBSCRIBERS,
        format_inr,
        get_price_per_post_inr,
        is_mega_creator,
    )

# ---------------------------------------------------------------------------
# Hard Constraints (AGENTS.md)
# ---------------------------------------------------------------------------

DEFAULT_BUDGET_INR = 1_000_000
MIN_CREATORS_SELECTED = 4
MAX_MEGA_CREATORS = 2
MAX_POSTS_PER_CREATOR = 3
MAX_CREATOR_BUDGET_SHARE = 0.35

# ---------------------------------------------------------------------------
# Deterministic Conflict-Resolution Thresholds
# ---------------------------------------------------------------------------

INTEL_HIGH_VIEWS_QUANTILE = 0.65  # Top 35% of brief-eligible candidate pool
AUDITOR_LOW_TRUST_THRESHOLD = 55.0
AUDITOR_VETO_TRUST_THRESHOLD = 35.0
AUDITOR_LOW_TRUST_PENALTY = 0.60

TREND_HIGH_ALIGNMENT_THRESHOLD = 65.0
INTEL_WIDE_UNCERTAINTY_ABS = 2.5
INTEL_WIDE_UNCERTAINTY_QUANTILE = 0.75  # Top quartile
TREND_UNCERTAINTY_PENALTY = 0.80
TREND_UNCERTAINTY_MAX_POSTS = 1

FIT_HIGH_THRESHOLD = 70.0
FIT_TRANSPARENCY_RATE_THRESHOLD = 0.40
FIT_ACTIVITY_PENALTY = 0.72
FIT_ACTIVITY_MAX_POSTS = 1

# ---------------------------------------------------------------------------
# Objective Function Weights (documented transparently in output JSON)
# ---------------------------------------------------------------------------

OBJECTIVE_WEIGHTS: dict[str, Any] = {
    "formula": (
        "downside_weighted_views * fit_multiplier * trend_multiplier * trust_multiplier "
        "* conflict_penalty_factor"
    ),
    "expected_views_weight": 0.60,
    "low_views_weight": 0.40,
    "fit_base": 0.45,
    "fit_slope": 0.55,
    "trend_base": 0.85,
    "trend_slope": 0.30,
    "trust_base": 0.35,
    "trust_slope": 0.65,
}

# ---------------------------------------------------------------------------
# Preset Campaign Briefs (Matching Problem Statement & Collected Niches)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class CampaignBrief:
    brief_id: str
    title: str
    target_niche: str | None
    brief_text: str


PRESET_BRIEFS: dict[str, CampaignBrief] = {
    "sunscreen": CampaignBrief(
        brief_id="sunscreen",
        title="Lightweight Matte Sunscreen SPF 50+ (Skincare & Beauty)",
        target_niche="skincare_beauty",
        brief_text=(
            "Lightweight matte SPF 50+ PA++++ sunscreen formulated for Indian humid summers. "
            "No white cast, non-greasy, sweat-resistant daily wear skincare for oily and "
            "combination Indian skin, Gen Z college students, and young professionals."
        ),
    ),
    "gaming_headset": CampaignBrief(
        brief_id="gaming_headset",
        title="Budget Gaming Headset Under ₹2,500 (Gaming & Budget Tech)",
        target_niche="gaming_budget_tech",
        brief_text=(
            "Budget wireless and wired gaming headset under 2500 rupees with ultra low latency "
            "detachable mic, strong bass, comfortable ear cushions, BGMI mobile and PC gaming "
            "compatibility, unboxing and honest sound test for Indian budget gamers."
        ),
    ),
    "protein_snack": CampaignBrief(
        brief_id="protein_snack",
        title="Clean High-Protein Snack 15g+ (Fitness & Nutrition)",
        target_niche="fitness_nutrition",
        brief_text=(
            "Clean high protein bar and healthy evening snack with 15g plus protein, low sugar, "
            "no artificial fillers, vegetarian gym diet nutrition for Indian gym-goers, runners, "
            "fat loss muscle building plans, and busy college students."
        ),
    ),
}


def resolve_brief(
    brief_id: str | None = None,
    brief_text: str | None = None,
    target_niche: str | None = None,
) -> CampaignBrief:
    """Resolve either a preset brief_id or arbitrary custom brief_text."""
    if brief_id and brief_id in PRESET_BRIEFS and not brief_text:
        return PRESET_BRIEFS[brief_id]
    if brief_text and brief_text.strip():
        return CampaignBrief(
            brief_id=brief_id or "custom",
            title=brief_id or "Custom Campaign Brief",
            target_niche=target_niche,
            brief_text=brief_text.strip(),
        )
    if brief_id and brief_id not in PRESET_BRIEFS:
        raise ValueError(
            f"Unknown brief_id '{brief_id}'. Valid presets: {sorted(PRESET_BRIEFS)}."
        )
    raise ValueError("Provide either a preset brief_id or a non-empty brief_text.")


# ---------------------------------------------------------------------------
# Multi-Agent Conflict Resolution
# ---------------------------------------------------------------------------


def resolve_conflicts(
    candidates_df: pd.DataFrame,
    target_niche: str | None = None,
) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """Deterministically detect & resolve conflicts across the 3 agents.

    Returns:
      - updated `candidates_df` with columns:
        `penalty_factor`, `max_posts_override`, `is_vetoed`, `veto_reason`
      - list of structured conflict dicts
    """
    df = candidates_df.copy()

    if target_niche is not None:
        pool_mask = df["niche"] == target_niche
    else:
        pool_mask = pd.Series(True, index=df.index)

    pool = df[pool_mask]
    high_views_cutoff = (
        float(pool["expected_views"].quantile(INTEL_HIGH_VIEWS_QUANTILE))
        if not pool.empty
        else float(df["expected_views"].quantile(INTEL_HIGH_VIEWS_QUANTILE))
    )
    wide_unc_q75 = (
        float(pool["uncertainty_ratio"].quantile(INTEL_WIDE_UNCERTAINTY_QUANTILE))
        if not pool.empty
        else float(df["uncertainty_ratio"].quantile(INTEL_WIDE_UNCERTAINTY_QUANTILE))
    )
    wide_unc_cutoff = min(INTEL_WIDE_UNCERTAINTY_ABS, max(wide_unc_q75, 1.5))

    penalties: list[float] = []
    max_posts_overrides: list[int] = []
    vetoed_list: list[bool] = []
    veto_reasons: list[str] = []
    conflicts: list[dict[str, Any]] = []

    for _, row in df.iterrows():
        cid = str(row["channel_id"])
        title = str(row["channel_title"])
        niche = str(row["niche"])
        tier = str(row["subscriber_tier"])

        exp_views = float(row["expected_views"])
        unc_ratio = float(row["uncertainty_ratio"])
        trust = float(row["trust_score"])
        severe_anom = bool(row.get("severe_anomaly", False))
        trend_score = float(row["trend_alignment_score"])
        trend_mom_share = float(row.get("trend_momentum_share", 0.0))
        brand_fit = float(row["brand_fit_score"])
        is_dormant = bool(row.get("is_dormant", False))
        hid_likes = float(row["hidden_likes_rate"]) if pd.notna(row.get("hidden_likes_rate")) else 0.0
        dis_comms = (
            float(row["disabled_comments_rate"])
            if pd.notna(row.get("disabled_comments_rate"))
            else 0.0
        )

        penalty = 1.0
        max_posts = MAX_POSTS_PER_CREATOR
        vetoed = False
        veto_msg = ""

        # Record conflicts primarily within the brief-eligible pool (so logs stay crisp & relevant).
        in_pool = bool(target_niche is None or niche == target_niche)

        agent_positions = {
            "trend_scout": (
                f"trend_score={trend_score:.1f}/100, momentum_share={trend_mom_share:.2f}"
            ),
            "influencer_intel": (
                f"expected_views={exp_views:,.0f}, uncertainty_ratio={unc_ratio:.2f}"
            ),
            "campaign_auditor": (
                f"trust_score={trust:.1f}/100, brand_fit={brand_fit:.1f}/100, "
                f"dormant={is_dormant}, hidden_likes={hid_likes:.0%}, disabled_comments={dis_comms:.0%}"
            ),
        }

        # Conflict 1: Intel vs Auditor (high views vs low trust / severe anomaly)
        if exp_views >= high_views_cutoff and (trust < AUDITOR_LOW_TRUST_THRESHOLD or severe_anom):
            if trust < AUDITOR_VETO_TRUST_THRESHOLD:
                vetoed = True
                veto_msg = f"Vetoed: high views ({exp_views:,.0f}) but critical low Trust Score ({trust:.1f} < {AUDITOR_VETO_TRUST_THRESHOLD:.0f})."
                action = "VETO"
                p_applied = 0.0
                penalty = 0.0
                max_posts = 0
                rationale = veto_msg
            else:
                penalty *= AUDITOR_LOW_TRUST_PENALTY
                action = f"RISK_PENALTY ({AUDITOR_LOW_TRUST_PENALTY:.2f}x)"
                p_applied = AUDITOR_LOW_TRUST_PENALTY
                reason_bits = []
                if trust < AUDITOR_LOW_TRUST_THRESHOLD:
                    reason_bits.append(f"Trust Score {trust:.1f} < {AUDITOR_LOW_TRUST_THRESHOLD:.0f}")
                if severe_anom:
                    reason_bits.append("severe anomaly flag")
                rationale = (
                    f"Influencer Intel projects top-35% views ({exp_views:,.0f} >= {high_views_cutoff:,.0f}), "
                    f"but Campaign Auditor flagged {' & '.join(reason_bits)}. Applied risk penalty."
                )

            if in_pool:
                conflicts.append(
                    {
                        "channel_id": cid,
                        "channel_title": title,
                        "niche": niche,
                        "subscriber_tier": tier,
                        "conflict_type": "INTEL_VS_AUDITOR",
                        "agent_positions": agent_positions,
                        "action_taken": action,
                        "penalty_factor": round(p_applied, 3),
                        "max_posts_override": max_posts,
                        "rationale": rationale,
                    }
                )

        # Conflict 2: Trend vs Intel (strong trend alignment vs wide uncertainty or weak momentum)
        if (not vetoed) and trend_score >= TREND_HIGH_ALIGNMENT_THRESHOLD and (
            unc_ratio >= wide_unc_cutoff or trend_mom_share < 0.05
        ):
            penalty *= TREND_UNCERTAINTY_PENALTY
            max_posts = min(max_posts, TREND_UNCERTAINTY_MAX_POSTS)
            why = (
                f"uncertainty_ratio={unc_ratio:.2f} >= {wide_unc_cutoff:.2f}"
                if unc_ratio >= wide_unc_cutoff
                else f"low recent momentum_share={trend_mom_share:.2f}"
            )
            if in_pool:
                conflicts.append(
                    {
                        "channel_id": cid,
                        "channel_title": title,
                        "niche": niche,
                        "subscriber_tier": tier,
                        "conflict_type": "TREND_VS_INTEL",
                        "agent_positions": agent_positions,
                        "action_taken": f"CAP_POSTS_{max_posts}_AND_DISCOUNT ({TREND_UNCERTAINTY_PENALTY:.2f}x)",
                        "penalty_factor": round(TREND_UNCERTAINTY_PENALTY, 3),
                        "max_posts_override": max_posts,
                        "rationale": (
                            f"Trend Scout reports high alignment ({trend_score:.1f}/100 >= {TREND_HIGH_ALIGNMENT_THRESHOLD:.0f}), "
                            f"but Influencer Intel shows unstable forecast ({why}). Capped to {max_posts} post and discounted downside."
                        ),
                    }
                )

        # Conflict 3: Fit vs Activity / Transparency
        low_transp = (
            hid_likes > FIT_TRANSPARENCY_RATE_THRESHOLD
            or dis_comms > FIT_TRANSPARENCY_RATE_THRESHOLD
        )
        if (not vetoed) and brand_fit >= FIT_HIGH_THRESHOLD and (is_dormant or low_transp):
            penalty *= FIT_ACTIVITY_PENALTY
            max_posts = min(max_posts, FIT_ACTIVITY_MAX_POSTS)
            issues = []
            if is_dormant:
                issues.append("posting dormancy")
            if hid_likes > FIT_TRANSPARENCY_RATE_THRESHOLD:
                issues.append(f"hidden likes {hid_likes:.0%} (>40%, transparency warning)")
            if dis_comms > FIT_TRANSPARENCY_RATE_THRESHOLD:
                issues.append(f"disabled comments {dis_comms:.0%} (>40%, transparency warning)")
            if in_pool:
                conflicts.append(
                    {
                        "channel_id": cid,
                        "channel_title": title,
                        "niche": niche,
                        "subscriber_tier": tier,
                        "conflict_type": "FIT_VS_ACTIVITY_TRANSPARENCY",
                        "agent_positions": agent_positions,
                        "action_taken": f"CAP_POSTS_{max_posts}_AND_PENALTY ({FIT_ACTIVITY_PENALTY:.2f}x)",
                        "penalty_factor": round(FIT_ACTIVITY_PENALTY, 3),
                        "max_posts_override": max_posts,
                        "rationale": (
                            f"Strong Brand Fit ({brand_fit:.1f}/100 >= {FIT_HIGH_THRESHOLD:.0f}), "
                            f"but Auditor flagged {', '.join(issues)}. Capped to {max_posts} post and penalized objective."
                        ),
                    }
                )

        penalties.append(round(penalty, 4))
        max_posts_overrides.append(int(max_posts))
        vetoed_list.append(vetoed)
        veto_reasons.append(veto_msg)

    df["penalty_factor"] = penalties
    df["max_posts_override"] = max_posts_overrides
    df["is_vetoed"] = vetoed_list
    df["veto_reason"] = veto_reasons

    # Sort conflicts so vetoes & severe risk penalties appear first.
    severity_rank = {"INTEL_VS_AUDITOR": 0, "FIT_VS_ACTIVITY_TRANSPARENCY": 1, "TREND_VS_INTEL": 2}
    conflicts.sort(
        key=lambda c: (
            0 if c["action_taken"] == "VETO" else 1,
            severity_rank.get(c["conflict_type"], 9),
            c["penalty_factor"],
        )
    )
    return df, conflicts


# ---------------------------------------------------------------------------
# Deterministic Hard-Constraint Verifier
# ---------------------------------------------------------------------------


def verify_constraints(
    selected_creators: list[dict[str, Any]],
    budget_inr: int = DEFAULT_BUDGET_INR,
    min_creators: int = MIN_CREATORS_SELECTED,
    max_mega: int = MAX_MEGA_CREATORS,
    max_posts_per_creator: int = MAX_POSTS_PER_CREATOR,
    max_share: float = MAX_CREATOR_BUDGET_SHARE,
) -> dict[str, dict[str, Any]]:
    """Verify all 5 hard constraints deterministically from exact selected rows."""
    total_spend = sum(int(c["total_cost_inr"]) for c in selected_creators)
    n_selected = len(selected_creators)
    n_mega = sum(1 for c in selected_creators if is_mega_creator(int(c["subscriber_count"])))
    max_posts_actual = max((int(c["posts_allocated"]) for c in selected_creators), default=0)
    max_spend_single = max((int(c["total_cost_inr"]) for c in selected_creators), default=0)
    max_spend_cap = int(round(budget_inr * max_share))

    return {
        "total_budget": {
            "rule": f"Total spend <= {format_inr(budget_inr)}",
            "limit": budget_inr,
            "achieved": total_spend,
            "passed": total_spend <= budget_inr,
            "status": "PASS" if total_spend <= budget_inr else "FAIL",
        },
        "min_creators": {
            "rule": f"Selected creators >= {min_creators}",
            "limit": min_creators,
            "achieved": n_selected,
            "passed": n_selected >= min_creators,
            "status": "PASS" if n_selected >= min_creators else "FAIL",
        },
        "max_mega_creators": {
            "rule": f"Mega creators (>= 10,00,000 subs) <= {max_mega}",
            "limit": max_mega,
            "achieved": n_mega,
            "passed": n_mega <= max_mega,
            "status": "PASS" if n_mega <= max_mega else "FAIL",
        },
        "max_posts_per_creator": {
            "rule": f"Posts per creator <= {max_posts_per_creator}",
            "limit": max_posts_per_creator,
            "achieved": max_posts_actual,
            "passed": max_posts_actual <= max_posts_per_creator,
            "status": "PASS" if max_posts_actual <= max_posts_per_creator else "FAIL",
        },
        "max_single_creator_share": {
            "rule": f"Single creator spend <= {int(max_share * 100)}% ({format_inr(max_spend_cap)})",
            "limit": max_spend_cap,
            "achieved": max_spend_single,
            "achieved_share_pct": round((max_spend_single / max(budget_inr, 1)) * 100.0, 2),
            "passed": max_spend_single <= max_spend_cap,
            "status": "PASS" if max_spend_single <= max_spend_cap else "FAIL",
        },
    }


# ---------------------------------------------------------------------------
# Generic PuLP 4.4.0 + HiGHS ILP Solver (also reused by baselines!)
# ---------------------------------------------------------------------------


def solve_ilp_allocation(
    candidates_df: pd.DataFrame,
    value_per_post: np.ndarray,
    budget_inr: int = DEFAULT_BUDGET_INR,
    min_creators: int = MIN_CREATORS_SELECTED,
    max_mega: int = MAX_MEGA_CREATORS,
    max_posts_per_creator: int = MAX_POSTS_PER_CREATOR,
    max_share: float = MAX_CREATOR_BUDGET_SHARE,
    locked_creators: list[str] | None = None,
    excluded_creators: list[str] | None = None,
    problem_name: str = "spend_it_right_ilp",
) -> dict[str, Any]:
    """Solve exact ILP using PuLP 4.4.0 native API (`add_variable`, `HiGHS`)."""
    locked_set = set(locked_creators or [])
    excluded_set = set(excluded_creators or [])

    overlap = locked_set & excluded_set
    if overlap:
        return {
            "feasible": False,
            "error": f"Creators cannot be both locked and excluded: {sorted(overlap)}",
            "solver": "HiGHS",
            "status": "InfeasibleInput",
        }

    # Pre-validate obvious HITL lock infeasibilities for clear plain-English error messages.
    max_single_cap = int(round(budget_inr * max_share))
    id_to_row = {str(r["channel_id"]): r for _, r in candidates_df.iterrows()}
    missing_locks = [cid for cid in locked_set if cid not in id_to_row]
    if missing_locks:
        return {
            "feasible": False,
            "error": f"Locked creator ID(s) not in eligible candidate pool (possibly vetoed or wrong niche): {sorted(missing_locks)}",
            "solver": "HiGHS",
            "status": "InfeasibleInput",
        }

    locked_mega = sum(
        1 for cid in locked_set if is_mega_creator(int(id_to_row[cid]["subscriber_count"]))
    )
    if locked_mega > max_mega:
        return {
            "feasible": False,
            "error": f"Cannot lock {locked_mega} mega creators (>= 1M subs); hard cap is {max_mega}.",
            "solver": "HiGHS",
            "status": "InfeasibleInput",
        }
    locked_min_spend = sum(
        int(id_to_row[cid]["price_per_post_inr"]) for cid in locked_set
    )
    if locked_min_spend > budget_inr:
        return {
            "feasible": False,
            "error": (
                f"Minimum spend for locked creators ({format_inr(locked_min_spend)}) "
                f"exceeds total budget ({format_inr(budget_inr)})."
            ),
            "solver": "HiGHS",
            "status": "InfeasibleInput",
        }

    prob = pulp.LpProblem(problem_name, pulp.LpMaximize)
    x_vars: dict[int, pulp.LpVariable] = {}
    p_vars: dict[int, pulp.LpVariable] = {}
    obj_terms = []
    budget_terms = []
    select_terms = []
    mega_terms = []

    indices = list(range(len(candidates_df)))
    for i in indices:
        row = candidates_df.iloc[i]
        cid = str(row["channel_id"])
        price = int(row["price_per_post_inr"])
        subs = int(row["subscriber_count"])
        max_p_override = int(row["max_posts_override"]) if "max_posts_override" in row else max_posts_per_creator
        is_vetoed = bool(row["is_vetoed"]) if "is_vetoed" in row else False

        max_p_i = min(max_posts_per_creator, max(0, max_p_override))
        if price > 0:
            max_p_by_share = max_single_cap // price
            max_p_i = min(max_p_i, max_p_by_share)

        x_i = prob.add_variable(f"x_{i}", lowBound=0, upBound=1, cat="Binary")
        p_i = prob.add_variable(f"p_{i}", lowBound=0, upBound=max_p_i, cat="Integer")
        x_vars[i] = x_i
        p_vars[i] = p_i

        # Linking constraints: p_i <= max_p_i * x_i and p_i >= x_i
        prob += p_i <= max_p_i * x_i, f"link_ub_{i}"
        prob += p_i >= x_i, f"link_lb_{i}"

        # Hard constraint 5: single-creator spend <= 35% of budget
        prob += price * p_i <= max_single_cap, f"max_share_{i}"

        if cid in excluded_set or (is_vetoed and cid not in locked_set) or max_p_i == 0:
            prob += x_i == 0, f"exclude_{i}"
        if cid in locked_set:
            if max_p_i == 0:
                return {
                    "feasible": False,
                    "error": f"Locked creator {row['channel_title']} ({cid}) has 0 allowed posts under current constraints.",
                    "solver": "HiGHS",
                    "status": "InfeasibleInput",
                }
            prob += x_i == 1, f"lock_{i}"

        val_i = float(value_per_post[i])
        obj_terms.append(val_i * p_i)
        budget_terms.append(price * p_i)
        select_terms.append(x_i)
        if is_mega_creator(subs):
            mega_terms.append(x_i)

    # Objective
    prob += pulp.lpSum(obj_terms)

    # Hard constraint 1: total budget <= ₹10,00,000
    prob += pulp.lpSum(budget_terms) <= budget_inr, "total_budget"
    # Hard constraint 2: at least 4 creators selected
    prob += pulp.lpSum(select_terms) >= min_creators, "min_creators"
    # Hard constraint 3: at most 2 mega creators (>= 1M subs)
    if mega_terms:
        prob += pulp.lpSum(mega_terms) <= max_mega, "max_mega_creators"

    # Solve with PuLP 4.4.0 native HiGHS interface (no unsupported extra kwargs).
    stats = prob.solve(pulp.HiGHS(msg=False))
    is_optimal = (stats.status == pulp.LpSolveStatus.Optimal) and bool(stats.has_solution)

    solver_meta = {
        "solver": "HiGHS",
        "pulp_version": pulp.__version__,
        "status": str(stats.status_str),
        "optimal": bool(is_optimal),
        "objective": round(float(stats.objective), 2) if stats.objective is not None else None,
        "solve_time_sec": round(float(stats.time), 4) if stats.time is not None else None,
        "mip_gap": round(float(stats.gap_rel), 6) if stats.gap_rel is not None else None,
        "num_variables": int(len(x_vars) + len(p_vars)),
        "num_constraints": int(len(prob.constraints())),
    }

    if not stats.has_solution:
        return {
            "feasible": False,
            "error": (
                f"Optimization infeasible under current constraints/locks (status={stats.status_str}). "
                f"Check budget, locked creators, mega-creator cap ({max_mega}), and exclusions."
            ),
            "solver_meta": solver_meta,
        }

    selected_indices: list[tuple[int, int]] = []
    for i in indices:
        x_val = pulp.value(x_vars[i])
        p_val = pulp.value(p_vars[i])
        if x_val is not None and x_val > 0.5 and p_val is not None and int(round(p_val)) > 0:
            selected_indices.append((i, int(round(p_val))))

    return {
        "feasible": True,
        "selected": selected_indices,
        "solver_meta": solver_meta,
    }


# ---------------------------------------------------------------------------
# Full Campaign Planner
# ---------------------------------------------------------------------------


def build_candidate_table(
    creators_df: pd.DataFrame,
    intel_forecasts_df: pd.DataFrame,
    trend_scores_df: pd.DataFrame,
    trust_df: pd.DataFrame,
    brand_fit_df: pd.DataFrame,
) -> pd.DataFrame:
    """Merge deterministic outputs of all 3 agents onto the 360-creator master table."""
    df = creators_df[
        [
            "channel_id",
            "channel_title",
            "handle",
            "niche",
            "country",
            "subscriber_count",
            "subscriber_tier",
            "price_per_post_inr",
        ]
    ].copy()
    df["is_mega"] = df["subscriber_count"].astype(int).map(is_mega_creator)

    df = df.merge(intel_forecasts_df, on="channel_id", how="left")
    df = df.merge(trend_scores_df, on="channel_id", how="left")
    df = df.merge(
        trust_df[
            [
                "channel_id",
                "trust_score",
                "iso_anomaly_score",
                "iso_is_outlier",
                "peer_imputed_flag",
                "severe_anomaly",
                "is_dormant",
                "has_transparency_warning",
                "hidden_likes_rate",
                "disabled_comments_rate",
                "days_since_last_post",
                "like_ratio_med",
                "comment_ratio_med",
                "spike_p95_med",
                "evidence_flags",
            ]
        ],
        on="channel_id",
        how="left",
    )
    df = df.merge(brand_fit_df, on="channel_id", how="left")
    return df


def plan_campaign(
    brief: CampaignBrief,
    creators_df: pd.DataFrame,
    intel_forecasts_df: pd.DataFrame,
    trend_scores_df: pd.DataFrame,
    trust_df: pd.DataFrame,
    brand_fit_df: pd.DataFrame,
    rising_topics: list[dict[str, Any]] | None = None,
    budget_inr: int = DEFAULT_BUDGET_INR,
    locked_creators: list[str] | None = None,
    excluded_creators: list[str] | None = None,
    restrict_to_target_niche: bool = True,
    as_of_date: str | None = None,
) -> dict[str, Any]:
    """Run conflict resolution + exact PuLP/HiGHS ILP + constraint verification."""
    merged = build_candidate_table(
        creators_df, intel_forecasts_df, trend_scores_df, trust_df, brand_fit_df
    )
    resolved_df, conflicts = resolve_conflicts(merged, target_niche=brief.target_niche)

    if restrict_to_target_niche and brief.target_niche is not None:
        pool_df = resolved_df[resolved_df["niche"] == brief.target_niche].reset_index(drop=True)
    else:
        pool_df = resolved_df.reset_index(drop=True)

    # Risk-adjusted per-post objective value (100% deterministic Python math).
    downside_views = (
        OBJECTIVE_WEIGHTS["expected_views_weight"] * pool_df["expected_views"].to_numpy(dtype=np.float64)
        + OBJECTIVE_WEIGHTS["low_views_weight"] * pool_df["low_views"].to_numpy(dtype=np.float64)
    )
    fit_mult = OBJECTIVE_WEIGHTS["fit_base"] + OBJECTIVE_WEIGHTS["fit_slope"] * (
        pool_df["brand_fit_score"].to_numpy(dtype=np.float64) / 100.0
    )
    trend_mult = OBJECTIVE_WEIGHTS["trend_base"] + OBJECTIVE_WEIGHTS["trend_slope"] * (
        pool_df["trend_alignment_score"].to_numpy(dtype=np.float64) / 100.0
    )
    trust_mult = OBJECTIVE_WEIGHTS["trust_base"] + OBJECTIVE_WEIGHTS["trust_slope"] * (
        pool_df["trust_score"].to_numpy(dtype=np.float64) / 100.0
    )
    penalty = pool_df["penalty_factor"].to_numpy(dtype=np.float64)
    obj_values = np.clip(downside_views * fit_mult * trend_mult * trust_mult * penalty, 0.0, None)

    pool_df = pool_df.copy()
    pool_df["risk_adjusted_value_per_post"] = np.round(obj_values, 2)

    solve_res = solve_ilp_allocation(
        pool_df,
        value_per_post=obj_values,
        budget_inr=budget_inr,
        min_creators=MIN_CREATORS_SELECTED,
        max_mega=MAX_MEGA_CREATORS,
        max_posts_per_creator=MAX_POSTS_PER_CREATOR,
        max_share=MAX_CREATOR_BUDGET_SHARE,
        locked_creators=locked_creators,
        excluded_creators=excluded_creators,
        problem_name=f"spend_it_right_{brief.brief_id}",
    )

    if not solve_res["feasible"]:
        return {
            "brief": {
                "brief_id": brief.brief_id,
                "title": brief.title,
                "target_niche": brief.target_niche,
                "brief_text": brief.brief_text,
            },
            "as_of_date": as_of_date,
            "feasible": False,
            "error": solve_res["error"],
            "solver_meta": solve_res.get("solver_meta"),
            "conflicts_resolved": conflicts,
        }

    selected_creators: list[dict[str, Any]] = []
    for idx, posts_alloc in solve_res["selected"]:
        r = pool_df.iloc[idx]
        price = int(r["price_per_post_inr"])
        total_cost = price * posts_alloc
        selected_creators.append(
            {
                "channel_id": str(r["channel_id"]),
                "channel_title": str(r["channel_title"]),
                "handle": None if pd.isna(r["handle"]) else str(r["handle"]),
                "niche": str(r["niche"]),
                "country": "UNSPECIFIED" if pd.isna(r["country"]) else str(r["country"]),
                "subscriber_count": int(r["subscriber_count"]),
                "subscriber_tier": str(r["subscriber_tier"]),
                "is_mega": bool(r["is_mega"]),
                "price_per_post_inr": price,
                "posts_allocated": int(posts_alloc),
                "total_cost_inr": total_cost,
                "budget_share_pct": round((total_cost / max(budget_inr, 1)) * 100.0, 2),
                "dominant_format": str(r["dominant_format"]),
                "recent_short_share": float(r["recent_short_share"]),
                "forecast_per_post": {
                    "low_views": float(r["low_views"]),
                    "expected_views": float(r["expected_views"]),
                    "high_views": float(r["high_views"]),
                    "expected_engagement": float(r["expected_engagement"]),
                    "uncertainty_ratio": float(r["uncertainty_ratio"]),
                },
                "forecast_total": {
                    "low_views": round(float(r["low_views"]) * posts_alloc, 1),
                    "expected_views": round(float(r["expected_views"]) * posts_alloc, 1),
                    "high_views": round(float(r["high_views"]) * posts_alloc, 1),
                    "expected_engagement": round(float(r["expected_engagement"]) * posts_alloc, 1),
                },
                "scores": {
                    "trust_score": float(r["trust_score"]),
                    "brand_fit_score": float(r["brand_fit_score"]),
                    "tfidf_cosine_sim": float(r["tfidf_cosine_sim"]),
                    "trend_alignment_score": float(r["trend_alignment_score"]),
                    "penalty_factor": float(r["penalty_factor"]),
                    "risk_adjusted_value_per_post": float(r["risk_adjusted_value_per_post"]),
                },
                "trend_matched_topics": list(r["trend_matched_topics"]) if isinstance(r["trend_matched_topics"], list) else [],
                "evidence_flags": list(r["evidence_flags"]) if isinstance(r["evidence_flags"], list) else [],
                "hidden_likes_rate": None if pd.isna(r["hidden_likes_rate"]) else round(float(r["hidden_likes_rate"]), 3),
                "disabled_comments_rate": None if pd.isna(r["disabled_comments_rate"]) else round(float(r["disabled_comments_rate"]), 3),
            }
        )

    selected_creators.sort(key=lambda c: (-c["total_cost_inr"], -c["forecast_total"]["expected_views"]))
    total_spend = sum(c["total_cost_inr"] for c in selected_creators)
    predicted_totals = {
        "low_views": round(sum(c["forecast_total"]["low_views"] for c in selected_creators), 1),
        "expected_views": round(sum(c["forecast_total"]["expected_views"] for c in selected_creators), 1),
        "high_views": round(sum(c["forecast_total"]["high_views"] for c in selected_creators), 1),
        "expected_engagement": round(sum(c["forecast_total"]["expected_engagement"] for c in selected_creators), 1),
        "expected_views_per_1k_inr": round(
            sum(c["forecast_total"]["expected_views"] for c in selected_creators) / max(total_spend / 1000.0, 1e-9),
            1,
        ),
    }
    constraint_checks = verify_constraints(selected_creators, budget_inr=budget_inr)

    return {
        "brief": {
            "brief_id": brief.brief_id,
            "title": brief.title,
            "target_niche": brief.target_niche,
            "brief_text": brief.brief_text,
        },
        "as_of_date": as_of_date,
        "feasible": True,
        "budget_inr": budget_inr,
        "total_spend_inr": total_spend,
        "budget_utilization_pct": round((total_spend / max(budget_inr, 1)) * 100.0, 2),
        "candidate_pool_size": int(len(pool_df)),
        "vetoed_count": int(pool_df["is_vetoed"].sum()),
        "locked_creators": list(locked_creators or []),
        "excluded_creators": list(excluded_creators or []),
        "solver_meta": solve_res["solver_meta"],
        "objective_weights": OBJECTIVE_WEIGHTS,
        "rising_topics": (rising_topics or [])[:8],
        "selected_creators": selected_creators,
        "predicted_totals": predicted_totals,
        "conflicts_resolved_count": len(conflicts),
        "conflicts_resolved": conflicts,
        "constraint_checks": constraint_checks,
        "all_constraints_passed": all(v["passed"] for v in constraint_checks.values()),
    }
