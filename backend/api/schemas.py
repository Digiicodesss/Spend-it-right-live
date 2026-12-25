"""Pydantic v2 request and response schemas for Spend It Right FastAPI."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

NicheLiteral = Literal[
    "skincare_beauty",
    "gaming_budget_tech",
    "fitness_nutrition",
    "mixed",
]
FormatHintLiteral = Literal["short", "long_form", "balanced"]


class ParsedBriefFields(BaseModel):
    """Structured schema enforced for Gemini brief parsing (qualitative fields only)."""

    primary_niche: NicheLiteral
    keywords: list[str] = Field(min_length=3, max_length=12)
    target_audience: str
    tone: str
    format_hint: FormatHintLiteral
    brand_safety_notes: list[str] = Field(default_factory=list)


class ParsedBriefResponse(ParsedBriefFields):
    parser_source: Literal["gemini", "deterministic_fallback", "preset"]
    model_used: str | None = None


class PlanRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    brief_preset: str | None = None
    brief_text: str | None = None
    budget: int = Field(default=1_000_000, ge=5_000, le=100_000_000)
    locked_creators: list[str] = Field(default_factory=list)
    excluded_creators: list[str] = Field(default_factory=list)
    restrict_to_target_niche: bool = True


class ApproveRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    plan_id: str | None = None
    manager_name: str | None = None
    notes: str | None = None
    plan_json: dict[str, Any]


class ApproveResponse(BaseModel):
    status: Literal["APPROVED"]
    plan_id: str
    approved_at: str
    plan_digest: str
    manager_name: str | None = None
    notes: str | None = None
    constraint_checks: dict[str, dict[str, Any]]
    all_constraints_passed: bool


class AskRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    question: str = Field(min_length=2, max_length=1_500)
    plan_json: dict[str, Any]
    include_backtest: bool = True


class AskResponse(BaseModel):
    answer: str
    referenced_numbers: list[str] = Field(default_factory=list)
    llm_source: Literal["gemini", "fallback"]
    model_used: str | None = None
    note: str | None = None


class HealthResponse(BaseModel):
    status: str
    creator_count: int
    post_count: int
    solver: str
    pulp_version: str
    loaded_artifacts: list[str]
    gemini_configured: bool
    gemini_model: str | None = None
    as_of_date: str


class CreatorSummary(BaseModel):
    channel_id: str
    channel_title: str
    handle: str | None = None
    niche: str
    country: str
    subscriber_count: int
    subscriber_tier: str
    is_mega: bool
    price_per_post_inr: int
    fetched_post_count: int
    dominant_format: str | None = None
    expected_views: float | None = None
    trust_score: float | None = None
    hidden_likes_rate: float | None = None
    disabled_comments_rate: float | None = None
