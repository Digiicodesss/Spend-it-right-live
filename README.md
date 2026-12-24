# Spend It Right — AI Influencer Allocation Studio

**EnCode, Udgam '27 (E-Cell IIT Guwahati × Live2.ai)**

Deterministic multi-agent influencer budget optimizer combining real YouTube Data API v3 data, strictly temporal LightGBM quantile forecasting, `IsolationForest` authenticity auditing, TF-IDF trend/brand-fit scoring, and exact **PuLP 4.4.0 + HiGHS** Integer Linear Programming — with grounded `google-genai` (`gemini-3.5-flash-lite`) brief parsing and Q&A.

> **Core rule:** Zero invented numbers. Every view forecast, engagement figure, trust score, and INR allocation comes from deterministic Python ML/optimization code.

---

## Dataset Summary (Phase 1 — Verified Real Data)

- **360 Indian YouTube creators** (`88.6%` explicit `IN`, `11.4%` unspecified; `0` foreign countries)
- **46,929 videos** (`25,122` Shorts / `21,807` Long-form), min `44` posts & `366` days history per creator
- Balanced across 3 niches: `fitness_nutrition` (123), `skincare_beauty` (119), `gaming_budget_tech` (118)
- Balanced across all 5 pricing tiers: `<10k` (₹5,000), `10k-50k` (₹20,000), `50k-200k` (₹60,000), `200k-1M` (₹1,50,000), `1M+` (₹3,00,000)

*Data caveat:* YouTube updated public view-count methodology around **August 24–27, 2026**. Backtests report both views and shift-invariant engagement (`like_count + comment_count` on visible rows only) alongside a `post_aug27_flag` ablation.

---

## Architecture

```
backend/
  data_pipeline/     # Phase 1: Official YouTube Data API v3 collector + validator
  engine/            # Phase 2: pricing, trend_scout, influencer_intel, campaign_auditor, planner, backtest
  artifacts/         # Pre-trained LightGBM quantiles, snapshots, sample plans, backtest_results.json
  api/               # Phase 3: FastAPI server + google-genai wrapper + Pydantic v2 schemas
  tests/test_api.py  # Automated end-to-end HTTP smoke test suite
  render.yaml        # Render deployment config (Python 3.14.7)
frontend/            # Phase 4: React 19 + Vite + Tailwind CSS v4 + Recharts 3
```

---

## Hard Constraints Enforced by PuLP 4.4.0 + HiGHS ILP

1. Total budget `<= ₹10,00,000` (configurable)
2. At least `4` creators selected
3. At most `2` mega creators (`>= 10,00,000` subscribers)
4. At most `3` posts per creator
5. At most `35%` of total budget (`₹3,50,000` at ₹10L) on any single creator

---

## Local Development

### 1. Backend (`http://127.0.0.1:8000`)

```powershell
# From repo root (backend/.venv already configured with Python 3.14.7)
cd backend
.\.venv\Scripts\python.exe -m uvicorn api.main:app --reload --port 8000
```

Run the smoke test suite:

```powershell
.\backend\.venv\Scripts\python.exe backend\tests\test_api.py
```

### 2. Frontend (`http://localhost:5173`)

```powershell
cd frontend
npm install
npm run dev
```

Build production bundle:

```powershell
cd frontend
npm run build
```

---

## Environment Variables

**Backend (`backend/.env`):**
- `YOUTUBE_API_KEY` — YouTube Data API v3 key (used for Phase 1 collection)
- `GEMINI_API_KEY` — Google Gemini API key (`google-genai`, auto-selects active Flash model)
- `GEMINI_MODEL` *(optional)* — override model name (e.g., `gemini-3.5-flash-lite`)
- `ALLOWED_ORIGINS` *(optional)* — comma-separated CORS origins for production (e.g., Vercel URL)

**Frontend (`frontend/.env`):**
- `VITE_API_BASE_URL` — backend base URL (defaults to `http://127.0.0.1:8000`)
