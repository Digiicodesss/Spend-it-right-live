"""Quota-safe legal YouTube Data API v3 collector for Spend It Right (Phase 1).

Discovers and collects 350+ Indian creators across 3 niches matching the sample briefs:
  - skincare_beauty      (Skincare & Beauty — Sunscreen)
  - gaming_budget_tech   (Gaming & Budget Tech — Budget Gaming Headset)
  - fitness_nutrition    (Fitness & Nutrition — High-Protein Snack)

Quota safety guarantees:
  - Strictly caps search.list calls at <= 60 (default 54; 18 per niche), comfortably
    within YouTube Data API v3's separate 100 calls/day search bucket.
  - Batches channels.list and videos.list at 50 IDs per call.
  - Fetches up to 4 pages (200 items max) of each channel's Uploads playlist,
    with early exit once >= 60 items cover >= 380 days (buffer above 365 days).
  - Pre-filters channels on playlist timestamps before calling videos.list.
  - Round-robins candidate evaluation across (niche, subscriber_tier) buckets for
    a balanced mix across all 5 tiers (<10k, 10k-50k, 50k-200k, 200k-1M, 1M+).
  - Saves atomic JSON/JSONL checkpoints every 10 evaluated creators so runs resume
    cleanly after Ctrl+C, crashes, or quota exhaustion.

Outputs:
  - backend/data/creators.parquet
  - backend/data/posts.parquet

Usage:
  python -m data_pipeline.collect_youtube
  python -m data_pipeline.collect_youtube --target-creators 360 --max-pages 4
  python -m data_pipeline.collect_youtube --export-only
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
from dotenv import load_dotenv
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError

from .pricing import TIER_ORDER, get_pricing_tier

# ---------------------------------------------------------------------------
# Paths & Constants
# ---------------------------------------------------------------------------

BACKEND_DIR = Path(__file__).resolve().parents[1]
ENV_PATH = BACKEND_DIR / ".env"
DATA_DIR = BACKEND_DIR / "data"
CHECKPOINT_DIR = DATA_DIR / "checkpoints"

CANDIDATES_FILE = CHECKPOINT_DIR / "candidates.json"
STATE_FILE = CHECKPOINT_DIR / "youtube_checkpoint.json"
POSTS_JSONL_FILE = CHECKPOINT_DIR / "posts_checkpoint.jsonl"

CREATORS_OUT = DATA_DIR / "creators.parquet"
POSTS_OUT = DATA_DIR / "posts.parquet"

MAX_SEARCH_CALLS = 60  # Hard safety ceiling (<= 60 calls/day).
MIN_POSTS_PER_CREATOR = 40
MIN_HISTORY_DAYS = 365  # >= 12 months span
EARLY_EXIT_MIN_ITEMS = 60  # Buffer above 40 in case some items are deleted/live.
EARLY_EXIT_MIN_SPAN_DAYS = 380  # Buffer above 365 days.
MAX_PLAYLIST_PAGES = 4  # 4 * 50 = 200 items max per channel.
PLAYLIST_PAGE_SIZE = 50
BATCH_SIZE = 50
CHECKPOINT_EVERY_N = 10
DESCRIPTION_TRUNCATE_CHARS = 1000

NICHES: tuple[str, ...] = (
    "skincare_beauty",
    "gaming_budget_tech",
    "fitness_nutrition",
)

# 18 targeted queries per niche = 54 search.list calls total (strictly <= 60).
# Mixes type="channel" and type="video" across order=("relevance","viewCount","date")
# to discover Indian creators from <10k nano up to 1M+ mega tiers.
SEARCH_QUERIES: dict[str, list[dict[str, str]]] = {
    "skincare_beauty": [
        # Channel discovery (8)
        {"q": "indian skincare sunscreen review", "type": "channel", "order": "relevance"},
        {"q": "indian beauty skincare routine", "type": "channel", "order": "relevance"},
        {"q": "dermatologist india skincare", "type": "channel", "order": "relevance"},
        {"q": "skincare hindi india", "type": "channel", "order": "relevance"},
        {"q": "budget skincare india", "type": "channel", "order": "relevance"},
        {"q": "indian makeup skincare vlog", "type": "channel", "order": "videoCount"},
        {"q": "brown skin skincare india", "type": "channel", "order": "relevance"},
        {"q": "clean beauty skincare india", "type": "channel", "order": "relevance"},
        # Video discovery across tiers (10)
        {"q": "best sunscreen for oily skin india", "type": "video", "order": "viewCount"},
        {"q": "sunscreen review indian skin spf 50", "type": "video", "order": "relevance"},
        {"q": "affordable sunscreen india under 500", "type": "video", "order": "date"},
        {"q": "daily skincare routine india", "type": "video", "order": "date"},
        {"q": "skincare haul nykaa india", "type": "video", "order": "date"},
        {"q": "indian dermatologist sunscreen recommendations", "type": "video", "order": "relevance"},
        {"q": "dry skin sunscreen india hindi", "type": "video", "order": "relevance"},
        {"q": "dot and key minimalist sunscreen review", "type": "video", "order": "date"},
        {"q": "acne prone skin routine india", "type": "video", "order": "viewCount"},
        {"q": "beginner skincare india low budget", "type": "video", "order": "date"},
    ],
    "gaming_budget_tech": [
        # Channel discovery (8)
        {"q": "budget gaming tech india", "type": "channel", "order": "relevance"},
        {"q": "gaming headset review india", "type": "channel", "order": "relevance"},
        {"q": "indian tech review hindi", "type": "channel", "order": "relevance"},
        {"q": "budget pc build gaming india", "type": "channel", "order": "relevance"},
        {"q": "gaming accessories india", "type": "channel", "order": "relevance"},
        {"q": "esports gaming setup india", "type": "channel", "order": "videoCount"},
        {"q": "unboxing gadgets budget india", "type": "channel", "order": "relevance"},
        {"q": "mobile gaming tech india", "type": "channel", "order": "relevance"},
        # Video discovery across tiers (10)
        {"q": "best gaming headset under 2000 india", "type": "video", "order": "viewCount"},
        {"q": "budget gaming headphones review india", "type": "video", "order": "relevance"},
        {"q": "gaming headset under 1000 unboxing india", "type": "video", "order": "date"},
        {"q": "wireless gaming earbuds india review", "type": "video", "order": "date"},
        {"q": "budget gaming setup tour india", "type": "video", "order": "relevance"},
        {"q": "pc gaming accessories under 1500 india", "type": "video", "order": "date"},
        {"q": "bgmi headphones review india hindi", "type": "video", "order": "relevance"},
        {"q": "best budget tech under 3000 india", "type": "video", "order": "viewCount"},
        {"q": "mechanical keyboard mouse budget india", "type": "video", "order": "date"},
        {"q": "cosmic byte redgear headset review", "type": "video", "order": "relevance"},
    ],
    "fitness_nutrition": [
        # Channel discovery (8)
        {"q": "indian fitness nutrition protein", "type": "channel", "order": "relevance"},
        {"q": "gym workout diet india hindi", "type": "channel", "order": "relevance"},
        {"q": "healthy Indian recipes high protein", "type": "channel", "order": "relevance"},
        {"q": "nutritionist dietitian india", "type": "channel", "order": "relevance"},
        {"q": "bodybuilding supplement review india", "type": "channel", "order": "relevance"},
        {"q": "fat loss fitness india", "type": "channel", "order": "videoCount"},
        {"q": "vegetarian protein india fitness", "type": "channel", "order": "relevance"},
        {"q": "home workout calisthenics india", "type": "channel", "order": "relevance"},
        # Video discovery across tiers (10)
        {"q": "best protein bar india review", "type": "video", "order": "viewCount"},
        {"q": "high protein snack india vegetarian", "type": "video", "order": "relevance"},
        {"q": "protein snack review india", "type": "video", "order": "date"},
        {"q": "what i eat in a day high protein india", "type": "video", "order": "date"},
        {"q": "indian whey protein lab test review", "type": "video", "order": "relevance"},
        {"q": "healthy evening snacks high protein hindi", "type": "video", "order": "date"},
        {"q": "budget muscle building diet india", "type": "video", "order": "viewCount"},
        {"q": "protein oats peanut butter review india", "type": "video", "order": "relevance"},
        {"q": "gym beginner diet plan india", "type": "video", "order": "date"},
        {"q": "yoga pilates nutrition india", "type": "video", "order": "date"},
    ],
}

ISO_DURATION_RE = re.compile(
    r"^P(?:(?P<days>\d+)D)?(?:T(?:(?P<hours>\d+)H)?(?:(?P<minutes>\d+)M)?(?:(?P<seconds>\d+)S)?)?$"
)
SHORTS_HASHTAG_RE = re.compile(r"(?:^|\s)#shorts?\b", re.IGNORECASE)

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("collect_youtube")


# ---------------------------------------------------------------------------
# Exceptions
# ---------------------------------------------------------------------------


class QuotaExhaustedError(RuntimeError):
    """Raised when YouTube Data API v3 reports daily quota exhaustion."""


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def parse_iso_duration_sec(raw: str | None) -> int:
    """Convert ISO 8601 duration (e.g. 'PT1H2M15S') into integer seconds."""
    if not raw:
        return 0
    match = ISO_DURATION_RE.match(raw)
    if not match:
        return 0
    days = int(match.group("days") or 0)
    hours = int(match.group("hours") or 0)
    minutes = int(match.group("minutes") or 0)
    seconds = int(match.group("seconds") or 0)
    return days * 86_400 + hours * 3_600 + minutes * 60 + seconds


def parse_rfc3339(raw: str | None) -> datetime | None:
    """Parse RFC 3339 UTC timestamp from YouTube API into timezone-aware datetime."""
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def classify_short(duration_sec: int, title: str, description: str) -> tuple[bool, str]:
    """Classify a video as YouTube Short vs long-form using official API fields.

    YouTube Data API v3 does not expose an explicit `isShort` boolean.
    Rules:
      - duration <= 60s -> Short (`duration<=60s`)
      - 60s < duration <= 180s and `#short`/`#shorts` in title/description -> Short
        (reflecting YouTube's Oct 2024 expansion of Shorts up to 3 minutes)
      - otherwise -> long-form
    """
    if duration_sec > 0 and duration_sec <= 60:
        return True, "duration<=60s"
    if 60 < duration_sec <= 180 and (
        SHORTS_HASHTAG_RE.search(title) or SHORTS_HASHTAG_RE.search(description)
    ):
        return True, "duration<=180s+hashtag"
    return False, "long_form"


def atomic_write_json(path: Path, payload: Any) -> None:
    """Write JSON atomically so interruption never corrupts checkpoints."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    with tmp_path.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)
    os.replace(tmp_path, path)


def load_json_if_exists(path: Path) -> Any | None:
    if not path.exists():
        return None
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def append_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    if not rows:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
        fh.flush()
        os.fsync(fh.fileno())


def batched(seq: list[str], size: int = BATCH_SIZE) -> list[list[str]]:
    return [seq[i : i + size] for i in range(0, len(seq), size)]


def sample_evenly_preserving_window(
    posts: list[dict[str, Any]], max_posts: int
) -> list[dict[str, Any]]:
    """Keep up to `max_posts` posts while preserving oldest, newest, and span.

    Always retains the oldest and newest videos so the >=12-month span stays intact.
    """
    if len(posts) <= max_posts:
        return posts
    if max_posts < 2:
        return posts[:max_posts]

    sorted_posts = sorted(posts, key=lambda p: p["published_at"])
    step = (len(sorted_posts) - 1) / (max_posts - 1)
    indices = sorted({round(i * step) for i in range(max_posts)})
    return [sorted_posts[idx] for idx in indices]


def _extract_http_error_reasons(exc: HttpError) -> set[str]:
    reasons: set[str] = set()
    try:
        body = json.loads(exc.content.decode("utf-8"))
        for err in body.get("error", {}).get("errors", []):
            if "reason" in err:
                reasons.add(str(err["reason"]))
    except Exception:
        pass
    return reasons


def execute_with_retry(request: Any, quota_counter: dict[str, int], unit_cost: int, label: str) -> Any:
    """Execute a Google API request with quota tracking and exponential backoff."""
    max_attempts = 4
    for attempt in range(1, max_attempts + 1):
        try:
            response = request.execute()
            quota_counter["estimated_units"] += unit_cost
            return response
        except HttpError as exc:
            status = getattr(exc.resp, "status", None)
            reasons = _extract_http_error_reasons(exc)
            if status == 403 and (
                "quotaExceeded" in reasons or "dailyLimitExceeded" in reasons
            ):
                raise QuotaExhaustedError(
                    f"YouTube API quota exhausted during {label}: {sorted(reasons)}"
                ) from exc
            if status == 404 and label.startswith("playlistItems"):
                # Some channels have an empty/removed uploads playlist.
                return {"items": []}
            if status in {429, 500, 502, 503, 504} and attempt < max_attempts:
                wait_sec = 2 ** attempt
                log.warning(
                    "Transient HTTP %s during %s (attempt %d/%d); retrying in %ds",
                    status,
                    label,
                    attempt,
                    max_attempts,
                    wait_sec,
                )
                time.sleep(wait_sec)
                continue
            raise


# ---------------------------------------------------------------------------
# Stage 1: Candidate Channel Discovery (<= 60 search.list calls)
# ---------------------------------------------------------------------------


def discover_candidates(
    youtube: Any, quota_counter: dict[str, int], force_refresh: bool = False
) -> dict[str, dict[str, Any]]:
    """Run targeted search.list calls and cache unique candidate channel IDs."""
    total_planned = sum(len(qlist) for qlist in SEARCH_QUERIES.values())

    if not force_refresh:
        cached = load_json_if_exists(CANDIDATES_FILE)
        if cached and cached.get("candidates"):
            cands = cached["candidates"]
            calls_used = int(cached.get("search_calls_used", 0))
            for meta in cands.values():
                if "primary_niche" not in meta:
                    hits = meta.get("niche_hits", {})
                    meta["primary_niche"] = max(
                        NICHES, key=lambda n: (hits.get(n, 0), -NICHES.index(n))
                    )
            log.info(
                "Loaded %d cached candidate channels from %s (search calls used: %d/%d)",
                len(cands),
                CANDIDATES_FILE.name,
                calls_used,
                MAX_SEARCH_CALLS,
            )
            if calls_used < total_planned:
                log.warning(
                    "Cached discovery appears partial (%d/%d planned calls). "
                    "Pass --refresh-candidates only if you need more candidates.",
                    calls_used,
                    total_planned,
                )
            quota_counter["search_calls"] = calls_used
            return cands

    if total_planned > MAX_SEARCH_CALLS:
        raise ValueError(
            f"Planned search.list calls ({total_planned}) exceed hard limit ({MAX_SEARCH_CALLS})."
        )

    candidates: dict[str, dict[str, Any]] = {}
    search_calls_used = 0

    for niche, queries in SEARCH_QUERIES.items():
        niche_found = 0
        for q_spec in queries:
            if search_calls_used >= MAX_SEARCH_CALLS:
                log.warning("Reached hard search.list ceiling (%d). Stopping discovery.", MAX_SEARCH_CALLS)
                break

            search_type = q_spec["type"]
            query_text = q_spec["q"]
            order = q_spec["order"]

            req = youtube.search().list(
                part="snippet",
                q=query_text,
                type=search_type,
                order=order,
                regionCode="IN",
                maxResults=50,
            )
            search_calls_used += 1
            quota_counter["search_calls"] = search_calls_used
            resp = execute_with_retry(req, quota_counter, unit_cost=100, label=f"search:{niche}")

            for item in resp.get("items", []):
                snippet = item.get("snippet", {})
                if search_type == "channel":
                    cid = item.get("id", {}).get("channelId") or snippet.get("channelId")
                else:
                    cid = snippet.get("channelId")
                if not cid:
                    continue

                if cid not in candidates:
                    candidates[cid] = {
                        "channel_id": cid,
                        "niche_hits": {niche: 1},
                        "queries": [query_text],
                    }
                    niche_found += 1
                else:
                    hits = candidates[cid]["niche_hits"]
                    hits[niche] = hits.get(niche, 0) + 1
                    if query_text not in candidates[cid]["queries"]:
                        candidates[cid]["queries"].append(query_text)

            log.info(
                "search.list %2d/%d | %-18s | %-7s | %-9s | new=%3d | total_unique=%4d | %s",
                search_calls_used,
                MAX_SEARCH_CALLS,
                niche,
                search_type,
                order,
                niche_found,
                len(candidates),
                query_text,
            )

            # Save cache incrementally in case discovery is interrupted.
            atomic_write_json(
                CANDIDATES_FILE,
                {
                    "search_calls_used": search_calls_used,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                    "candidates": candidates,
                },
            )

    # Resolve primary niche deterministically (highest hit count, tie-break by NICHES order).
    for cid, meta in candidates.items():
        hits = meta.get("niche_hits", {})
        primary = max(NICHES, key=lambda n: (hits.get(n, 0), -NICHES.index(n)))
        meta["primary_niche"] = primary

    atomic_write_json(
        CANDIDATES_FILE,
        {
            "search_calls_used": search_calls_used,
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "candidates": candidates,
        },
    )
    log.info(
        "Discovery complete: %d unique candidate channels using %d/%d search.list calls.",
        len(candidates),
        search_calls_used,
        MAX_SEARCH_CALLS,
    )
    return candidates


# ---------------------------------------------------------------------------
# Stage 2: Channel Metadata & Tier-Balanced Ordering
# ---------------------------------------------------------------------------


def fetch_channel_metadata(
    youtube: Any,
    channel_ids: list[str],
    candidates: dict[str, dict[str, Any]],
    quota_counter: dict[str, int],
    strict_india_country: bool = False,
) -> tuple[dict[str, dict[str, Any]], Counter[str]]:
    """Fetch subscriber counts, country, and uploads playlist ID in batches of 50."""
    meta_by_id: dict[str, dict[str, Any]] = {}
    skipped: Counter[str] = Counter()

    for batch in batched(channel_ids, BATCH_SIZE):
        req = youtube.channels().list(
            part="snippet,statistics,contentDetails",
            id=",".join(batch),
            maxResults=BATCH_SIZE,
        )
        resp = execute_with_retry(req, quota_counter, unit_cost=1, label="channels.list")

        for item in resp.get("items", []):
            cid = item.get("id")
            snippet = item.get("snippet", {})
            stats = item.get("statistics", {})
            content = item.get("contentDetails", {})
            uploads_id = content.get("relatedPlaylists", {}).get("uploads")

            if not cid or not uploads_id:
                skipped["missing_uploads_playlist"] += 1
                continue
            if stats.get("hiddenSubscriberCount"):
                skipped["hidden_subscribers"] += 1
                continue

            country = (snippet.get("country") or "").upper() or None
            if strict_india_country:
                if country != "IN":
                    skipped["country_not_IN"] += 1
                    continue
            else:
                # Keep explicit IN and blank country (very common for Indian creators);
                # reject channels explicitly registered in a foreign country.
                if country is not None and country != "IN":
                    skipped["explicit_foreign_country"] += 1
                    continue

            video_count = int(stats.get("videoCount", 0) or 0)
            if video_count < MIN_POSTS_PER_CREATOR:
                skipped["total_videos_lt_40"] += 1
                continue

            subs = int(stats.get("subscriberCount", 0) or 0)
            tier = get_pricing_tier(subs)
            cand = candidates.get(cid, {})
            primary_niche = cand.get("primary_niche") or max(
                NICHES,
                key=lambda n: (cand.get("niche_hits", {}).get(n, 0), -NICHES.index(n)),
            )

            meta_by_id[cid] = {
                "channel_id": cid,
                "channel_title": snippet.get("title", ""),
                "handle": snippet.get("customUrl"),
                "niche": primary_niche,
                "country": country,
                "subscriber_count": subs,
                "subscriber_tier": tier.tier_label,
                "price_per_post_inr": tier.price_per_post_inr,
                "channel_view_count": int(stats.get("viewCount", 0) or 0),
                "channel_video_count": video_count,
                "channel_published_at": snippet.get("publishedAt"),
                "default_language": snippet.get("defaultLanguage"),
                "description": (snippet.get("description") or "")[:DESCRIPTION_TRUNCATE_CHARS],
                "uploads_playlist_id": uploads_id,
            }

    return meta_by_id, skipped


def build_balanced_queue(channel_metas: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Round-robin channels across (niche, subscriber_tier) buckets for balanced coverage."""
    buckets: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for meta in channel_metas.values():
        buckets[(meta["niche"], meta["subscriber_tier"])].append(meta)

    # Sort inside each bucket deterministically by channel_id.
    for key in buckets:
        buckets[key].sort(key=lambda m: m["channel_id"])

    # Interleave: iterate tiers then niches so every round covers all niches & all tiers.
    bucket_keys = [(niche, tier) for tier in TIER_ORDER for niche in NICHES]
    queue: list[dict[str, Any]] = []
    round_idx = 0
    while True:
        added_this_round = False
        for key in bucket_keys:
            items = buckets.get(key)
            if items and round_idx < len(items):
                queue.append(items[round_idx])
                added_this_round = True
        if not added_this_round:
            break
        round_idx += 1
    return queue


# ---------------------------------------------------------------------------
# Stage 3: Uploads Playlist + Batched Video Stats Fetching
# ---------------------------------------------------------------------------


def fetch_upload_ids_and_timestamps(
    youtube: Any,
    uploads_playlist_id: str,
    quota_counter: dict[str, int],
    max_pages: int = MAX_PLAYLIST_PAGES,
) -> list[tuple[str, datetime]]:
    """Fetch up to `max_pages` (200 max) upload video IDs & publishedAt timestamps.

    Stops early once we have >= EARLY_EXIT_MIN_ITEMS items spanning >= EARLY_EXIT_MIN_SPAN_DAYS.
    """
    items: list[tuple[str, datetime]] = []
    seen_ids: set[str] = set()
    page_token: str | None = None

    for page in range(1, max_pages + 1):
        req = youtube.playlistItems().list(
            part="contentDetails",
            playlistId=uploads_playlist_id,
            maxResults=PLAYLIST_PAGE_SIZE,
            pageToken=page_token,
        )
        resp = execute_with_retry(
            req, quota_counter, unit_cost=1, label=f"playlistItems:p{page}"
        )

        for entry in resp.get("items", []):
            cd = entry.get("contentDetails", {})
            vid = cd.get("videoId")
            pub_dt = parse_rfc3339(cd.get("videoPublishedAt"))
            if vid and pub_dt and vid not in seen_ids:
                seen_ids.add(vid)
                items.append((vid, pub_dt))

        # Check early-exit condition after each page.
        if len(items) >= EARLY_EXIT_MIN_ITEMS:
            dts = [dt for _, dt in items]
            span_days = (max(dts) - min(dts)).days
            if span_days >= EARLY_EXIT_MIN_SPAN_DAYS:
                break

        page_token = resp.get("nextPageToken")
        if not page_token:
            break

    return items


def fetch_video_details(
    youtube: Any,
    video_ids: list[str],
    channel_id: str,
    niche: str,
    collected_at_iso: str,
    quota_counter: dict[str, int],
) -> list[dict[str, Any]]:
    """Fetch detailed metadata, duration, and engagement metrics for video IDs."""
    posts: list[dict[str, Any]] = []
    for batch in batched(video_ids, BATCH_SIZE):
        req = youtube.videos().list(
            part="snippet,contentDetails,statistics,status",
            id=",".join(batch),
            maxResults=BATCH_SIZE,
        )
        resp = execute_with_retry(req, quota_counter, unit_cost=1, label="videos.list")

        for item in resp.get("items", []):
            vid = item.get("id")
            snippet = item.get("snippet", {})
            cd = item.get("contentDetails", {})
            stats = item.get("statistics", {})
            status = item.get("status", {})

            if not vid:
                continue
            # Exclude live/upcoming broadcasts with incomplete stats.
            if snippet.get("liveBroadcastContent") in {"live", "upcoming"}:
                continue
            # Require finalized public viewCount so we never fabricate metrics.
            if "viewCount" not in stats:
                continue

            pub_dt = parse_rfc3339(snippet.get("publishedAt"))
            if pub_dt is None:
                continue

            duration_sec = parse_iso_duration_sec(cd.get("duration"))
            if duration_sec <= 0:
                continue

            title = snippet.get("title") or ""
            description = snippet.get("description") or ""
            is_short, short_reason = classify_short(duration_sec, title, description)

            likes_hidden = "likeCount" not in stats
            comments_disabled = "commentCount" not in stats

            posts.append(
                {
                    "video_id": vid,
                    "channel_id": channel_id,
                    "niche": niche,
                    "title": title,
                    "description": description[:DESCRIPTION_TRUNCATE_CHARS],
                    "tags_json": json.dumps(snippet.get("tags") or [], ensure_ascii=False),
                    "category_id": snippet.get("categoryId"),
                    "published_at": pub_dt.isoformat(),
                    "duration_sec": int(duration_sec),
                    "is_short": bool(is_short),
                    "short_classification_reason": short_reason,
                    "view_count": int(stats["viewCount"]),
                    "like_count": None if likes_hidden else int(stats["likeCount"]),
                    "likes_hidden": likes_hidden,
                    "comment_count": None if comments_disabled else int(stats["commentCount"]),
                    "comments_disabled": comments_disabled,
                    "default_language": snippet.get("defaultLanguage"),
                    "default_audio_language": snippet.get("defaultAudioLanguage"),
                    "made_for_kids": bool(status.get("madeForKids", False)),
                    "caption": str(cd.get("caption", "false")).lower() == "true",
                    "collected_at": collected_at_iso,
                }
            )

    return posts


# ---------------------------------------------------------------------------
# Checkpoint Loading / Saving & Parquet Export
# ---------------------------------------------------------------------------


def load_state() -> dict[str, Any]:
    existing = load_json_if_exists(STATE_FILE)
    if existing:
        return existing
    return {
        "evaluated_channel_ids": [],
        "accepted_creators": {},
        "rejected_reasons": {},
        "estimated_units_total": 0,
        "search_calls_used": 0,
        "updated_at": None,
    }


def save_state(state: dict[str, Any], pending_posts: list[dict[str, Any]]) -> None:
    if pending_posts:
        append_jsonl(POSTS_JSONL_FILE, pending_posts)
        pending_posts.clear()
    state["updated_at"] = datetime.now(timezone.utc).isoformat()
    atomic_write_json(STATE_FILE, state)


def export_parquet(state: dict[str, Any]) -> None:
    """Reconcile checkpoints into clean, deduplicated creators.parquet & posts.parquet."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    accepted_creators: dict[str, dict[str, Any]] = state.get("accepted_creators", {})

    if not accepted_creators:
        log.warning("No accepted creators in checkpoint; nothing to export.")
        return

    posts_by_vid: dict[str, dict[str, Any]] = {}
    if POSTS_JSONL_FILE.exists():
        with POSTS_JSONL_FILE.open("r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                row = json.loads(line)
                if row["channel_id"] in accepted_creators:
                    posts_by_vid[row["video_id"]] = row

    if not posts_by_vid:
        log.warning("No posts found in %s; nothing to export.", POSTS_JSONL_FILE.name)
        return

    posts_df = pd.DataFrame(list(posts_by_vid.values()))
    posts_df["published_at"] = pd.to_datetime(posts_df["published_at"], format="ISO8601", utc=True)
    posts_df["collected_at"] = pd.to_datetime(posts_df["collected_at"], format="ISO8601", utc=True)
    posts_df["duration_sec"] = posts_df["duration_sec"].astype("int64")
    posts_df["view_count"] = posts_df["view_count"].astype("int64")
    posts_df["like_count"] = pd.array(posts_df["like_count"], dtype="Int64")
    posts_df["comment_count"] = pd.array(posts_df["comment_count"], dtype="Int64")
    posts_df["is_short"] = posts_df["is_short"].astype("bool")
    posts_df["likes_hidden"] = posts_df["likes_hidden"].astype("bool")
    posts_df["comments_disabled"] = posts_df["comments_disabled"].astype("bool")
    posts_df["made_for_kids"] = posts_df["made_for_kids"].astype("bool")
    posts_df["caption"] = posts_df["caption"].astype("bool")

    # Recompute exact creator summary metrics from the deduplicated posts dataframe.
    creator_rows: list[dict[str, Any]] = []
    valid_channel_ids: set[str] = set()
    grouped = posts_df.groupby("channel_id", sort=False)

    for cid, meta in accepted_creators.items():
        if cid not in grouped.groups:
            continue
        grp = grouped.get_group(cid)
        post_count = int(len(grp))
        earliest = grp["published_at"].min()
        latest = grp["published_at"].max()
        span_days = int((latest - earliest).days)
        if post_count < MIN_POSTS_PER_CREATOR or span_days < MIN_HISTORY_DAYS:
            log.warning(
                "Dropping %s on export (posts=%d, span_days=%d)", cid, post_count, span_days
            )
            continue

        short_count = int(grp["is_short"].sum())
        tier = get_pricing_tier(int(meta["subscriber_count"]))
        row = dict(meta)
        row["subscriber_tier"] = tier.tier_label
        row["price_per_post_inr"] = tier.price_per_post_inr
        row["fetched_post_count"] = post_count
        row["short_post_count"] = short_count
        row["long_form_post_count"] = post_count - short_count
        row["earliest_post_at"] = earliest
        row["latest_post_at"] = latest
        row["history_span_days"] = span_days
        creator_rows.append(row)
        valid_channel_ids.add(cid)

    # Ensure strict referential integrity.
    posts_df = posts_df[posts_df["channel_id"].isin(valid_channel_ids)].copy()
    posts_df = posts_df.sort_values(["channel_id", "published_at"]).reset_index(drop=True)

    creators_df = pd.DataFrame(creator_rows)
    creators_df["channel_published_at"] = pd.to_datetime(
        creators_df["channel_published_at"], format="ISO8601", utc=True
    )
    creators_df["earliest_post_at"] = pd.to_datetime(
        creators_df["earliest_post_at"], format="ISO8601", utc=True
    )
    creators_df["latest_post_at"] = pd.to_datetime(
        creators_df["latest_post_at"], format="ISO8601", utc=True
    )
    creators_df["collected_at"] = pd.to_datetime(
        creators_df["collected_at"], format="ISO8601", utc=True
    )
    for col in [
        "subscriber_count",
        "price_per_post_inr",
        "channel_view_count",
        "channel_video_count",
        "fetched_post_count",
        "short_post_count",
        "long_form_post_count",
        "history_span_days",
    ]:
        creators_df[col] = creators_df[col].astype("int64")
    creators_df = creators_df.sort_values(["niche", "subscriber_count"], ascending=[True, False]).reset_index(drop=True)

    creators_df.to_parquet(CREATORS_OUT, index=False)
    posts_df.to_parquet(POSTS_OUT, index=False)

    log.info(
        "Exported %d valid creators -> %s", len(creators_df), CREATORS_OUT
    )
    log.info(
        "Exported %d posts -> %s", len(posts_df), POSTS_OUT
    )
    log.info("Niche counts: %s", creators_df["niche"].value_counts().to_dict())
    log.info("Tier counts:  %s", creators_df["subscriber_tier"].value_counts().to_dict())


# ---------------------------------------------------------------------------
# Main CLI
# ---------------------------------------------------------------------------


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Collect legal YouTube Data API v3 creator dataset.")
    parser.add_argument(
        "--target-creators",
        type=int,
        default=360,
        help="Target number of valid creators (>=40 posts & >=365 days span). Default: 360.",
    )
    parser.add_argument(
        "--per-niche-cap",
        type=int,
        default=140,
        help="Soft cap per niche so niches remain balanced once target is approached. Default: 140.",
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=MAX_PLAYLIST_PAGES,
        help="Max playlistItems pages per channel (50 items/page, max 4). Default: 4.",
    )
    parser.add_argument(
        "--max-posts-per-channel",
        type=int,
        default=200,
        help="Maximum posts kept per valid channel (evenly sampled if exceeded). Default: 200.",
    )
    parser.add_argument(
        "--strict-india-country",
        action="store_true",
        help="Require snippet.country == 'IN' (by default blank country is also accepted).",
    )
    parser.add_argument(
        "--refresh-candidates",
        action="store_true",
        help="Ignore cached candidates.json and re-run search.list discovery.",
    )
    parser.add_argument(
        "--export-only",
        action="store_true",
        help="Skip API calls and export Parquet files from existing checkpoints.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.max_pages < 1 or args.max_pages > MAX_PLAYLIST_PAGES:
        log.error("--max-pages must be between 1 and %d", MAX_PLAYLIST_PAGES)
        return 2

    state = load_state()
    if args.export_only:
        export_parquet(state)
        return 0

    load_dotenv(dotenv_path=ENV_PATH)
    api_key = (os.getenv("YOUTUBE_API_KEY") or "").strip()
    if not api_key or api_key == "your_youtube_key_here":
        log.error(
            "YOUTUBE_API_KEY is missing or still set to placeholder in %s. "
            "Paste your real YouTube Data API v3 key and re-run.",
            ENV_PATH,
        )
        return 1

    youtube = build("youtube", "v3", developerKey=api_key, cache_discovery=False)
    quota_counter: dict[str, int] = {"estimated_units": 0, "search_calls": 0}
    pending_posts: list[dict[str, Any]] = []

    evaluated_set: set[str] = set(state.get("evaluated_channel_ids", []))
    accepted_creators: dict[str, dict[str, Any]] = state.setdefault("accepted_creators", {})
    rejected_reasons: dict[str, int] = state.setdefault("rejected_reasons", {})

    def bump_reject(reason: str) -> None:
        rejected_reasons[reason] = rejected_reasons.get(reason, 0) + 1

    processed_since_checkpoint = 0
    collected_at_iso = datetime.now(timezone.utc).isoformat()

    try:
        # 1. Discover candidates (cached after first run)
        candidates = discover_candidates(
            youtube, quota_counter, force_refresh=args.refresh_candidates
        )
        state["search_calls_used"] = quota_counter["search_calls"]

        remaining_ids = [cid for cid in candidates if cid not in evaluated_set]
        log.info(
            "Candidates=%d | already_evaluated=%d | already_accepted=%d | remaining=%d",
            len(candidates),
            len(evaluated_set),
            len(accepted_creators),
            len(remaining_ids),
        )

        if len(accepted_creators) >= args.target_creators:
            log.info("Already reached target (%d/%d). Exporting Parquet.", len(accepted_creators), args.target_creators)
            export_parquet(state)
            return 0

        # 2. Batch-fetch channel metadata for remaining candidates
        channel_metas, meta_skipped = fetch_channel_metadata(
            youtube,
            remaining_ids,
            candidates,
            quota_counter,
            strict_india_country=args.strict_india_country,
        )
        for reason, cnt in meta_skipped.items():
            rejected_reasons[reason] = rejected_reasons.get(reason, 0) + cnt
        # Mark metadata-rejected candidates as evaluated so we never re-query them.
        for cid in remaining_ids:
            if cid not in channel_metas:
                evaluated_set.add(cid)

        queue = build_balanced_queue(channel_metas)
        log.info(
            "Qualified for playlist inspection: %d channels (meta_skipped=%s)",
            len(queue),
            dict(meta_skipped),
        )

        niche_counts = Counter(c["niche"] for c in accepted_creators.values())

        # 3. Inspect uploads playlist + video stats
        for idx, meta in enumerate(queue, start=1):
            if len(accepted_creators) >= args.target_creators:
                log.info("Target reached: %d valid creators collected!", len(accepted_creators))
                break

            niche = meta["niche"]
            if niche_counts[niche] >= args.per_niche_cap and any(
                niche_counts[n] < args.per_niche_cap for n in NICHES
            ):
                # Keep balanced across niches while others still have room.
                continue

            cid = meta["channel_id"]
            evaluated_set.add(cid)
            processed_since_checkpoint += 1

            upload_items = fetch_upload_ids_and_timestamps(
                youtube, meta["uploads_playlist_id"], quota_counter, max_pages=args.max_pages
            )
            if len(upload_items) < MIN_POSTS_PER_CREATOR:
                bump_reject("playlist_items_lt_40")
            else:
                dts = [dt for _, dt in upload_items]
                span_days = (max(dts) - min(dts)).days
                if span_days < MIN_HISTORY_DAYS:
                    bump_reject("playlist_span_lt_365d")
                else:
                    vid_ids = [vid for vid, _ in upload_items]
                    posts = fetch_video_details(
                        youtube,
                        vid_ids,
                        cid,
                        niche,
                        collected_at_iso,
                        quota_counter,
                    )
                    if len(posts) < MIN_POSTS_PER_CREATOR:
                        bump_reject("valid_videos_lt_40")
                    else:
                        if len(posts) > args.max_posts_per_channel:
                            posts = sample_evenly_preserving_window(posts, args.max_posts_per_channel)

                        post_dts = [parse_rfc3339(p["published_at"]) for p in posts]
                        post_dts = [dt for dt in post_dts if dt is not None]
                        final_span = (max(post_dts) - min(post_dts)).days if post_dts else 0
                        if final_span < MIN_HISTORY_DAYS:
                            bump_reject("valid_video_span_lt_365d")
                        else:
                            short_count = sum(1 for p in posts if p["is_short"])
                            creator_record = dict(meta)
                            creator_record.update(
                                {
                                    "fetched_post_count": len(posts),
                                    "short_post_count": short_count,
                                    "long_form_post_count": len(posts) - short_count,
                                    "earliest_post_at": min(post_dts).isoformat(),
                                    "latest_post_at": max(post_dts).isoformat(),
                                    "history_span_days": final_span,
                                    "collected_at": collected_at_iso,
                                }
                            )
                            accepted_creators[cid] = creator_record
                            pending_posts.extend(posts)
                            niche_counts[niche] += 1
                            log.info(
                                "ACCEPTED %3d/%d | %-18s | %-8s | subs=%9d | posts=%3d (shorts=%3d) | span=%4dd | %s",
                                len(accepted_creators),
                                args.target_creators,
                                niche,
                                meta["subscriber_tier"],
                                meta["subscriber_count"],
                                len(posts),
                                short_count,
                                final_span,
                                meta["channel_title"][:40],
                            )

            if processed_since_checkpoint >= CHECKPOINT_EVERY_N:
                state["evaluated_channel_ids"] = sorted(evaluated_set)
                state["estimated_units_total"] = int(state.get("estimated_units_total", 0)) + quota_counter["estimated_units"]
                quota_counter["estimated_units"] = 0
                save_state(state, pending_posts)
                processed_since_checkpoint = 0
                log.info(
                    "Checkpoint saved | checked=%d/%d | accepted=%d | niches=%s",
                    idx,
                    len(queue),
                    len(accepted_creators),
                    dict(niche_counts),
                )

    except QuotaExhaustedError as exc:
        log.error("%s", exc)
        log.error("Progress saved safely. Re-run tomorrow to resume from checkpoint.")
    except KeyboardInterrupt:
        log.warning("Interrupted by user. Flushing checkpoint before exit...")
    finally:
        state["evaluated_channel_ids"] = sorted(evaluated_set)
        state["estimated_units_total"] = int(state.get("estimated_units_total", 0)) + quota_counter["estimated_units"]
        save_state(state, pending_posts)

    log.info(
        "Run finished | accepted=%d | rejected_summary=%s | search_calls=%d/%d | est_units_total=%d",
        len(accepted_creators),
        dict(rejected_reasons),
        state.get("search_calls_used", 0),
        MAX_SEARCH_CALLS,
        state.get("estimated_units_total", 0),
    )

    export_parquet(state)
    return 0


if __name__ == "__main__":
    sys.exit(main())
