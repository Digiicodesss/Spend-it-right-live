"""FastAPI backend server for Spend It Right (Phase 3).

Loads pre-trained Phase 2 artifacts & Parquet metadata once at startup via lifespan
so `/api/plan` runs fast (<500ms typically) with exact PuLP 4.4.0 + HiGHS optimization.

Usage (from repo root or /backend):
  uvicorn backend.api.main:app --reload --port 8000
  uvicorn api.main:app --reload --port 8000   (from /backend)
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import pickle
import sys
import time
from collections import OrderedDict
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pulp
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

# Ensure `/backend` is importable whether launched as `backend.api.main` or `api.main`.
_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

load_dotenv(dotenv_path=_BACKEND_DIR / ".env", override=False)

from api.llm_service import (  # noqa: E402
    _deterministic_parse_brief,
    answer_plan_question,
    get_configured_model_name,
    is_gemini_configured,
)
from api.schemas import (  # noqa: E402
    ApproveRequest,
    ApproveResponse,
    AskRequest,
    AskResponse,
    CreatorSummary,
    HealthResponse,
    PlanRequest,
)
from engine import ARTIFACTS_DIR, CREATORS_PATH, POSTS_PATH  # noqa: E402
from engine.campaign_auditor import _clean_brief  # noqa: E402
from engine.influencer_intel import TEST_CUTOFF, InfluencerIntel  # noqa: E402
from engine.trend_scout import (  # noqa: E402
    CUSTOM_STOPWORDS,
    MULTISPACE_RE,
    NON_ALPHA_RE,
    build_text_column,
)
from engine.planner import (  # noqa: E402
    DEFAULT_BUDGET_INR,
    PRESET_BRIEFS,
    CampaignBrief,
    build_candidate_table,
    plan_campaign,
    resolve_conflicts,
    verify_constraints,
)
from engine.pricing import is_mega_creator  # noqa: E402

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("spend_it_right.api")

REQUIRED_ARTIFACTS: tuple[str, ...] = (
    "intel_q10.pkl",
    "intel_q50.pkl",
    "intel_q90.pkl",
    "intel_eng_q50.pkl",
    "intel_metadata.json",
    "backtest_results.json",
    "sample_plan_sunscreen.json",
    "sample_plan_gaming_headset.json",
    "sample_plan_protein_snack.json",
    "trend_scout.pkl",
    "trend_scout_snapshot.json",
    "campaign_auditor.pkl",
    "campaign_auditor_trust.parquet",
)

# ---------------------------------------------------------------------------
# In-memory Application State (loaded once on startup)
# ---------------------------------------------------------------------------

STATE: dict[str, Any] = {}
MAX_PLAN_CACHE = 40


def _build_fast_scoring_indices(
    creators_df: pd.DataFrame,
    pre_test_posts: pd.DataFrame,
    scout: Any,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Precompute cleaned 90d trend text index & TF-IDF brand-fit matrix once at startup."""
    cutoff_ts = scout.cutoff_date or TEST_CUTOFF

    # 1. Trend Scout 90d index: {cid: (niche, n_posts, {is_short_bool: [padded_clean_texts]})}
    t_start = cutoff_ts - pd.Timedelta(days=90)
    rec_90 = pre_test_posts[
        (pre_test_posts["published_at"] >= t_start) & (pre_test_posts["published_at"] < cutoff_ts)
    ].copy()
    rec_90["_clean_text"] = build_text_column(rec_90)
    grouped_90 = {cid: grp for cid, grp in rec_90.groupby("channel_id", sort=False)}
    trend_index_rows: list[tuple[str, str, int, dict[bool, list[str]]]] = []
    for _, crow in creators_df.iterrows():
        cid = str(crow["channel_id"])
        niche = str(crow["niche"])
        grp = grouped_90.get(cid)
        if grp is None or grp.empty:
            trend_index_rows.append((cid, niche, 0, {}))
            continue
        by_fmt: dict[bool, list[str]] = {}
        for is_short_b, f_grp in grp.groupby("is_short", sort=False):
            by_fmt[bool(is_short_b)] = [f" {txt} " for txt in f_grp["_clean_text"].tolist()]
        trend_index_rows.append((cid, niche, int(len(grp)), by_fmt))
    trend_index = {"rows": trend_index_rows, "topics_by_slice": scout.topics_by_slice}

    # 2. Brand Fit 180d (+ <3 fallback last 20 posts) TF-IDF matrix fitted once at startup.
    f_start = cutoff_ts - pd.Timedelta(days=180)
    rec_180 = pre_test_posts[
        (pre_test_posts["published_at"] >= f_start) & (pre_test_posts["published_at"] < cutoff_ts)
    ].copy()
    rec_180["_clean_text"] = build_text_column(rec_180)
    rec_grouped = {cid: g for cid, g in rec_180.groupby("channel_id", sort=False)}
    fb_grouped = {cid: g for cid, g in pre_test_posts.groupby("channel_id", sort=False)}

    docs: list[str] = []
    channel_ids: list[str] = []
    niches: list[str] = []
    for _, crow in creators_df.iterrows():
        cid = str(crow["channel_id"])
        niche = str(crow["niche"])
        g = rec_grouped.get(cid)
        if g is None or len(g) < 3:
            fb = fb_grouped.get(cid)
            if fb is not None and not fb.empty:
                fb_tail = fb.sort_values("published_at").tail(20).copy()
                fb_tail["_clean_text"] = build_text_column(fb_tail)
                doc = " ".join(fb_tail["_clean_text"].tolist())
            else:
                doc = ""
        else:
            doc = " ".join(g["_clean_text"].tolist())
        docs.append(doc)
        channel_ids.append(cid)
        niches.append(niche)

    vectorizer = TfidfVectorizer(
        ngram_range=(1, 2),
        stop_words=sorted(CUSTOM_STOPWORDS),
        min_df=1,
        max_df=0.85,
        max_features=8000,
        token_pattern=r"(?u)\b[a-zA-Z][a-zA-Z0-9]{2,}\b",
        sublinear_tf=True,
    )
    doc_matrix = vectorizer.fit_transform(docs)
    brand_fit_index = {
        "channel_ids": channel_ids,
        "niches": niches,
        "vectorizer": vectorizer,
        "doc_matrix": doc_matrix,
    }
    return trend_index, brand_fit_index


def _score_trend_fast(
    trend_index: dict[str, Any],
    brief_text: str,
    target_niche: str | None,
) -> pd.DataFrame:
    """Exact in-memory Trend Scout scoring using startup-precomputed 90d cleaned texts."""
    brief_tokens: set[str] = set()
    if brief_text:
        cleaned_brief = MULTISPACE_RE.sub(" ", NON_ALPHA_RE.sub(" ", brief_text.lower())).strip()
        brief_tokens = {
            tok for tok in cleaned_brief.split() if len(tok) >= 3 and tok not in CUSTOM_STOPWORDS
        }

    slice_topic_weights: dict[str, list[tuple[str, str, float]]] = {}
    for key, topics in trend_index["topics_by_slice"].items():
        items: list[tuple[str, str, float]] = []
        for t in topics:
            base_w = float(t["trend_score"]) / 100.0
            if brief_tokens and (set(t["term"].split()) & brief_tokens):
                base_w *= 2.0
            items.append((t["term"], f" {t['term']} ", base_w))
        slice_topic_weights[key] = items

    rows: list[dict[str, Any]] = []
    for cid, niche, n_posts, by_fmt in trend_index["rows"]:
        if n_posts == 0:
            rows.append(
                {
                    "channel_id": cid,
                    "trend_alignment_raw": 0.0,
                    "trend_alignment_score": 0.0,
                    "trend_matched_topics": [],
                    "trend_momentum_share": 0.0,
                    "recent_uploads_90d": 0,
                }
            )
            continue

        matched_scores: dict[str, float] = {}
        matching_posts = 0
        eval_niche = target_niche if target_niche is not None else niche
        for is_short_b, padded_list in by_fmt.items():
            key = f"{eval_niche}::{'short' if is_short_b else 'long'}"
            topic_items = slice_topic_weights.get(key)
            if not topic_items:
                continue
            for padded in padded_list:
                post_hit = False
                for term, term_padded, weight in topic_items:
                    if term_padded in padded:
                        prev_w = matched_scores.get(term, 0.0)
                        if weight > prev_w:
                            matched_scores[term] = weight
                        post_hit = True
                if post_hit:
                    matching_posts += 1

        sum_weights = sum(sorted(matched_scores.values(), reverse=True)[:8])
        momentum_share = matching_posts / max(n_posts, 1)
        raw = 0.65 * min(sum_weights / 3.0, 1.5) + 0.35 * momentum_share
        if target_niche is not None and niche != target_niche:
            raw *= 0.65

        top_matched = [
            k for k, _ in sorted(matched_scores.items(), key=lambda kv: kv[1], reverse=True)[:5]
        ]
        rows.append(
            {
                "channel_id": cid,
                "trend_alignment_raw": float(raw),
                "trend_matched_topics": top_matched,
                "trend_momentum_share": round(float(momentum_share), 3),
                "recent_uploads_90d": n_posts,
            }
        )

    out = pd.DataFrame(rows)
    scale_max = max(float(out["trend_alignment_raw"].max()), 1.0)
    out["trend_alignment_score"] = np.round(
        np.clip((out["trend_alignment_raw"] / scale_max) * 100.0, 0.0, 100.0), 2
    )
    return out


def _score_brand_fit_fast(
    brand_fit_index: dict[str, Any],
    brief_text: str,
    target_niche: str | None,
) -> pd.DataFrame:
    """Sub-10ms Brand Fit scoring using the startup-fitted TF-IDF vectorizer & matrix."""
    brief_doc = _clean_brief(brief_text)
    vec = brand_fit_index["vectorizer"]
    brief_vec = vec.transform([brief_doc])
    sims = cosine_similarity(brief_vec, brand_fit_index["doc_matrix"]).ravel()

    sim_scale = max(float(np.quantile(sims, 0.99)), 0.15)
    tfidf_comp = np.clip((sims / sim_scale) * 100.0, 0.0, 100.0)

    channel_ids = brand_fit_index["channel_ids"]
    niches = brand_fit_index["niches"]
    rows: list[dict[str, Any]] = []
    for idx, cid in enumerate(channel_ids):
        niche = niches[idx]
        if target_niche is None:
            niche_bonus = 100.0
            brand_fit = float(tfidf_comp[idx])
        else:
            niche_bonus = 100.0 if niche == target_niche else 15.0
            brand_fit = 0.65 * float(tfidf_comp[idx]) + 0.35 * niche_bonus
        rows.append(
            {
                "channel_id": cid,
                "tfidf_cosine_sim": round(float(sims[idx]), 4),
                "tfidf_fit_component": round(float(tfidf_comp[idx]), 2),
                "niche_match_component": round(float(niche_bonus), 2),
                "brand_fit_score": round(float(np.clip(brand_fit, 0.0, 100.0)), 2),
            }
        )
    return pd.DataFrame(rows)


def _load_startup_state() -> dict[str, Any]:
    missing = [f for f in REQUIRED_ARTIFACTS if not (ARTIFACTS_DIR / f).exists()]
    if missing:
        raise RuntimeError(
            f"Missing required Phase 2 artifacts in {ARTIFACTS_DIR}: {missing}. "
            "Run Phase 2 (`python -m backend.engine.backtest_vs_baseline`) first."
        )

    t0 = time.perf_counter()
    creators_df = pd.read_parquet(CREATORS_PATH)
    posts_df = pd.read_parquet(POSTS_PATH)
    posts_df["published_at"] = pd.to_datetime(posts_df["published_at"], format="ISO8601", utc=True)
    pre_test_posts = posts_df[posts_df["published_at"] < TEST_CUTOFF].copy()

    intel = InfluencerIntel.load_artifacts(ARTIFACTS_DIR)
    with (ARTIFACTS_DIR / "trend_scout.pkl").open("rb") as fh:
        scout = pickle.load(fh)
    with (ARTIFACTS_DIR / "campaign_auditor.pkl").open("rb") as fh:
        auditor = pickle.load(fh)

    # Restore full trust_df (including evidence_flags) from pickled auditor.
    trust_df = auditor.trust_df
    if trust_df is None or trust_df.empty:
        trust_df = auditor.fit_trust(creators_df, pre_test_posts, cutoff_date=TEST_CUTOFF)

    # Precompute creator-level Influencer Intel forecasts strictly < TEST_CUTOFF once.
    intel_forecasts = intel.forecast_creators(
        creators_df, pre_test_posts, as_of_date=TEST_CUTOFF, use_conformal=True
    )

    backtest_results = json.loads((ARTIFACTS_DIR / "backtest_results.json").read_text(encoding="utf-8"))
    sample_plans: dict[str, dict[str, Any]] = {}
    for bid in PRESET_BRIEFS:
        sample_plans[bid] = json.loads(
            (ARTIFACTS_DIR / f"sample_plan_{bid}.json").read_text(encoding="utf-8")
        )

    # Precompute creator lookup table enriched with forecast & trust for `/api/creators`.
    creators_enriched = creators_df.merge(
        intel_forecasts[["channel_id", "dominant_format", "expected_views"]],
        on="channel_id",
        how="left",
    ).merge(
        trust_df[["channel_id", "trust_score", "hidden_likes_rate", "disabled_comments_rate"]],
        on="channel_id",
        how="left",
    )

    # Pre-warm preset trend_scores & brand_fit for instant HITL re-optimization!
    preset_feature_cache: dict[str, tuple[pd.DataFrame, pd.DataFrame, list[dict[str, Any]]]] = {}
    for bid, brief in PRESET_BRIEFS.items():
        t_scores = scout.score_creators(
            creators_df,
            pre_test_posts,
            brief_text=brief.brief_text,
            target_niche=brief.target_niche,
        )
        b_fit = auditor.score_brand_fit(
            creators_df,
            pre_test_posts,
            brief_text=brief.brief_text,
            target_niche=brief.target_niche,
            cutoff_date=TEST_CUTOFF,
        )
        rising = scout.get_rising_topics(niche=brief.target_niche, top_n=10)
        preset_feature_cache[bid] = (t_scores, b_fit, rising)

    # Build fast in-memory text/TF-IDF indices once so custom briefs solve in ~50-100ms.
    trend_index, brand_fit_index = _build_fast_scoring_indices(creators_df, pre_test_posts, scout)

    gemini_model = get_configured_model_name()
    available_solvers = pulp.listSolvers(onlyAvailable=True)
    default_solver = "HiGHS" if "HiGHS" in available_solvers else (available_solvers[0] if available_solvers else "NONE")
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    log.info(
        "Startup complete in %.1fms | creators=%d | posts=%d | artifacts=%d | gemini_model=%s",
        elapsed_ms,
        len(creators_df),
        len(posts_df),
        len(REQUIRED_ARTIFACTS),
        gemini_model,
    )

    return {
        "creators_df": creators_df,
        "creators_enriched": creators_enriched,
        "posts_count": int(len(posts_df)),
        "pre_test_posts": pre_test_posts,
        "intel": intel,
        "intel_forecasts": intel_forecasts,
        "scout": scout,
        "auditor": auditor,
        "trust_df": trust_df,
        "backtest_results": backtest_results,
        "sample_plans": sample_plans,
        "preset_feature_cache": preset_feature_cache,
        "trend_index": trend_index,
        "brand_fit_index": brand_fit_index,
        "plan_cache": OrderedDict(),
        "loaded_artifacts": list(REQUIRED_ARTIFACTS),
        "as_of_date": TEST_CUTOFF.isoformat(),
        "gemini_model": gemini_model,
        "solver_name": default_solver,
        "pulp_version": pulp.__version__,
    }


def _build_candidate_pool_top(
    resolved_df: pd.DataFrame,
    selected_ids: set[str],
    target_niche: str | None,
    restrict_to_target_niche: bool,
    limit: int = 20,
) -> list[dict[str, Any]]:
    """Return top 15–20 non-selected/vetoed candidates so `/api/ask` can explain rejections."""
    if restrict_to_target_niche and target_niche is not None:
        pool = resolved_df[resolved_df["niche"] == target_niche].copy()
    else:
        pool = resolved_df.copy()

    non_sel = pool[~pool["channel_id"].isin(selected_ids)].copy()
    if non_sel.empty:
        return []

    vetoed = non_sel[non_sel["is_vetoed"]].sort_values("expected_views", ascending=False).head(8)
    others = non_sel[~non_sel["is_vetoed"]].sort_values("expected_views", ascending=False).head(limit)
    combined = pd.concat([vetoed, others]).drop_duplicates(subset=["channel_id"]).head(limit)

    items: list[dict[str, Any]] = []
    for _, r in combined.iterrows():
        is_vetoed = bool(r["is_vetoed"])
        if is_vetoed:
            status = "VETOED"
            reason = str(r.get("veto_reason") or "Vetoed by Campaign Auditor.")
        elif float(r.get("penalty_factor", 1.0)) < 1.0:
            status = "NOT_SELECTED_PENALIZED"
            reason = (
                f"Risk/conflict penalty ({float(r['penalty_factor']):.2f}x) or post cap "
                f"({int(r['max_posts_override'])}) lowered risk-adjusted value/₹ vs selected plan."
            )
        else:
            status = "NOT_SELECTED"
            reason = "Outranked on risk-adjusted value per ₹ under current budget and hard constraints."

        items.append(
            {
                "channel_id": str(r["channel_id"]),
                "channel_title": str(r["channel_title"]),
                "niche": str(r["niche"]),
                "subscriber_count": int(r["subscriber_count"]),
                "subscriber_tier": str(r["subscriber_tier"]),
                "is_mega": bool(r["is_mega"]),
                "price_per_post_inr": int(r["price_per_post_inr"]),
                "expected_views": float(r["expected_views"]),
                "low_views": float(r["low_views"]),
                "high_views": float(r["high_views"]),
                "trust_score": float(r["trust_score"]),
                "brand_fit_score": float(r["brand_fit_score"]),
                "trend_alignment_score": float(r["trend_alignment_score"]),
                "penalty_factor": float(r["penalty_factor"]),
                "status": status,
                "reason": reason,
            }
        )
    return items


def _plan_cache_key(
    brief_preset: str | None,
    brief_text: str | None,
    budget: int,
    locked: list[str],
    excluded: list[str],
    restrict_to_niche: bool,
) -> str:
    normalized_text = " ".join((brief_text or "").strip().lower().split())
    payload = json.dumps(
        {
            "preset": brief_preset,
            "text": normalized_text,
            "budget": int(budget),
            "locked": sorted(set(locked)),
            "excluded": sorted(set(excluded)),
            "restrict": bool(restrict_to_niche),
        },
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:20]


def _compute_plan_digest(plan_json: dict[str, Any]) -> str:
    """Deterministic SHA-256 digest of the approved plan's binding quantitative fields."""
    canonical = {
        "brief_id": (plan_json.get("brief") or {}).get("brief_id"),
        "budget_inr": plan_json.get("budget_inr"),
        "total_spend_inr": plan_json.get("total_spend_inr"),
        "selected_creators": [
            {
                "channel_id": c.get("channel_id"),
                "posts_allocated": c.get("posts_allocated"),
                "price_per_post_inr": c.get("price_per_post_inr"),
                "total_cost_inr": c.get("total_cost_inr"),
            }
            for c in sorted(
                plan_json.get("selected_creators") or [],
                key=lambda x: str(x.get("channel_id")),
            )
        ],
        "predicted_totals": plan_json.get("predicted_totals"),
    }
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


# ---------------------------------------------------------------------------
# App Lifecycle & CORS
# ---------------------------------------------------------------------------


@asynccontextmanager
async def lifespan(_app: FastAPI):
    STATE.clear()
    STATE.update(_load_startup_state())
    yield
    STATE.clear()


app = FastAPI(
    title="Spend It Right API",
    version="0.3.0",
    description="Deterministic multi-agent influencer optimization API (Phase 3).",
    lifespan=lifespan,
)

_default_origins = [
    "https://spend-it-right-live.vercel.app",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
]
_extra_origins = [
    o.strip()
    for o in (os.getenv("ALLOWED_ORIGINS") or "").split(",")
    if o.strip()
]
_allowed_origins = list(dict.fromkeys(_default_origins + _extra_origins))
app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_cache_control_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/assets/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif path.startswith("/api/") or path == "/health":
        response.headers.setdefault("Cache-Control", "no-store")
    elif path == "/" or path == "/index.html" or (
        response.headers.get("content-type", "").startswith("text/html")
    ):
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        response.headers["Pragma"] = "no-cache"
    return response


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.get("/health", response_model=HealthResponse, tags=["system"])
@app.get("/api/health", response_model=HealthResponse, tags=["system"])
def health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        creator_count=int(len(STATE["creators_df"])),
        post_count=int(STATE["posts_count"]),
        solver=STATE.get("solver_name", "HiGHS"),
        pulp_version=STATE.get("pulp_version", pulp.__version__),
        loaded_artifacts=STATE["loaded_artifacts"],
        gemini_configured=is_gemini_configured(),
        gemini_model=STATE.get("gemini_model"),
        as_of_date=STATE["as_of_date"],
    )


@app.get("/api/presets", tags=["plans"])
def get_presets() -> dict[str, Any]:
    presets = []
    for bid, brief in PRESET_BRIEFS.items():
        presets.append(
            {
                "brief_id": bid,
                "title": brief.title,
                "target_niche": brief.target_niche,
                "brief_text": brief.brief_text,
                "sample_plan": STATE["sample_plans"].get(bid),
            }
        )
    return {"presets": presets}


@app.get("/api/backtest", tags=["analytics"])
def get_backtest() -> dict[str, Any]:
    return STATE["backtest_results"]


@app.get("/api/creators", response_model=list[CreatorSummary], tags=["creators"])
def list_creators(
    niche: str | None = Query(default=None),
    tier: str | None = Query(default=None),
    search: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=360),
) -> list[CreatorSummary]:
    df = STATE["creators_enriched"]
    if niche:
        df = df[df["niche"] == niche]
    if tier:
        df = df[df["subscriber_tier"] == tier]
    if search:
        q = search.strip().lower()
        title_hit = df["channel_title"].fillna("").str.lower().str.contains(q, regex=False)
        handle_hit = df["handle"].fillna("").str.lower().str.contains(q, regex=False)
        id_hit = df["channel_id"].fillna("").str.lower().str.contains(q, regex=False)
        df = df[title_hit | handle_hit | id_hit]

    df = df.sort_values("subscriber_count", ascending=False).head(limit)
    results: list[CreatorSummary] = []
    for _, r in df.iterrows():
        results.append(
            CreatorSummary(
                channel_id=str(r["channel_id"]),
                channel_title=str(r["channel_title"]),
                handle=None if pd.isna(r["handle"]) else str(r["handle"]),
                niche=str(r["niche"]),
                country="UNSPECIFIED" if pd.isna(r["country"]) else str(r["country"]),
                subscriber_count=int(r["subscriber_count"]),
                subscriber_tier=str(r["subscriber_tier"]),
                is_mega=is_mega_creator(int(r["subscriber_count"])),
                price_per_post_inr=int(r["price_per_post_inr"]),
                fetched_post_count=int(r["fetched_post_count"]),
                dominant_format=None if pd.isna(r["dominant_format"]) else str(r["dominant_format"]),
                expected_views=None if pd.isna(r["expected_views"]) else round(float(r["expected_views"]), 1),
                trust_score=None if pd.isna(r["trust_score"]) else round(float(r["trust_score"]), 2),
                hidden_likes_rate=None if pd.isna(r["hidden_likes_rate"]) else round(float(r["hidden_likes_rate"]), 3),
                disabled_comments_rate=None if pd.isna(r["disabled_comments_rate"]) else round(float(r["disabled_comments_rate"]), 3),
            )
        )
    return results


@app.post("/api/plan", tags=["plans"])
def create_plan(req: PlanRequest):
    t0 = time.perf_counter()

    if not req.brief_preset and not (req.brief_text and req.brief_text.strip()):
        raise HTTPException(
            status_code=400,
            detail="Provide either `brief_preset` or a non-empty `brief_text`.",
        )

    cache_key = _plan_cache_key(
        req.brief_preset,
        req.brief_text,
        req.budget,
        req.locked_creators,
        req.excluded_creators,
        req.restrict_to_target_niche,
    )
    plan_cache: OrderedDict[str, dict[str, Any]] = STATE["plan_cache"]
    if cache_key in plan_cache:
        plan_cache.move_to_end(cache_key)
        cached = dict(plan_cache[cache_key])
        cached["cache_hit"] = True
        cached["compute_time_ms"] = round((time.perf_counter() - t0) * 1000.0, 2)
        return cached

    creators_df = STATE["creators_df"]
    intel_forecasts = STATE["intel_forecasts"]
    scout = STATE["scout"]
    trust_df = STATE["trust_df"]

    parsed_brief: dict[str, Any]
    restrict_niche = req.restrict_to_target_niche

    if req.brief_preset and not (req.brief_text and req.brief_text.strip()):
        if req.brief_preset not in PRESET_BRIEFS:
            raise HTTPException(
                status_code=400,
                detail=f"Unknown brief_preset '{req.brief_preset}'. Valid presets: {sorted(PRESET_BRIEFS)}.",
            )
        brief = PRESET_BRIEFS[req.brief_preset]
        trend_scores, brand_fit, rising = STATE["preset_feature_cache"][req.brief_preset]
        parsed_brief = {
            "primary_niche": brief.target_niche,
            "keywords": [],
            "target_audience": brief.title,
            "tone": "preset brief",
            "format_hint": "balanced",
            "brand_safety_notes": [],
            "parser_source": "preset",
            "model_used": None,
        }
    else:
        raw_text = req.brief_text.strip()
        # Keep LLM strictly out of /api/plan critical path for sub-100ms deterministic solves.
        parsed_brief = _deterministic_parse_brief(raw_text)
        extracted_niche = parsed_brief["primary_niche"]
        target_niche = None if extracted_niche == "mixed" else extracted_niche
        if target_niche is None:
            restrict_niche = False
        enriched_text = f"{raw_text} {' '.join(parsed_brief.get('keywords') or [])}"
        brief = CampaignBrief(
            brief_id=req.brief_preset or "custom",
            title=f"Custom Brief ({extracted_niche})",
            target_niche=target_niche,
            brief_text=enriched_text,
        )
        trend_scores = _score_trend_fast(
            STATE["trend_index"],
            brief_text=enriched_text,
            target_niche=target_niche,
        )
        brand_fit = _score_brand_fit_fast(
            STATE["brand_fit_index"],
            brief_text=enriched_text,
            target_niche=target_niche,
        )
        rising = scout.get_rising_topics(niche=target_niche, top_n=10)

    # Check if any locked creator belongs outside the restricted niche -> surface clearly.
    if restrict_niche and brief.target_niche is not None and req.locked_creators:
        niche_map = creators_df.set_index("channel_id")["niche"].to_dict()
        cross_niche = [
            cid for cid in req.locked_creators if cid in niche_map and niche_map[cid] != brief.target_niche
        ]
        if cross_niche:
            restrict_niche = False

    plan_result = plan_campaign(
        brief=brief,
        creators_df=creators_df,
        intel_forecasts_df=intel_forecasts,
        trend_scores_df=trend_scores,
        trust_df=trust_df,
        brand_fit_df=brand_fit,
        rising_topics=rising,
        budget_inr=req.budget,
        locked_creators=req.locked_creators,
        excluded_creators=req.excluded_creators,
        restrict_to_target_niche=restrict_niche,
        as_of_date=STATE["as_of_date"],
    )

    if not plan_result.get("feasible", False):
        return JSONResponse(
            status_code=422,
            content={
                "error": "INFEASIBLE_PLAN",
                "message": plan_result.get("error", "Optimization infeasible under current constraints."),
                "solver_meta": plan_result.get("solver_meta"),
                "parsed_brief": parsed_brief,
            },
        )

    # Build top non-selected/vetoed candidates so `/api/ask` can answer "Why wasn't X picked?"
    merged = build_candidate_table(creators_df, intel_forecasts, trend_scores, trust_df, brand_fit)
    resolved_df, _ = resolve_conflicts(merged, target_niche=brief.target_niche)
    selected_ids = {c["channel_id"] for c in plan_result["selected_creators"]}
    candidate_pool_top = _build_candidate_pool_top(
        resolved_df,
        selected_ids=selected_ids,
        target_niche=brief.target_niche,
        restrict_to_target_niche=restrict_niche,
        limit=20,
    )

    compute_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    plan_id = f"plan_{brief.brief_id}_{cache_key[:8]}"
    response_payload = dict(plan_result)
    response_payload.update(
        {
            "plan_id": plan_id,
            "parsed_brief": parsed_brief,
            "candidate_pool_top": candidate_pool_top,
            "solver": plan_result["solver_meta"]["solver"],
            "compute_time_ms": compute_ms,
            "cache_hit": False,
        }
    )

    plan_cache[cache_key] = response_payload
    plan_cache.move_to_end(cache_key)
    while len(plan_cache) > MAX_PLAN_CACHE:
        plan_cache.popitem(last=False)
    return response_payload


@app.post("/api/approve", response_model=ApproveResponse, tags=["plans"])
def approve_plan(req: ApproveRequest) -> ApproveResponse:
    plan_json = req.plan_json
    selected = plan_json.get("selected_creators")
    if not isinstance(selected, list) or len(selected) == 0:
        raise HTTPException(
            status_code=400,
            detail="Cannot approve plan: `plan_json.selected_creators` is missing or empty.",
        )

    budget_inr = int(plan_json.get("budget_inr") or DEFAULT_BUDGET_INR)
    checks = verify_constraints(selected, budget_inr=budget_inr)
    all_passed = all(v["passed"] for v in checks.values())
    if not all_passed:
        failed = [k for k, v in checks.items() if not v["passed"]]
        raise HTTPException(
            status_code=400,
            detail=f"Cannot approve plan: hard constraint(s) failed: {failed}.",
        )

    digest = _compute_plan_digest(plan_json)
    plan_id = req.plan_id or str(plan_json.get("plan_id") or f"plan_{digest[:8]}")
    return ApproveResponse(
        status="APPROVED",
        plan_id=plan_id,
        approved_at=datetime.now(timezone.utc).isoformat(),
        plan_digest=digest,
        manager_name=req.manager_name,
        notes=req.notes,
        constraint_checks=checks,
        all_constraints_passed=True,
    )


@app.post("/api/ask", response_model=AskResponse, tags=["llm"])
def ask_plan(req: AskRequest) -> AskResponse:
    bt = STATE["backtest_results"] if req.include_backtest else None
    result = answer_plan_question(
        question=req.question,
        plan_json=req.plan_json,
        backtest_summary=bt,
    )
    return AskResponse(**result)


# ---------------------------------------------------------------------------
# Single-Origin Frontend Serving (built Vite bundle in ../frontend/dist)
# ---------------------------------------------------------------------------

_FRONTEND_DIST = (_BACKEND_DIR.parent / "frontend" / "dist").resolve()
_FRONTEND_ASSETS = _FRONTEND_DIST / "assets"

if _FRONTEND_DIST.is_dir():
    if _FRONTEND_ASSETS.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_FRONTEND_ASSETS)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")

        if full_path:
            candidate = (_FRONTEND_DIST / full_path).resolve()
            if candidate.is_relative_to(_FRONTEND_DIST) and candidate.is_file():
                return FileResponse(candidate)

        index_file = _FRONTEND_DIST / "index.html"
        if not index_file.is_file():
            raise HTTPException(status_code=404, detail="Frontend build not found")
        return FileResponse(index_file)
