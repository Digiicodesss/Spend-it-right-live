# Phase 1 Dataset Validation Report — Spend It Right

## 1. Core Validation Checks

| Check | Status | Value |
| :--- | :---: | :--- |
| Valid creators >= 300 (>=40 posts & >=365d span) | **PASS** | 360 / 360 |
| Duplicate channel_id count == 0 | **PASS** | 0 |
| Duplicate video_id count == 0 | **PASS** | 0 |
| Orphan posts (missing channel FK) == 0 | **PASS** | 0 |
| Pricing tier & INR mapping consistent | **PASS** | 360 mapped |
| Non-negative subs/views & positive duration | **PASS** | bad_subs=0, bad_views=0, bad_dur=0 |
| Zero nulls in critical columns | **PASS** | 0 |

## 2. Creators per Niche

| Niche | Creators | Share | Median Subscribers | Total Posts | Shorts % |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `fitness_nutrition` | 123 | 34.2% | 115,000 | 16,108 | 57.3% |
| `gaming_budget_tech` | 118 | 32.8% | 67,000 | 15,282 | 37.5% |
| `skincare_beauty` | 119 | 33.1% | 86,100 | 15,539 | 65.4% |
| **Total** | **360** | **100.0%** | **97,700** | **46,929** | **53.5%** |

## 3. Subscriber Tier & INR Pricing Distribution

| Subscriber Tier | Price / Post (INR) | Creators | Share | Total Posts | Shorts % |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `<10k` | ₹5,000 | 69 | 19.2% | 8,243 | 64.6% |
| `10k-50k` | ₹20,000 | 75 | 20.8% | 8,831 | 56.6% |
| `50k-200k` | ₹60,000 | 75 | 20.8% | 10,632 | 60.8% |
| `200k-1M` | ₹1,50,000 | 77 | 21.4% | 10,372 | 43.6% |
| `1M+` | ₹3,00,000 | 64 | 17.8% | 8,851 | 43.0% |

- Mega creators (`>= 10,00,000` subscribers, ILP cap: max 2 selected): **64**

## 4. Date Range & Temporal Split Readiness

| Metric | Value |
| :--- | :--- |
| Earliest Post (UTC) | `2015-03-05 02:51 UTC` |
| Latest Post (UTC) | `2026-12-24 06:52 UTC` |
| Creator History Span (min / median / max) | 366d / 508d / 3849d |
| Posts per Creator (min / median / max) | 44 / 100 / 200 |
| 9-Month Train Window (`2025-12-24` to `2026-09-25`) | 22,109 posts |
| 3-Month Test Window (`>= 2026-09-25`) | 8,094 posts |
| Posts Before `2026-08-27` / On or After `2026-08-27` | 36,531 / 10,398 |

## 5. Shorts vs Long-Form Breakdown

| Format | Posts | Share | Median Views | Median Duration (sec) |
| :--- | ---: | ---: | ---: | ---: |
| Shorts | 25,122 | 53.5% | 13,654 | 39 |
| Long-form | 21,807 | 46.5% | 14,599 | 327 |

- Classification rule counts: `{'duration<=60s': 22895, 'long_form': 21807, 'duration<=180s+hashtag': 2227}`

## 6. Country Field Coverage (`creators.parquet`)

| Country Code | Creators | Share |
| :--- | ---: | ---: |
| `IN` | 319 | 88.6% |
| `UNSPECIFIED` | 41 | 11.4% |

## 7. Null Audit

| Table | Column | Null Count | Null % | Notes |
| :--- | :--- | ---: | ---: | :--- |
| `creators` | `channel_id` | 0 | 0.00% | Critical |
| `creators` | `channel_title` | 0 | 0.00% | Critical |
| `creators` | `niche` | 0 | 0.00% | Critical |
| `creators` | `country` | 41 | 11.39% | Optional creator setting |
| `creators` | `subscriber_count` | 0 | 0.00% | Critical |
| `creators` | `subscriber_tier` | 0 | 0.00% | Critical |
| `creators` | `price_per_post_inr` | 0 | 0.00% | Critical |
| `creators` | `default_language` | 340 | 94.44% | Optional creator/video setting |
| `creators` | `fetched_post_count` | 0 | 0.00% | Critical |
| `creators` | `earliest_post_at` | 0 | 0.00% | Critical |
| `creators` | `latest_post_at` | 0 | 0.00% | Critical |
| `creators` | `history_span_days` | 0 | 0.00% | Critical |
| `posts` | `video_id` | 0 | 0.00% | Critical |
| `posts` | `channel_id` | 0 | 0.00% | Critical |
| `posts` | `niche` | 0 | 0.00% | Critical |
| `posts` | `published_at` | 0 | 0.00% | Critical |
| `posts` | `duration_sec` | 0 | 0.00% | Critical |
| `posts` | `is_short` | 0 | 0.00% | Critical |
| `posts` | `view_count` | 0 | 0.00% | Critical |
| `posts` | `like_count` | 2,854 | 6.08% | Hidden when likes_hidden=True (never imputed as 0) |
| `posts` | `comment_count` | 140 | 0.30% | Missing when comments_disabled=True (never imputed as 0) |
| `posts` | `default_audio_language` | 14,724 | 31.38% | Optional video setting |

## 8. Data Caveat for Final Report

> **YouTube Public View-Count Methodology Change (August 27, 2026):** YouTube updated how public view counts are calculated effective August 27, 2026. Because our >=12-month history spans both pre- and post-August 27, 2026 uploads (36,531 posts before vs. 10,398 posts on/after `2026-08-27`), absolute view-count comparisons and temporal train/test residuals across this boundary must be interpreted with caution. Phase 2 feature engineering should separate Shorts from long-form content and explicitly account for post-Aug 27, 2026 methodology effects (e.g., era indicator / sensitivity check) rather than treating pre- and post-change raw counts as strictly identical units.
