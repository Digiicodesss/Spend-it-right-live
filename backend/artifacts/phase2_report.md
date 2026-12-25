# Phase 2 Engine & Backtest Summary — Spend It Right

## 1. Schema Check, PuLP Version & HiGHS Smoke Test

- **Creators:** `360` (price/tier check: `PASS`, mega `>=1M`: `64`, `country=UNSPECIFIED`: `41`)
- **Posts:** `46,929` (`like_count` nulls: `2,854`, `comment_count` nulls: `140` — kept strictly as NaN)
- **PuLP:** `4.4.0` | **Available solvers:** `['HiGHS']`
- **HiGHS Smoke Test:** `Optimal` (`optimal=True`, `obj=35.0`, `time=0.00283s`)

## 2. Influencer Intel Held-Out Test Metrics (`published_at >= 2026-09-25`)

- **Split:** context `< 2025-12-24` (`16,704`), train `22,119` (subtrain `19,827` + calibration `2,292`), test `8,106`
- **Split-conformal `q_hat` (log1p views):** with era flag = `0.1755`, no era flag = `0.1755`

| Model / Slice | Posts | MAE | MdAPE % | WAPE % | Bias % | Pinball (log) | Raw PICP % | Conformal PICP % |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| With `post_aug27_flag` — Overall | 8,106 | 231,852 | 68.94% | 75.64% | +22.19% | 0.3171 | 71.81% | 77.55% |
| With `post_aug27_flag` — Shorts | 4,339 | 229,415 | 66.69% | 86.76% | +17.97% | 0.3250 | 71.56% | 77.28% |
| With `post_aug27_flag` — Long-form | 3,767 | 234,658 | 71.63% | 66.10% | +27.77% | 0.3079 | 72.10% | 77.86% |
| Ablation (no era flag) — Overall | 8,106 | 228,921 | 66.55% | 74.69% | +13.70% | 0.3150 | 72.51% | 78.45% |
| Ablation (no era flag) — Shorts | 4,339 | 227,430 | 66.25% | 86.01% | +14.80% | 0.3251 | 71.21% | 77.11% |
| Ablation (no era flag) — Long-form | 3,767 | 230,638 | 67.06% | 64.97% | +12.53% | 0.3033 | 74.01% | 79.98% |

### Shift-Invariant Engagement (`like_count + comment_count`, visible posts only)

- Excluded from engagement eval (hidden likes / disabled comments): `499` posts

| Format | Visible Posts | MAE | MdAPE % | WAPE % | Pinball (log q50) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Overall | 7,607 | 4,767.4 | 60.72% | 67.74% | 0.4220 |
| Shorts | 4,039 | 3,690.8 | 61.63% | 75.62% | 0.4274 |
| Long-form | 3,568 | 5,986.0 | 60.16% | 63.14% | 0.4160 |

## 3. Leak-Free Backtest: AI Optimizer vs Baselines (`₹10,00,000` Hard Constraints)

| Brief | Strategy | Spend | Creators / Posts | Views Cov. | Eng. Cov. | Achieved Med. Views | Views / ₹1k | Achieved Med. Eng. | Eng. / ₹1k | Solve (s) |
| :--- | :--- | ---: | :---: | :---: | :---: | ---: | ---: | ---: | ---: | ---: |
| `sunscreen` | AI Optimizer | ₹10,00,000 | 5 / 7 | 5/5 | 5/5 | 6,836,016 | 6,836.0 | 232,019 | 232.02 | 0.0342 |
| `sunscreen` | Top-Followed | ₹10,00,000 | 5 / 7 | 5/5 | 4/5 | 1,112,546 | 1,112.5 | 20,876 | 20.88 | 0.0302 |
| `sunscreen` | Simple Median | ₹10,00,000 | 5 / 7 | 5/5 | 4/5 | 5,524,520 | 5,524.5 | 187,622 | 187.62 | 0.0321 |
| `gaming_headset` | AI Optimizer | ₹10,00,000 | 5 / 7 | 5/5 | 5/5 | 35,530,912 | 35,530.9 | 1,019,496 | 1,019.50 | 0.0206 |
| `gaming_headset` | Top-Followed | ₹10,00,000 | 5 / 7 | 4/5 | 4/5 | 14,739,491 | 14,739.5 | 326,796 | 326.80 | 0.0430 |
| `gaming_headset` | Simple Median | ₹10,00,000 | 7 / 10 | 7/7 | 7/7 | 35,527,426 | 35,527.4 | 1,018,482 | 1,018.48 | 0.0225 |
| `protein_snack` | AI Optimizer | ₹10,00,000 | 7 / 10 | 7/7 | 7/7 | 6,145,676 | 6,145.7 | 178,706 | 178.71 | 0.0194 |
| `protein_snack` | Top-Followed | ₹10,00,000 | 5 / 7 | 4/5 | 4/5 | 4,752,788 | 4,752.8 | 114,871 | 114.87 | 0.0341 |
| `protein_snack` | Simple Median | ₹10,00,000 | 5 / 7 | 5/5 | 5/5 | 6,656,227 | 6,656.2 | 184,128 | 184.13 | 0.0205 |

### % Lift vs Top-Followed Baseline

| Brief | Views Lift % (Med.) | Views / ₹1k Lift % | Engagement Lift % (Med.) | Eng. / ₹1k Lift % | Views Lift vs Simple Median % | Eng. Lift vs Simple Median % |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `sunscreen` | +514.5% | +514.5% | +1011.4% | +1011.2% | +23.7% | +23.7% |
| `gaming_headset` | +141.1% | +141.1% | +212.0% | +212.0% | +0.0% | +0.1% |
| `protein_snack` | +29.3% | +29.3% | +55.6% | +55.6% | -7.7% | -3.0% |

## 4. Sample Resolved Agent Conflicts (Real Creators)

1. **`Say Swag`** (`UC_8xN9P40pxMh_vArbmUZqA`, `skincare_beauty`, `1M+`) — **INTEL_VS_AUDITOR** → `VETO`
   - Trend Scout: `trend_score=0.0/100, momentum_share=0.00`
   - Influencer Intel: `expected_views=53,551, uncertainty_ratio=5.11`
   - Campaign Auditor: `trust_score=32.0/100, brand_fit=40.6/100, dormant=True, hidden_likes=0%, disabled_comments=0%`
   - Rationale: Vetoed: high views (53,551) but critical low Trust Score (32.0 < 35).
2. **`Monti Sarkar ♡`** (`UCX79tdSg7jJCNz_0PIZP-Zw`, `skincare_beauty`, `10k-50k`) — **FIT_VS_ACTIVITY_TRANSPARENCY** → `CAP_POSTS_1_AND_PENALTY (0.72x)`
   - Trend Scout: `trend_score=50.6/100, momentum_share=0.14`
   - Influencer Intel: `expected_views=13,102, uncertainty_ratio=3.38`
   - Campaign Auditor: `trust_score=39.7/100, brand_fit=86.8/100, dormant=False, hidden_likes=52%, disabled_comments=0%`
   - Rationale: Strong Brand Fit (86.8/100 >= 70), but Auditor flagged hidden likes 52% (>40%, transparency warning). Capped to 1 post and penalized objective.
3. **`Fit beauty`** (`UCMO0fL9oNCKscgzJQgrfbmQ`, `skincare_beauty`, `1M+`) — **TREND_VS_INTEL** → `CAP_POSTS_1_AND_DISCOUNT (0.80x)`
   - Trend Scout: `trend_score=83.5/100, momentum_share=0.50`
   - Influencer Intel: `expected_views=272,158, uncertainty_ratio=3.63`
   - Campaign Auditor: `trust_score=99.5/100, brand_fit=80.6/100, dormant=False, hidden_likes=0%, disabled_comments=0%`
   - Rationale: Trend Scout reports high alignment (83.5/100 >= 65), but Influencer Intel shows unstable forecast (uncertainty_ratio=3.63 >= 2.50). Capped to 1 post and discounted downside.

## 5. Hard-Constraint Verification Table (All 3 AI-Optimized Plans)

| Brief | Total Budget <= ₹10L | Creators >= 4 | Mega (1M+) <= 2 | Max Posts <= 3 | Max Share <= 35% (₹3.5L) | Overall |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `sunscreen` | PASS (₹10,00,000) | PASS (5) | PASS (2) | PASS (2) | PASS (₹3,00,000, 30.0%) | **PASS** |
| `gaming_headset` | PASS (₹10,00,000) | PASS (5) | PASS (2) | PASS (2) | PASS (₹3,00,000, 30.0%) | **PASS** |
| `protein_snack` | PASS (₹10,00,000) | PASS (7) | PASS (2) | PASS (3) | PASS (₹3,00,000, 30.0%) | **PASS** |

## 6. Honest Diagnostics & Caveats

- Era-flag ablation (`post_aug27_flag`): WAPE changed from 74.69% (no flag) to 75.64% (with flag); raw PICP changed from 72.51% to 71.81%.
- Conformal calibration improved overall held-out PICP from 71.81% (raw) to 77.55% (target ~80%).
- Format note (shorts): signed median bias = +17.97%, raw PICP = 71.56%, conformal PICP = 77.28% — likely influenced by YouTube's Aug 27, 2026 view-count methodology change and creator volatility.
- Format note (long_form): signed median bias = +27.77%, raw PICP = 72.10%, conformal PICP = 77.86% — likely influenced by YouTube's Aug 27, 2026 view-count methodology change and creator volatility.
- Raw view-count WAPE (75.64%) is high because viral outliers dominate linear sum-of-error metrics; MdAPE (68.94%) and log-pinball (0.3171) reflect typical per-video forecast accuracy more fairly.