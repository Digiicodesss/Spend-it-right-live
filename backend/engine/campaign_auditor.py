"""Agent 3 — Campaign Auditor: deterministic Trust Score & Brand Fit scoring.

Components:
  1. Trust Score (0–100):
     - `IsolationForest(random_state=42)` on tier- & format-normalized creator stats computed
       strictly on non-null visible rows (visible like-to-view ratio median, visible
       comment-to-view ratio median, view spike ratio p95/median, posting cadence variance).
       Missing likes/comments are NEVER imputed as 0; if a creator has <5 visible posts for
       a feature, only the IsolationForest input matrix uses the tier/format peer median and
       sets `peer_imputed_flag=True` transparently.
     - Explicit rule-based checks:
       * Abnormal like-to-view ratio vs tier & format peer IQR
       * Abnormal comment-to-view ratio vs tier & format peer IQR
       * Sudden uncharacteristic view spikes (viral/paid outlier risk)
       * Transparency warnings for `hidden_likes_rate > 0.40` or `disabled_comments_rate > 0.40`
         (explicitly labeled as transparency warnings, NOT proof of fraud)
       * Posting dormancy (`days_since_last_post > 60` or `> 3 * median_cadence_days`)
  2. Brand Fit Score (0–100):
     - TF-IDF cosine similarity (1–2 grams, English/Hinglish stopwords) between each creator's
       recent post text (last 90–180 days: title + description + parsed tags_json) and the
       campaign brief text, transparently blended with niche alignment.
  3. Structured plain-English `evidence_flags`:
     [{"code": ..., "severity": "WARNING" | "INFO" | "OK", "message": ...}, ...]
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

try:
    from engine.trend_scout import (
        CUSTOM_STOPWORDS,
        MULTISPACE_RE,
        NON_ALPHA_RE,
        build_text_column,
    )
except ImportError:
    from backend.engine.trend_scout import (
        CUSTOM_STOPWORDS,
        MULTISPACE_RE,
        NON_ALPHA_RE,
        build_text_column,
    )

MIN_VISIBLE_POSTS_FOR_RATIO = 5
TRANSPARENCY_WARN_RATE = 0.40
DORMANCY_DAYS_ABS = 60.0
DORMANCY_CADENCE_MULT = 3.0
DORMANCY_MIN_DAYS_FOR_REL = 21.0
SPIKE_P95_MED_WARN = 8.0
SPIKE_RECENT_MAX_WARN = 12.0


def _clean_brief(brief_text: str) -> str:
    txt = NON_ALPHA_RE.sub(" ", brief_text.lower())
    return MULTISPACE_RE.sub(" ", txt).strip()


def _robust_z(val: float, med: float, iqr: float, floor: float) -> float:
    scale = max(iqr, floor)
    return float((val - med) / scale)


class CampaignAuditor:
    """Deterministic Trust Score, Brand Fit Score, and transparent audit flags."""

    def __init__(self, contamination: float = 0.08, random_state: int = 42) -> None:
        self.contamination = float(contamination)
        self.random_state = int(random_state)
        self.cutoff_date: pd.Timestamp | None = None
        self.iso_model: IsolationForest | None = None
        self.peer_stats: dict[str, dict[str, float]] = {}
        self.trust_df: pd.DataFrame | None = None

    def fit_trust(
        self,
        creators_df: pd.DataFrame,
        posts_df: pd.DataFrame,
        cutoff_date: pd.Timestamp | str | None = None,
    ) -> pd.DataFrame:
        """Fit IsolationForest & compute deterministic Trust Scores strictly `< cutoff_date`."""
        df = posts_df.copy()
        df["published_at"] = pd.to_datetime(df["published_at"], format="ISO8601", utc=True)

        if cutoff_date is None:
            cutoff_ts = df["published_at"].max() + pd.Timedelta(seconds=1)
        else:
            cutoff_ts = pd.Timestamp(cutoff_date)
            cutoff_ts = cutoff_ts.tz_localize("UTC") if cutoff_ts.tzinfo is None else cutoff_ts.tz_convert("UTC")

        self.cutoff_date = cutoff_ts
        hist = df[df["published_at"] < cutoff_ts].copy()
        recent_180_start = cutoff_ts - pd.Timedelta(days=180)
        recent_90_start = cutoff_ts - pd.Timedelta(days=90)

        grouped = {cid: g for cid, g in hist.groupby("channel_id", sort=False)}
        raw_rows: list[dict[str, Any]] = []

        for _, crow in creators_df.iterrows():
            cid = str(crow["channel_id"])
            tier = str(crow["subscriber_tier"])
            g = grouped.get(cid)

            if g is None or g.empty:
                raw_rows.append(
                    {
                        "channel_id": cid,
                        "subscriber_tier": tier,
                        "dominant_format": "unknown",
                        "peer_group": f"{tier}::unknown",
                        "like_ratio_med": np.nan,
                        "comment_ratio_med": np.nan,
                        "visible_like_posts": 0,
                        "visible_comment_posts": 0,
                        "spike_p95_med": np.nan,
                        "recent_max_over_med": np.nan,
                        "cadence_median_days": np.nan,
                        "cadence_cv": np.nan,
                        "days_since_last_post": np.nan,
                        "hidden_likes_rate": np.nan,
                        "disabled_comments_rate": np.nan,
                        "n_posts_used": 0,
                    }
                )
                continue

            # Prefer last 180 days (or full history if fewer than 15 uploads in 180d).
            g_180 = g[g["published_at"] >= recent_180_start]
            g_eval = g_180 if len(g_180) >= 15 else g.sort_values("published_at").tail(60)
            g_eval = g_eval.sort_values("published_at")
            g_90 = g[g["published_at"] >= recent_90_start]
            g_transp = g_90 if len(g_90) >= 5 else g_eval

            short_share = float(g_eval["is_short"].mean())
            dom_fmt = "short" if short_share >= 0.5 else "long_form"

            views = g_eval["view_count"].to_numpy(dtype=np.float64, na_value=np.nan)
            likes = pd.to_numeric(g_eval["like_count"], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)
            comms = pd.to_numeric(g_eval["comment_count"], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)

            valid_v = views[(~np.isnan(views)) & (views >= 0)]
            v_med = float(np.median(valid_v)) if len(valid_v) else np.nan
            v_p95 = float(np.quantile(valid_v, 0.95)) if len(valid_v) else np.nan
            spike_p95_med = float(v_p95 / max(v_med, 1.0)) if not np.isnan(v_med) else np.nan

            # Recent spike check (last 90d max vs prior median).
            if len(g_90) > 0 and not np.isnan(v_med):
                rec_max = float(np.nanmax(g_90["view_count"].to_numpy(dtype=np.float64)))
                recent_max_over_med = float(rec_max / max(v_med, 1.0))
            else:
                recent_max_over_med = np.nan

            # Visible-only like/comment ratios (NEVER impute missing as 0!).
            pos_v_mask = (~np.isnan(views)) & (views >= 100)
            vis_like_mask = pos_v_mask & (~np.isnan(likes))
            vis_comm_mask = pos_v_mask & (~np.isnan(comms))

            n_vis_likes = int(vis_like_mask.sum())
            n_vis_comms = int(vis_comm_mask.sum())
            like_ratio_med = (
                float(np.median(likes[vis_like_mask] / views[vis_like_mask]))
                if n_vis_likes >= MIN_VISIBLE_POSTS_FOR_RATIO
                else np.nan
            )
            comm_ratio_med = (
                float(np.median(comms[vis_comm_mask] / views[vis_comm_mask]))
                if n_vis_comms >= MIN_VISIBLE_POSTS_FOR_RATIO
                else np.nan
            )

            # Posting cadence & dormancy.
            all_sorted = g.sort_values("published_at")
            last_dt = all_sorted["published_at"].iloc[-1]
            days_since_last = max(0.0, float((cutoff_ts - last_dt).total_seconds() / 86400.0))

            gaps = all_sorted["published_at"].diff().dt.total_seconds().to_numpy(dtype=np.float64) / 86400.0
            valid_gaps = gaps[(~np.isnan(gaps)) & (gaps >= 0)]
            if len(valid_gaps) >= 3:
                recent_gaps = valid_gaps[-30:]
                cad_med = float(np.median(recent_gaps))
                cad_std = float(np.std(recent_gaps))
                cad_cv = float(cad_std / max(cad_med, 1.0))
            else:
                cad_med = np.nan
                cad_cv = np.nan

            hid_rate = float(g_transp["likes_hidden"].mean()) if len(g_transp) else np.nan
            dis_rate = float(g_transp["comments_disabled"].mean()) if len(g_transp) else np.nan

            raw_rows.append(
                {
                    "channel_id": cid,
                    "subscriber_tier": tier,
                    "dominant_format": dom_fmt,
                    "peer_group": f"{tier}::{dom_fmt}",
                    "like_ratio_med": like_ratio_med,
                    "comment_ratio_med": comm_ratio_med,
                    "visible_like_posts": n_vis_likes,
                    "visible_comment_posts": n_vis_comms,
                    "spike_p95_med": spike_p95_med,
                    "recent_max_over_med": recent_max_over_med,
                    "cadence_median_days": cad_med,
                    "cadence_cv": cad_cv,
                    "days_since_last_post": days_since_last,
                    "hidden_likes_rate": hid_rate,
                    "disabled_comments_rate": dis_rate,
                    "n_posts_used": int(len(g_eval)),
                }
            )

        metrics_df = pd.DataFrame(raw_rows)

        # Compute tier & format peer quartiles (fallback to global median/IQR if group < 8).
        feature_cols = ["like_ratio_med", "comment_ratio_med", "spike_p95_med", "cadence_cv"]
        global_stats: dict[str, tuple[float, float, float, float]] = {}
        for col in feature_cols:
            vals = metrics_df[col].dropna().to_numpy(dtype=np.float64)
            q1, med, q3 = (
                (float(np.quantile(vals, 0.25)), float(np.median(vals)), float(np.quantile(vals, 0.75)))
                if len(vals)
                else (0.0, 0.0, 1.0)
            )
            global_stats[col] = (q1, med, q3, max(q3 - q1, 1e-6))

        self.peer_stats = {}
        for pg, grp in metrics_df.groupby("peer_group", sort=True):
            st: dict[str, float] = {}
            for col in feature_cols:
                vals = grp[col].dropna().to_numpy(dtype=np.float64)
                if len(vals) >= 8:
                    q1 = float(np.quantile(vals, 0.25))
                    med = float(np.median(vals))
                    q3 = float(np.quantile(vals, 0.75))
                    iqr = max(q3 - q1, 1e-6)
                else:
                    q1, med, q3, iqr = global_stats[col]
                st[f"{col}_q1"] = q1
                st[f"{col}_med"] = med
                st[f"{col}_q3"] = q3
                st[f"{col}_iqr"] = iqr
            self.peer_stats[str(pg)] = st

        # Build tier- & format-normalized matrix for IsolationForest (explicit float64!).
        floors = {
            "like_ratio_med": 0.005,
            "comment_ratio_med": 0.0005,
            "spike_p95_med": 1.0,
            "cadence_cv": 0.3,
        }
        norm_matrix = np.zeros((len(metrics_df), len(feature_cols)), dtype=np.float64)
        peer_imputed_flags: list[bool] = []
        imputed_fields_list: list[list[str]] = []

        for i, row in metrics_df.iterrows():
            pg = str(row["peer_group"])
            pst = self.peer_stats.get(pg, {})
            imp_fields: list[str] = []
            for j, col in enumerate(feature_cols):
                val = row[col]
                med = pst.get(f"{col}_med", global_stats[col][1])
                iqr = pst.get(f"{col}_iqr", global_stats[col][3])
                if pd.isna(val):
                    # Peer median used ONLY inside IsolationForest matrix, flagged transparently.
                    val_f = med
                    imp_fields.append(col)
                else:
                    val_f = float(val)
                norm_matrix[i, j] = np.clip(_robust_z(val_f, med, iqr, floors[col]), -8.0, 8.0)
            peer_imputed_flags.append(len(imp_fields) > 0)
            imputed_fields_list.append(imp_fields)

        self.iso_model = IsolationForest(
            n_estimators=200,
            contamination=self.contamination,
            random_state=self.random_state,
        )
        self.iso_model.fit(norm_matrix)
        iso_pred = self.iso_model.predict(norm_matrix)  # -1 anomaly, 1 normal
        raw_df_scores = self.iso_model.decision_function(norm_matrix)  # higher = more normal

        # Map IsolationForest normality score deterministically onto 0..100 via robust percentiles.
        s_min = float(np.quantile(raw_df_scores, 0.02))
        s_max = float(np.quantile(raw_df_scores, 0.98))
        denom = max(s_max - s_min, 1e-6)
        iso_norm_0_100 = np.clip(((raw_df_scores - s_min) / denom) * 100.0, 0.0, 100.0)

        trust_scores: list[float] = []
        rule_penalties: list[float] = []
        severe_anomaly_flags: list[bool] = []
        dormant_flags: list[bool] = []
        transparency_flags: list[bool] = []
        evidence_flags_col: list[list[dict[str, str]]] = []

        for i, row in metrics_df.iterrows():
            pg = str(row["peer_group"])
            pst = self.peer_stats.get(pg, {})
            flags: list[dict[str, str]] = []
            penalty = 0.0
            severe = False
            is_dormant = False
            has_transp_warn = False

            # IsolationForest indicator
            if int(iso_pred[i]) == -1:
                flags.append(
                    {
                        "code": "ISOLATION_FOREST_OUTLIER",
                        "severity": "WARNING",
                        "message": (
                            f"Engagement/spike/cadence profile is an outlier vs {pg} peers "
                            f"(IF score={raw_df_scores[i]:.3f})."
                        ),
                    }
                )
                penalty += 14.0
                if raw_df_scores[i] < float(np.quantile(raw_df_scores, 0.03)):
                    severe = True

            # Peer-median matrix imputation notice
            if imputed_fields_list[i]:
                flags.append(
                    {
                        "code": "PEER_IMPUTED_FOR_IF",
                        "severity": "INFO",
                        "message": (
                            f"Insufficient visible posts for {', '.join(imputed_fields_list[i])}; "
                            f"tier/format peer median used only inside IsolationForest (never imputed as 0)."
                        ),
                    }
                )

            # 1. Like-to-view IQR check
            lr = row["like_ratio_med"]
            if pd.notna(lr):
                q1, q3, iqr = pst["like_ratio_med_q1"], pst["like_ratio_med_q3"], pst["like_ratio_med_iqr"]
                lo, hi = q1 - 1.5 * iqr, q3 + 1.5 * iqr
                if float(lr) < lo:
                    flags.append(
                        {
                            "code": "LOW_LIKE_RATIO_VS_PEERS",
                            "severity": "WARNING",
                            "message": f"Median like/view ratio ({lr:.3%}) is below {pg} peer IQR fence ({max(lo, 0):.3%}).",
                        }
                    )
                    penalty += 10.0
                elif float(lr) > hi:
                    flags.append(
                        {
                            "code": "HIGH_LIKE_RATIO_VS_PEERS",
                            "severity": "WARNING",
                            "message": f"Median like/view ratio ({lr:.3%}) exceeds {pg} peer IQR fence ({hi:.3%}); check for unusual boosting.",
                        }
                    )
                    penalty += 12.0

            # 2. Comment-to-view IQR check
            cr = row["comment_ratio_med"]
            if pd.notna(cr):
                q1, q3, iqr = pst["comment_ratio_med_q1"], pst["comment_ratio_med_q3"], pst["comment_ratio_med_iqr"]
                lo, hi = q1 - 1.5 * iqr, q3 + 1.5 * iqr
                if float(cr) > hi:
                    flags.append(
                        {
                            "code": "HIGH_COMMENT_RATIO_VS_PEERS",
                            "severity": "WARNING",
                            "message": f"Median comment/view ratio ({cr:.4%}) exceeds {pg} peer IQR fence ({hi:.4%}); inspect comment quality.",
                        }
                    )
                    penalty += 10.0
                elif float(cr) < lo and lo > 0:
                    flags.append(
                        {
                            "code": "LOW_COMMENT_RATIO_VS_PEERS",
                            "severity": "WARNING",
                            "message": f"Median comment/view ratio ({cr:.4%}) is below {pg} peer IQR fence ({lo:.4%}).",
                        }
                    )
                    penalty += 6.0

            # 3. Uncharacteristic view spikes
            sp = row["spike_p95_med"]
            rm = row["recent_max_over_med"]
            if pd.notna(sp) and float(sp) > SPIKE_P95_MED_WARN:
                flags.append(
                    {
                        "code": "EXTREME_VIEW_VOLATILITY",
                        "severity": "WARNING",
                        "message": f"View p95/median ratio is {sp:.1f}x (> {SPIKE_P95_MED_WARN:.0f}x), indicating viral/paid outlier variance.",
                    }
                )
                penalty += 10.0
                if float(sp) > 18.0:
                    severe = True
            elif pd.notna(rm) and float(rm) > SPIKE_RECENT_MAX_WARN:
                flags.append(
                    {
                        "code": "RECENT_VIEW_SPIKE",
                        "severity": "INFO",
                        "message": f"Recent max video reached {rm:.1f}x creator median views; verify repeatability.",
                    }
                )
                penalty += 4.0

            # 4. Transparency warnings (NOT proof of fraud!)
            hr = row["hidden_likes_rate"]
            dr = row["disabled_comments_rate"]
            if pd.notna(hr) and float(hr) > TRANSPARENCY_WARN_RATE:
                has_transp_warn = True
                flags.append(
                    {
                        "code": "HIGH_HIDDEN_LIKES_RATE",
                        "severity": "WARNING",
                        "message": (
                            f"Transparency warning (not proof of fraud): {hr * 100:.0f}% of recent "
                            f"uploads hide public like counts (> {TRANSPARENCY_WARN_RATE * 100:.0f}%)."
                        ),
                    }
                )
                penalty += 12.0
            if pd.notna(dr) and float(dr) > TRANSPARENCY_WARN_RATE:
                has_transp_warn = True
                flags.append(
                    {
                        "code": "HIGH_DISABLED_COMMENTS_RATE",
                        "severity": "WARNING",
                        "message": (
                            f"Transparency warning (not proof of fraud): {dr * 100:.0f}% of recent "
                            f"uploads disable comments (> {TRANSPARENCY_WARN_RATE * 100:.0f}%)."
                        ),
                    }
                )
                penalty += 10.0

            # 5. Posting dormancy
            dsl = row["days_since_last_post"]
            cmed = row["cadence_median_days"]
            if pd.notna(dsl):
                abs_dorm = float(dsl) > DORMANCY_DAYS_ABS
                rel_dorm = (
                    pd.notna(cmed)
                    and float(dsl) > DORMANCY_MIN_DAYS_FOR_REL
                    and float(dsl) > DORMANCY_CADENCE_MULT * max(float(cmed), 1.0)
                )
                if abs_dorm or rel_dorm:
                    is_dormant = True
                    reason = (
                        f"{dsl:.0f}d since last upload (> {DORMANCY_DAYS_ABS:.0f}d)"
                        if abs_dorm
                        else f"{dsl:.0f}d since last upload (> {DORMANCY_CADENCE_MULT:.0f}x median cadence of {cmed:.1f}d)"
                    )
                    flags.append(
                        {
                            "code": "POSTING_DORMANCY",
                            "severity": "WARNING",
                            "message": f"Creator appears dormant/irregular: {reason}.",
                        }
                    )
                    penalty += 14.0 if abs_dorm else 8.0

            if not any(f["severity"] == "WARNING" for f in flags):
                flags.append(
                    {
                        "code": "CLEAN_AUDIT",
                        "severity": "OK",
                        "message": f"No engagement anomalies, transparency warnings, or dormancy detected vs {pg} peers.",
                    }
                )

            # Final deterministic Trust Score (0–100): 50% IsolationForest normality + 50% rule-based headroom.
            base_score = 0.45 * float(iso_norm_0_100[i]) + 0.55 * max(0.0, 100.0 - penalty * 1.55)
            trust_scores.append(round(float(np.clip(base_score, 0.0, 100.0)), 2))
            rule_penalties.append(round(float(penalty), 2))
            severe_anomaly_flags.append(severe)
            dormant_flags.append(is_dormant)
            transparency_flags.append(has_transp_warn)
            evidence_flags_col.append(flags)

        metrics_df["iso_anomaly_score"] = np.round(raw_df_scores, 4)
        metrics_df["iso_is_outlier"] = iso_pred == -1
        metrics_df["peer_imputed_flag"] = peer_imputed_flags
        metrics_df["rule_penalty"] = rule_penalties
        metrics_df["trust_score"] = trust_scores
        metrics_df["severe_anomaly"] = severe_anomaly_flags
        metrics_df["is_dormant"] = dormant_flags
        metrics_df["has_transparency_warning"] = transparency_flags
        metrics_df["evidence_flags"] = evidence_flags_col

        self.trust_df = metrics_df
        return metrics_df

    def score_brand_fit(
        self,
        creators_df: pd.DataFrame,
        posts_df: pd.DataFrame,
        brief_text: str,
        target_niche: str | None = None,
        cutoff_date: pd.Timestamp | str | None = None,
        lookback_days: int = 180,
    ) -> pd.DataFrame:
        """Compute transparent Brand Fit Score (0–100) using TF-IDF cosine similarity + niche match."""
        df = posts_df.copy()
        df["published_at"] = pd.to_datetime(df["published_at"], format="ISO8601", utc=True)

        if cutoff_date is None:
            cutoff_ts = self.cutoff_date or (df["published_at"].max() + pd.Timedelta(seconds=1))
        else:
            cutoff_ts = pd.Timestamp(cutoff_date)
            cutoff_ts = cutoff_ts.tz_localize("UTC") if cutoff_ts.tzinfo is None else cutoff_ts.tz_convert("UTC")

        start_ts = cutoff_ts - pd.Timedelta(days=lookback_days)
        recent = df[(df["published_at"] >= start_ts) & (df["published_at"] < cutoff_ts)].copy()
        recent["_clean_text"] = build_text_column(recent)

        # Fallback per creator to last 20 posts before cutoff if creator has <3 posts in 180d.
        fallback_df = df[df["published_at"] < cutoff_ts].copy()
        rec_grouped = {cid: g for cid, g in recent.groupby("channel_id", sort=False)}
        fb_grouped = {cid: g for cid, g in fallback_df.groupby("channel_id", sort=False)}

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

        brief_doc = _clean_brief(brief_text)
        vec = TfidfVectorizer(
            ngram_range=(1, 2),
            stop_words=sorted(CUSTOM_STOPWORDS),
            min_df=1,
            max_df=0.85,
            max_features=8000,
            token_pattern=r"(?u)\b[a-zA-Z][a-zA-Z0-9]{2,}\b",
            sublinear_tf=True,
        )
        all_mat = vec.fit_transform([brief_doc] + docs)
        sims = cosine_similarity(all_mat[0:1], all_mat[1:]).ravel()

        # Normalize TF-IDF similarity deterministically against 99th percentile (bounded >= 0.15).
        sim_scale = max(float(np.quantile(sims, 0.99)), 0.15)
        tfidf_comp = np.clip((sims / sim_scale) * 100.0, 0.0, 100.0)

        rows: list[dict[str, Any]] = []
        for idx, cid in enumerate(channel_ids):
            niche = niches[idx]
            if target_niche is None:
                niche_bonus = 100.0
                brand_fit = float(tfidf_comp[idx])
            else:
                niche_bonus = 100.0 if niche == target_niche else 15.0
                # Transparent 65% content TF-IDF + 35% explicit niche alignment.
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
