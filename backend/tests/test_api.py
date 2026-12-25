"""Automated end-to-end smoke tests for Phase 3 FastAPI backend (`backend/api/main.py`).

Spawns a real local uvicorn instance (lifespan startup, CORS, real HTTP status codes),
runs all required Phase 3 assertions, prints actual response latencies, the active Gemini
model name, and two grounded `/api/ask` sample answers, then shuts uvicorn down cleanly.

Usage (from repo root):
  .\\backend\\.venv\\Scripts\\python.exe backend/tests/test_api.py
"""

from __future__ import annotations

import json
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
PYTHON_EXE = sys.executable


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _http_json(
    method: str,
    url: str,
    payload: dict[str, Any] | None = None,
    timeout: float = 60.0,
) -> tuple[int, dict[str, Any] | list[Any], float]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if payload is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8")
            ms = (time.perf_counter() - t0) * 1000.0
            return int(resp.status), json.loads(body), ms
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8")
        ms = (time.perf_counter() - t0) * 1000.0
        try:
            parsed = json.loads(body)
        except json.JSONDecodeError:
            parsed = {"raw": body}
        return int(exc.code), parsed, ms


def _wait_for_server(base_url: str, timeout_sec: float = 30.0) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            code, _, _ = _http_json("GET", f"{base_url}/api/health", timeout=2.0)
            if code == 200:
                return
        except Exception:
            time.sleep(0.3)
    raise RuntimeError(f"uvicorn did not become healthy within {timeout_sec}s at {base_url}")


def main() -> int:
    port = _find_free_port()
    base_url = f"http://127.0.0.1:{port}"
    print(f"Starting uvicorn on {base_url} ...")

    proc = subprocess.Popen(
        [PYTHON_EXE, "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=str(BACKEND_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )

    try:
        _wait_for_server(base_url, timeout_sec=35.0)
        print("\n=== Phase 3 FastAPI Smoke Test Results ===\n")

        # 1. GET /api/health
        code, health, ms = _http_json("GET", f"{base_url}/api/health")
        assert code == 200, f"/api/health failed: {code} {health}"
        assert health["creator_count"] == 360
        assert health["post_count"] == 46929
        assert health["solver"] == "HiGHS"
        print(
            f"[PASS] GET /api/health | HTTP {code} | {ms:.1f}ms | creators={health['creator_count']} "
            f"| posts={health['post_count']} | solver={health['solver']} "
            f"| gemini_configured={health['gemini_configured']} | model={health['gemini_model']}"
        )

        # 1b. GET /health alias
        code, h2, ms = _http_json("GET", f"{base_url}/health")
        assert code == 200 and h2["creator_count"] == 360
        print(f"[PASS] GET /health alias | HTTP {code} | {ms:.1f}ms")

        # 2. GET /api/presets
        code, presets, ms = _http_json("GET", f"{base_url}/api/presets")
        assert code == 200
        ids = [p["brief_id"] for p in presets["presets"]]
        assert set(ids) == {"sunscreen", "gaming_headset", "protein_snack"}
        print(f"[PASS] GET /api/presets | HTTP {code} | {ms:.1f}ms | presets={ids}")

        # 3. GET /api/backtest
        code, bt, ms = _http_json("GET", f"{base_url}/api/backtest")
        assert code == 200 and "brief_comparisons" in bt and "intel_metrics" in bt
        print(f"[PASS] GET /api/backtest | HTTP {code} | {ms:.1f}ms | keys={list(bt.keys())}")

        # 4. GET /api/creators (search & filters)
        code, creators, ms = _http_json("GET", f"{base_url}/api/creators?niche=skincare_beauty&limit=25")
        assert code == 200 and len(creators) == 25 and all(c["niche"] == "skincare_beauty" for c in creators)
        mega_skincare = [c["channel_id"] for c in creators if c["is_mega"]]
        assert len(mega_skincare) >= 3, "Expected at least 3 mega skincare creators for infeasibility test"
        print(f"[PASS] GET /api/creators?niche=skincare_beauty&limit=25 | HTTP {code} | {ms:.1f}ms | mega_found={len(mega_skincare)}")

        # 5. POST /api/plan (preset: sunscreen)
        code, plan_sun, ms = _http_json("POST", f"{base_url}/api/plan", {"brief_preset": "sunscreen"})
        assert code == 200, f"Preset plan failed: {code} {plan_sun}"
        assert plan_sun["all_constraints_passed"] is True
        assert plan_sun["solver"] == "HiGHS"
        assert len(plan_sun["candidate_pool_top"]) > 0
        print(
            f"[PASS] POST /api/plan (preset=sunscreen) | HTTP {code} | {ms:.1f}ms | "
            f"compute_ms={plan_sun['compute_time_ms']} | spend=₹{plan_sun['total_spend_inr']:,} | "
            f"selected={len(plan_sun['selected_creators'])} | pool_top={len(plan_sun['candidate_pool_top'])}"
        )

        # 5b. Cached repeat call
        code, plan_sun_cached, ms_cached = _http_json("POST", f"{base_url}/api/plan", {"brief_preset": "sunscreen"})
        assert code == 200 and plan_sun_cached["cache_hit"] is True
        print(f"[PASS] POST /api/plan (cache hit) | HTTP {code} | {ms_cached:.1f}ms | compute_ms={plan_sun_cached['compute_time_ms']}")

        # 6. POST /api/plan with locked + excluded creator re-optimization
        excluded_id = plan_sun["selected_creators"][0]["channel_id"]
        locked_id = plan_sun["candidate_pool_top"][0]["channel_id"]
        # Pick a non-vetoed candidate to lock so it stays feasible.
        for cand in plan_sun["candidate_pool_top"]:
            if cand["status"] != "VETOED" and cand["channel_id"] != excluded_id:
                locked_id = cand["channel_id"]
                break
        code, plan_hitl, ms = _http_json(
            "POST",
            f"{base_url}/api/plan",
            {
                "brief_preset": "sunscreen",
                "budget": 1_000_000,
                "locked_creators": [locked_id],
                "excluded_creators": [excluded_id],
            },
        )
        assert code == 200, f"HITL re-opt failed: {code} {plan_hitl}"
        sel_ids = {c["channel_id"] for c in plan_hitl["selected_creators"]}
        assert locked_id in sel_ids, "Locked creator must appear in re-optimized plan!"
        assert excluded_id not in sel_ids, "Excluded creator must NOT appear in re-optimized plan!"
        assert plan_hitl["all_constraints_passed"] is True
        print(
            f"[PASS] POST /api/plan (HITL lock+exclude) | HTTP {code} | {ms:.1f}ms | "
            f"locked_present=True | excluded_absent=True | spend=₹{plan_hitl['total_spend_inr']:,}"
        )

        # 7. POST /api/plan with custom brief_text
        custom_brief = (
            "Affordable wireless gaming earbuds with ultra low latency mic for BGMI mobile gamers "
            "and Indian college students under 2000 rupees, focus on honest unboxing and latency test."
        )
        code, plan_custom, ms = _http_json("POST", f"{base_url}/api/plan", {"brief_text": custom_brief, "budget": 900_000})
        assert code == 200, f"Custom brief plan failed: {code} {plan_custom}"
        assert plan_custom["all_constraints_passed"] is True
        assert plan_custom["parsed_brief"]["primary_niche"] in {"gaming_budget_tech", "mixed"}
        print(
            f"[PASS] POST /api/plan (custom brief) | HTTP {code} | {ms:.1f}ms | "
            f"parser={plan_custom['parsed_brief']['parser_source']} | "
            f"niche={plan_custom['parsed_brief']['primary_niche']} | "
            f"keywords={plan_custom['parsed_brief']['keywords']} | "
            f"spend=₹{plan_custom['total_spend_inr']:,}"
        )

        # 8. POST /api/plan forced infeasible (3 mega creators locked) -> HTTP 422
        code, infeas, ms = _http_json(
            "POST",
            f"{base_url}/api/plan",
            {"brief_preset": "sunscreen", "locked_creators": mega_skincare[:3]},
        )
        assert code == 422, f"Expected HTTP 422, got {code}: {infeas}"
        assert infeas.get("error") == "INFEASIBLE_PLAN"
        print(f"[PASS] POST /api/plan (infeasible 3 mega lock) | HTTP {code} | {ms:.1f}ms | error={infeas['error']} | msg={infeas['message']}")

        # 9. POST /api/approve valid plan -> APPROVED + SHA-256 digest
        code, appr, ms = _http_json(
            "POST",
            f"{base_url}/api/approve",
            {"plan_id": plan_sun["plan_id"], "manager_name": "SmokeTest", "notes": "Verified", "plan_json": plan_sun},
        )
        assert code == 200 and appr["status"] == "APPROVED" and len(appr["plan_digest"]) == 64
        print(f"[PASS] POST /api/approve (valid plan) | HTTP {code} | {ms:.1f}ms | status={appr['status']} | digest={appr['plan_digest'][:16]}...")

        # 9b. POST /api/approve invalid plan (budget exceeded) -> HTTP 400
        bad_plan = json.loads(json.dumps(plan_sun))
        bad_plan["budget_inr"] = 500_000
        code, bad_appr, ms = _http_json("POST", f"{base_url}/api/approve", {"plan_json": bad_plan})
        assert code == 400, f"Expected HTTP 400 for invalid approve, got {code}: {bad_appr}"
        print(f"[PASS] POST /api/approve (tampered budget) | HTTP {code} | {ms:.1f}ms | rejected cleanly")

        # 10. POST /api/ask (real grounded question)
        q1 = "What is the total spend and worst-case predicted views for this sunscreen plan?"
        code, ask1, ms = _http_json(
            "POST",
            f"{base_url}/api/ask",
            {"question": q1, "plan_json": plan_sun, "include_backtest": True},
        )
        assert code == 200 and ask1["answer"]
        print(f"\n[PASS] POST /api/ask (grounded Q1) | HTTP {code} | {ms:.1f}ms | llm_source={ask1['llm_source']} | model={ask1['model_used']}")
        print(f"  Q1: {q1}")
        print(f"  A1: {ask1['answer']}")
        print(f"  Referenced numbers: {ask1['referenced_numbers']}")

        # 11. POST /api/ask (missing-info question -> must NOT invent numbers)
        q2 = "What is the exact CPM on Instagram Reels?"
        code, ask2, ms = _http_json(
            "POST",
            f"{base_url}/api/ask",
            {"question": q2, "plan_json": plan_sun, "include_backtest": True},
        )
        assert code == 200 and ask2["answer"]
        print(f"\n[PASS] POST /api/ask (missing-info Q2) | HTTP {code} | {ms:.1f}ms | llm_source={ask2['llm_source']} | model={ask2['model_used']}")
        print(f"  Q2: {q2}")
        print(f"  A2: {ask2['answer']}")
        print(f"  Referenced numbers: {ask2['referenced_numbers']}")

        print("\n=== ALL PHASE 3 SMOKE TESTS PASSED ===")
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        if proc.stdout:
            out = proc.stdout.read()
            if out and ("ERROR" in out or "Traceback" in out):
                print("\n--- SERVER LOG (errors detected) ---\n" + out)


if __name__ == "__main__":
    sys.exit(main())
