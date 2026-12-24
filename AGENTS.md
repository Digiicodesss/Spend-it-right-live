PROJECT: Spend It Right (EnCode, Udgam '27 - E-Cell IIT Guwahati x Live2.ai)
ROLE: Solo developer building a Top-10 finalist prototype in 5 days (Dec 24–28, 2026).

NON-NEGOTIABLE RULES:
1. NO INVENTED NUMBERS: The LLM must not invent, estimate, or extrapolate views, engagement, trust scores, or budgets. Every number must come from deterministic Python ML/optimization code.
2. REAL LEGAL DATA ONLY: Do not generate mock/synthetic creator CSVs. All creator and post data must come from the official YouTube Data API v3 pipeline (>=300 creators, >=40 posts each, >=12 months history).
3. HARD CONSTRAINTS (ENFORCED BY PuLP ILP, NOT HEURISTICS):
   - Total budget <= ₹10,00,000
   - At least 4 creators selected
   - At most 2 creators with >= 10,00,000 followers
   - At most 3 posts per creator
   - At most 35% of total budget (₹3,50,000) on any single creator
   - Price per post scales from ₹5,000 (<10,000 followers) to ₹3,00,000 (>=10,00,000 followers)
4. STRICT TEMPORAL VALIDATION: Always split train/test by time (first 9 months train, last 3 months test). Never use random train_test_split (causes data leakage).
5. CURRENT PACKAGES & SPEED: Use `google-genai` (NOT the deprecated `google-generativeai`), Python 3.11+, and save pre-trained model artifacts (.pkl/.json) offline so FastAPI responds quickly.
