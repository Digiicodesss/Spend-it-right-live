"""Thin `google-genai` wrapper for qualitative brief parsing & grounded plan Q&A.

NON-NEGOTIABLE RULE (AGENTS.md):
  - Gemini must NOT invent, estimate, or extrapolate any numbers.
  - Every numeric value in Q&A answers must come strictly from `plan_json` / `backtest_results`.
  - Uses `google-genai` (NOT deprecated `google-generativeai`).
  - Gracefully falls back deterministically if GEMINI_API_KEY is unset, offline, or rate-limited.
"""

from __future__ import annotations

import json
import logging
import os
import re
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from google import genai
from google.genai import types

try:
    from api.schemas import ParsedBriefFields
    from engine.trend_scout import CUSTOM_STOPWORDS, MULTISPACE_RE, NON_ALPHA_RE
except ImportError:
    from backend.api.schemas import ParsedBriefFields
    from backend.engine.trend_scout import CUSTOM_STOPWORDS, MULTISPACE_RE, NON_ALPHA_RE

log = logging.getLogger("spend_it_right.llm")

BACKEND_DIR = Path(__file__).resolve().parents[1]
ENV_PATH = BACKEND_DIR / ".env"

QA_SYSTEM_INSTRUCTION = (
    "You are a brand-manager strategy assistant for Spend It Right. "
    "Answer strictly using ONLY the exact facts and numbers inside the provided JSON context. "
    "Do NOT invent, estimate, or extrapolate any figure. "
    "If the answer requires data not present in the JSON, explicitly state that it is not "
    "available in the current plan output."
)

BRIEF_SYSTEM_INSTRUCTION = (
    "You are a campaign brief parser for Spend It Right, an Indian YouTube creator optimizer. "
    "Extract ONLY qualitative marketing fields as structured JSON. "
    "Do NOT invent follower counts, budgets, views, engagement rates, or prices. "
    "primary_niche must be one of: 'skincare_beauty', 'gaming_budget_tech', 'fitness_nutrition', 'mixed'. "
    "keywords must contain 5 to 10 concise product/audience terms relevant for search matching. "
    "format_hint must be one of: 'short', 'long_form', 'balanced'."
)

# Keywords for deterministic fallback parsing (no LLM required).
_NICHE_LEXICON: dict[str, tuple[str, ...]] = {
    "skincare_beauty": (
        "sunscreen", "spf", "skincare", "skin", "serum", "moisturizer", "acne", "matte",
        "oily", "dry", "glow", "cleanser", "face", "beauty", "makeup", "dermatologist",
        "white cast", "humid", "lip", "haircare",
    ),
    "gaming_budget_tech": (
        "gaming", "headset", "headphone", "headphones", "earbuds", "mic", "latency", "bass",
        "bgmi", "pc", "keyboard", "mouse", "gadget", "tech", "wireless", "wired", "unboxing",
        "esports", "laptop", "mobile gaming",
    ),
    "fitness_nutrition": (
        "protein", "snack", "bar", "whey", "gym", "workout", "fitness", "nutrition", "diet",
        "healthy", "sugar", "creatine", "muscle", "fat loss", "runner", "running", "calisthenics",
        "peanut butter", "oats", "vegetarian",
    ),
}

_NUMBER_RE = re.compile(r"₹\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?%|\b\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\b\d+\.\d+\b|\b\d{4,}\b")

# Module-level cached client & ordered candidate models (from env or models.list()).
_CLIENT: genai.Client | None = None
_RESOLVED_MODEL: str | None = None
_CANDIDATE_MODELS: list[str] = []
_INIT_ATTEMPTED: bool = False
_REQUEST_TIMEOUT_MS: int = 20_000


def _load_api_key() -> str:
    load_dotenv(dotenv_path=ENV_PATH, override=False)
    key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not key or key == "your_gemini_key_here":
        return ""
    return key


def is_gemini_configured() -> bool:
    return bool(_load_api_key())


def _discover_flash_models(client: genai.Client) -> list[str]:
    """Query `client.models.list()` once and return active Flash text models ordered by reliability."""
    candidates: list[str] = []
    for model in client.models.list():
        raw_name = str(getattr(model, "name", "") or "")
        name = raw_name.removeprefix("models/")
        lower = name.lower()
        if "gemini" not in lower or "flash" not in lower:
            continue
        if any(
            skip in lower
            for skip in (
                "tts", "image", "audio", "live", "embedding", "transcribe",
                "robotics", "computer-use", "thinking-exp", "native-audio",
                "omni", "veo", "imagen",
            )
        ):
            continue
        actions = getattr(model, "supported_actions", None) or getattr(
            model, "supported_generation_methods", None
        )
        if actions and not any("generate" in str(a).lower() for a in actions):
            continue
        candidates.append(name)

    def _rank(name: str) -> tuple[int, int, int, float, str]:
        lower = name.lower()
        is_preview = 1 if ("preview" in lower or "exp" in lower) else 0
        # Deprioritize legacy 2.x models (404 for new keys).
        m = re.search(r"gemini-(\d+(?:\.\d+)?)", lower)
        ver = float(m.group(1)) if m else 0.0
        is_legacy = 1 if ver < 3.0 else 0
        # Prefer Flash-Lite first on free/standard tiers for consistent <2s latency.
        is_non_lite = 0 if "lite" in lower else 1
        return (is_preview, is_legacy, is_non_lite, -ver, name)

    candidates.sort(key=_rank)
    if candidates:
        log.info(
            "Discovered %d Gemini Flash candidates from client.models.list(): primary=%s (all=%s)",
            len(candidates),
            candidates[0],
            candidates,
        )
    return candidates


def get_client_and_model() -> tuple[genai.Client | None, str | None]:
    """Return cached `(genai.Client, model_name)` without crashing if unavailable."""
    global _CLIENT, _RESOLVED_MODEL, _CANDIDATE_MODELS, _INIT_ATTEMPTED
    if _INIT_ATTEMPTED:
        return _CLIENT, _RESOLVED_MODEL

    _INIT_ATTEMPTED = True
    api_key = _load_api_key()
    if not api_key:
        log.warning("GEMINI_API_KEY not configured in %s; using deterministic fallbacks.", ENV_PATH)
        return None, None

    try:
        client = genai.Client(api_key=api_key)
        env_model = (os.getenv("GEMINI_MODEL") or "").strip().removeprefix("models/")
        if env_model:
            _CANDIDATE_MODELS = [env_model]
            _RESOLVED_MODEL = env_model
            log.info("Using GEMINI_MODEL from .env: %s", _RESOLVED_MODEL)
        else:
            _CANDIDATE_MODELS = _discover_flash_models(client)
            if not _CANDIDATE_MODELS:
                log.warning("No active Flash text model returned by client.models.list().")
                return None, None
            _RESOLVED_MODEL = _CANDIDATE_MODELS[0]
        _CLIENT = client
    except Exception as exc:
        log.warning("Gemini initialization failed (%s); falling back gracefully.", exc)
        _CLIENT = None
        _RESOLVED_MODEL = None
        _CANDIDATE_MODELS = []

    return _CLIENT, _RESOLVED_MODEL


def _generate_with_failover(
    client: genai.Client,
    contents: str,
    config_kwargs: dict[str, Any],
) -> tuple[Any, str]:
    """Call Gemini with per-request timeout and automatic failover across discovered Flash models."""
    global _RESOLVED_MODEL
    tried: list[str] = []
    ordered: list[str] = []
    if _RESOLVED_MODEL:
        ordered.append(_RESOLVED_MODEL)
    for m in _CANDIDATE_MODELS:
        if m not in ordered:
            ordered.append(m)

    last_exc: Exception | None = None
    for model_name in ordered[:4]:
        tried.append(model_name)
        try:
            cfg = types.GenerateContentConfig(
                **config_kwargs,
                http_options=types.HttpOptions(timeout=_REQUEST_TIMEOUT_MS),
            )
            resp = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=cfg,
            )
            _RESOLVED_MODEL = model_name
            return resp, model_name
        except Exception as exc:
            last_exc = exc
            log.warning("Gemini model %s failed (%s: %s); trying next candidate.", model_name, type(exc).__name__, str(exc)[:140])
            continue

    raise RuntimeError(f"All Gemini candidate models failed ({tried}): {last_exc}")


def get_configured_model_name() -> str | None:
    _, model = get_client_and_model()
    return model


# ---------------------------------------------------------------------------
# Brief Parsing
# ---------------------------------------------------------------------------


def _deterministic_parse_brief(brief_text: str) -> dict[str, Any]:
    """Deterministic keyword-based fallback parser (zero LLM calls, zero invented numbers)."""
    lower = MULTISPACE_RE.sub(" ", NON_ALPHA_RE.sub(" ", brief_text.lower())).strip()
    scores: dict[str, int] = {}
    for niche, terms in _NICHE_LEXICON.items():
        scores[niche] = sum(1 for t in terms if t in lower)

    best_niche, best_score = max(scores.items(), key=lambda kv: kv[1])
    if best_score == 0:
        primary_niche = "mixed"
    else:
        runners_up = [n for n, s in scores.items() if n != best_niche and s >= best_score]
        primary_niche = "mixed" if runners_up else best_niche

    tokens = [
        tok
        for tok in lower.split()
        if len(tok) >= 3 and tok not in CUSTOM_STOPWORDS and not tok.isdigit()
    ]
    seen: set[str] = set()
    keywords: list[str] = []
    for tok in tokens:
        if tok not in seen:
            seen.add(tok)
            keywords.append(tok)
        if len(keywords) >= 8:
            break
    while len(keywords) < 3:
        keywords.append(primary_niche.replace("_", " "))

    if any(w in lower for w in ("short", "shorts", "reel", "quick")):
        format_hint = "short"
    elif any(w in lower for w in ("review", "unboxing", "deep dive", "long", "comparison", "test")):
        format_hint = "long_form"
    else:
        format_hint = "balanced"

    return {
        "primary_niche": primary_niche,
        "keywords": keywords[:10],
        "target_audience": "Indian YouTube viewers matching brief keywords",
        "tone": "informative and authentic",
        "format_hint": format_hint,
        "brand_safety_notes": ["Verify disclosures (#ad / paid promotion) and recent upload quality."],
        "parser_source": "deterministic_fallback",
        "model_used": None,
    }


def parse_campaign_brief(brief_text: str) -> dict[str, Any]:
    """Parse qualitative fields from a custom campaign brief via `google-genai`."""
    client, model_name = get_client_and_model()
    if client is None or not model_name:
        return _deterministic_parse_brief(brief_text)

    try:
        response, used_model = _generate_with_failover(
            client,
            contents=f"Parse this campaign brief:\n\n{brief_text.strip()}",
            config_kwargs={
                "system_instruction": BRIEF_SYSTEM_INSTRUCTION,
                "temperature": 0.0,
                "response_mime_type": "application/json",
                "response_schema": ParsedBriefFields,
            },
        )
        raw_text = (response.text or "").strip()
        parsed = ParsedBriefFields.model_validate_json(raw_text)
        data = parsed.model_dump()
        data["parser_source"] = "gemini"
        data["model_used"] = used_model
        return data
    except Exception as exc:
        log.warning("Gemini parse_campaign_brief failed (%s); using deterministic fallback.", exc)
        return _deterministic_parse_brief(brief_text)


# ---------------------------------------------------------------------------
# Grounded Plan Q&A
# ---------------------------------------------------------------------------


def _build_compact_context(
    plan_json: dict[str, Any],
    backtest_summary: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Extract a compact, complete factual JSON view of the plan for strict grounding."""
    compact_selected = []
    for c in plan_json.get("selected_creators", []):
        compact_selected.append(
            {
                "channel_id": c.get("channel_id"),
                "channel_title": c.get("channel_title"),
                "niche": c.get("niche"),
                "country": c.get("country"),
                "subscriber_count": c.get("subscriber_count"),
                "subscriber_tier": c.get("subscriber_tier"),
                "is_mega": c.get("is_mega"),
                "price_per_post_inr": c.get("price_per_post_inr"),
                "posts_allocated": c.get("posts_allocated"),
                "total_cost_inr": c.get("total_cost_inr"),
                "budget_share_pct": c.get("budget_share_pct"),
                "dominant_format": c.get("dominant_format"),
                "forecast_per_post": c.get("forecast_per_post"),
                "forecast_total": c.get("forecast_total"),
                "scores": c.get("scores"),
                "trend_matched_topics": c.get("trend_matched_topics"),
                "hidden_likes_rate": c.get("hidden_likes_rate"),
                "disabled_comments_rate": c.get("disabled_comments_rate"),
                "evidence_flags": [
                    f.get("message") for f in (c.get("evidence_flags") or []) if isinstance(f, dict)
                ],
            }
        )

    compact_ctx: dict[str, Any] = {
        "brief": plan_json.get("brief"),
        "parsed_brief": plan_json.get("parsed_brief"),
        "as_of_date": plan_json.get("as_of_date"),
        "budget_inr": plan_json.get("budget_inr"),
        "total_spend_inr": plan_json.get("total_spend_inr"),
        "budget_utilization_pct": plan_json.get("budget_utilization_pct"),
        "solver": plan_json.get("solver_meta") or plan_json.get("solver"),
        "predicted_totals": plan_json.get("predicted_totals"),
        "constraint_checks": plan_json.get("constraint_checks"),
        "all_constraints_passed": plan_json.get("all_constraints_passed"),
        "locked_creators": plan_json.get("locked_creators", []),
        "excluded_creators": plan_json.get("excluded_creators", []),
        "selected_creators": compact_selected,
        "candidate_pool_top": plan_json.get("candidate_pool_top", [])[:20],
        "conflicts_resolved_count": plan_json.get("conflicts_resolved_count", len(plan_json.get("conflicts_resolved", []))),
        "conflicts_resolved": plan_json.get("conflicts_resolved", [])[:15],
        "rising_topics": plan_json.get("rising_topics", [])[:8],
    }

    if backtest_summary:
        # Include compact backtest metrics & lifts (no giant per-creator lists).
        bc_compact: dict[str, Any] = {}
        for bid, bdata in (backtest_summary.get("brief_comparisons") or {}).items():
            bc_compact[bid] = {
                "ai_optimizer_eval": {
                    k: v
                    for k, v in bdata.get("ai_optimizer", {}).get("eval", {}).items()
                    if k != "per_creator"
                },
                "top_followed_eval": {
                    k: v
                    for k, v in bdata.get("top_followed_baseline", {}).get("eval", {}).items()
                    if k != "per_creator"
                },
                "simple_median_eval": {
                    k: v
                    for k, v in bdata.get("simple_median_baseline", {}).get("eval", {}).items()
                    if k != "per_creator"
                },
                "lifts": bdata.get("lifts"),
            }
        compact_ctx["backtest_summary"] = {
            "intel_metrics": backtest_summary.get("intel_metrics"),
            "brief_comparisons": bc_compact,
        }

    return compact_ctx


def _extract_referenced_numbers(answer_text: str) -> list[str]:
    """Extract formatted numbers, INR figures, and percentages cited in the answer."""
    matches = _NUMBER_RE.findall(answer_text)
    seen: set[str] = set()
    ordered: list[str] = []
    for m in matches:
        clean = m.strip()
        if clean and clean not in seen:
            seen.add(clean)
            ordered.append(clean)
    return ordered[:25]


def answer_plan_question(
    question: str,
    plan_json: dict[str, Any],
    backtest_summary: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Answer a brand-manager question strictly grounded in exact plan/backtest JSON."""
    client, model_name = get_client_and_model()
    if client is None or not model_name:
        total_spend = plan_json.get("total_spend_inr")
        pred = plan_json.get("predicted_totals") or {}
        fallback_msg = (
            "Gemini LLM is currently unavailable, so I cannot generate a free-form explanation. "
            f"From deterministic plan JSON only: total_spend_inr={total_spend}, "
            f"low_views={pred.get('low_views')}, expected_views={pred.get('expected_views')}, "
            f"high_views={pred.get('high_views')}."
        )
        return {
            "answer": fallback_msg,
            "referenced_numbers": _extract_referenced_numbers(fallback_msg),
            "llm_source": "fallback",
            "model_used": None,
            "note": "Gemini API unavailable or unconfigured; returned deterministic JSON facts only.",
        }

    compact_ctx = _build_compact_context(plan_json, backtest_summary)
    ctx_str = json.dumps(compact_ctx, ensure_ascii=False)
    prompt = (
        f"CONTEXT JSON (exact authoritative data):\n{ctx_str}\n\n"
        f"USER QUESTION:\n{question.strip()}\n\n"
        "Respond concisely in plain English. Cite exact numbers (using ₹ for INR) directly from the JSON above."
    )

    try:
        response, used_model = _generate_with_failover(
            client,
            contents=prompt,
            config_kwargs={
                "system_instruction": QA_SYSTEM_INSTRUCTION,
                "temperature": 0.0,
            },
        )
        answer_text = (response.text or "").strip()
        if not answer_text:
            raise ValueError("Empty text response from Gemini.")
        return {
            "answer": answer_text,
            "referenced_numbers": _extract_referenced_numbers(answer_text),
            "llm_source": "gemini",
            "model_used": used_model,
            "note": None,
        }
    except Exception as exc:
        log.warning("Gemini answer_plan_question failed (%s); returning fallback.", exc)
        total_spend = plan_json.get("total_spend_inr")
        pred = plan_json.get("predicted_totals") or {}
        fallback_msg = (
            "Gemini LLM is temporarily unavailable (rate-limited or network error). "
            f"Exact deterministic plan JSON summary: total_spend_inr={total_spend}, "
            f"low_views={pred.get('low_views')}, expected_views={pred.get('expected_views')}, "
            f"high_views={pred.get('high_views')}."
        )
        return {
            "answer": fallback_msg,
            "referenced_numbers": _extract_referenced_numbers(fallback_msg),
            "llm_source": "fallback",
            "model_used": model_name,
            "note": f"Fallback triggered: {type(exc).__name__}",
        }
