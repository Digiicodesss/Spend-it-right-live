"""Agent 2 — Influencer Intel: leak-free temporal LightGBM quantile forecaster.

Temporal split (strictly matches Phase 1 validation report):
  - Historical context: published_at < 2025-12-24 (ONLY feeds shifted lag/rolling features)
  - Train window:       2025-12-24 <= published_at < 2026-09-25
  - Conformal slice:    2026-08-27 <= published_at < 2026-09-25 (split-conformal calibration)
  - Test window:        published_at >= 2026-09-25 (strictly held out)

Data hygiene:
  - Groups lag/rolling features by `(channel_id, is_short)` so Shorts and long-form never
    pollute each other's medians.
  - Shifts every outcome-derived rolling feature by 1 post (strictly causal / past-only).
  - Never imputes missing `like_count` (hidden) or `comment_count` (disabled) as 0;
    converts feature matrices explicitly to `np.float64` with `np.nan`.
  - Evaluates both WITH and WITHOUT `post_aug27_flag` (ablation for YouTube's Aug 27, 2026
    public view-count methodology change).
  - Trains a separate shift-invariant median model predicting `log1p(like_count + comment_count)`
    strictly on non-null visible rows.
"""

from __future__ import annotations

import json
import pickle
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd

TRAIN_START = pd.Timestamp("2025-12-24T00:00:00Z")
CALIBRATION_START = pd.Timestamp("2026-08-27T00:00:00Z")
AUG27_FLAG_DATE = pd.Timestamp("2026-08-27T00:00:00Z")
TEST_CUTOFF = pd.Timestamp("2026-09-25T00:00:00Z")

NICHE_TO_CODE: dict[str, int] = {
    "fitness_nutrition": 0,
    "gaming_budget_tech": 1,
    "skincare_beauty": 2,
}

BASE_FEATURE_COLS: list[str] = [
    "is_short",
    "niche_code",
    "log_subs",
    "log_duration_sec",
    "publish_hour",
    "publish_dow",
    "days_since_last_post",
    "cadence_median_days_10",
    "lag_log_views_med_5",
    "lag_log_views_med_10",
    "lag_log_views_med_20",
    "lag_log_views_iqr_5",
    "lag_log_views_iqr_10",
    "lag_log_views_iqr_20",
    "lag_like_rate_med_10",
    "lag_comment_rate_med_10",
    "lag_log_eng_med_10",
    "hidden_likes_rate_20",
    "disabled_comments_rate_20",
    "past_post_count",
]
ERA_FEATURE_COLS: list[str] = BASE_FEATURE_COLS + ["post_aug27_flag"]

LGBM_COMMON_PARAMS: dict[str, Any] = {
    "n_estimators": 450,
    "learning_rate": 0.04,
    "num_leaves": 31,
    "min_child_samples": 35,
    "subsample": 0.85,
    "subsample_freq": 1,
    "colsample_bytree": 0.85,
    "reg_alpha": 0.2,
    "reg_lambda": 1.0,
    "random_state": 42,
    "n_jobs": -1,
    "verbosity": -1,
}


def _to_float64_matrix(df: pd.DataFrame, cols: list[str]) -> np.ndarray:
    """Convert feature columns strictly to float64 with np.nan (never pd.NA, never 0-filled)."""
    arr = np.empty((len(df), len(cols)), dtype=np.float64)
    for j, col in enumerate(cols):
        series = df[col]
        arr[:, j] = pd.to_numeric(series, errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)
    return arr


def _rolling_iqr(shifted_series: pd.Series, window: int, min_periods: int = 3) -> pd.Series:
    q75 = shifted_series.rolling(window, min_periods=min_periods).quantile(0.75)
    q25 = shifted_series.rolling(window, min_periods=min_periods).quantile(0.25)
    return q75 - q25


def _build_causal_features(posts_df: pd.DataFrame, creators_df: pd.DataFrame) -> pd.DataFrame:
    """Build strictly causal (past-only, shifted) features grouped by (channel_id, is_short)."""
    df = posts_df.copy()
    df["published_at"] = pd.to_datetime(df["published_at"], format="ISO8601", utc=True)

    subs_map = creators_df.set_index("channel_id")["subscriber_count"].astype(float).to_dict()
    df["subscriber_count"] = df["channel_id"].map(subs_map).astype(float)
    df["log_subs"] = np.log1p(np.clip(df["subscriber_count"].to_numpy(dtype=np.float64), 0.0, None))
    df["niche_code"] = df["niche"].map(NICHE_TO_CODE).fillna(-1).astype(np.float64)
    df["is_short_num"] = df["is_short"].astype(np.float64)
    df["log_duration_sec"] = np.log1p(
        np.clip(df["duration_sec"].to_numpy(dtype=np.float64, na_value=np.nan), 0.0, None)
    )
    df["publish_hour"] = df["published_at"].dt.hour.astype(np.float64)
    df["publish_dow"] = df["published_at"].dt.dayofweek.astype(np.float64)
    df["post_aug27_flag"] = (df["published_at"] >= AUG27_FLAG_DATE).astype(np.float64)

    views = df["view_count"].to_numpy(dtype=np.float64, na_value=np.nan)
    likes = pd.to_numeric(df["like_count"], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)
    comments = pd.to_numeric(df["comment_count"], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)

    df["log_views"] = np.where(np.isnan(views), np.nan, np.log1p(np.clip(views, 0.0, None)))

    # Keep hidden likes & disabled comments strictly as NaN (NEVER impute as 0!).
    safe_denom = np.where(np.isnan(views) | (views <= 0), np.nan, np.maximum(views, 1.0))
    df["like_rate"] = np.where(np.isnan(likes), np.nan, np.clip(likes / safe_denom, 0.0, 2.0))
    df["comment_rate"] = np.where(np.isnan(comments), np.nan, np.clip(comments / safe_denom, 0.0, 2.0))

    both_visible = (~np.isnan(likes)) & (~np.isnan(comments))
    df["eng_total"] = np.where(
        both_visible, np.clip(likes, 0.0, None) + np.clip(comments, 0.0, None), np.nan
    )
    df["log_eng_total"] = np.where(both_visible, np.log1p(df["eng_total"]), np.nan)
    df["likes_hidden_num"] = df["likes_hidden"].astype(np.float64)
    df["comments_disabled_num"] = df["comments_disabled"].astype(np.float64)

    # Sort chronologically within each (channel_id, is_short) format stream.
    df = df.sort_values(["channel_id", "is_short", "published_at", "video_id"]).reset_index(drop=True)

    # Compute causal shifted features group by group to preserve exact alignment & zero leakage.
    group_frames: list[pd.DataFrame] = []
    for (_, _), grp in df.groupby(["channel_id", "is_short"], sort=False):
        g = grp.copy()
        s_log_views = g["log_views"].shift(1)
        s_like_rate = g["like_rate"].shift(1)
        s_comment_rate = g["comment_rate"].shift(1)
        s_log_eng = g["log_eng_total"].shift(1)
        s_hidden_likes = g["likes_hidden_num"].shift(1)
        s_disabled_comm = g["comments_disabled_num"].shift(1)

        dt_days = g["published_at"].diff().dt.total_seconds() / 86400.0
        g["days_since_last_post"] = dt_days.clip(lower=0.0)
        g["cadence_median_days_10"] = dt_days.shift(1).rolling(10, min_periods=2).median()

        for w in (5, 10, 20):
            g[f"lag_log_views_med_{w}"] = s_log_views.rolling(w, min_periods=1).median()
            g[f"lag_log_views_iqr_{w}"] = _rolling_iqr(s_log_views, w, min_periods=3)

        g["lag_like_rate_med_10"] = s_like_rate.rolling(10, min_periods=2).median()
        g["lag_comment_rate_med_10"] = s_comment_rate.rolling(10, min_periods=2).median()
        g["lag_log_eng_med_10"] = s_log_eng.rolling(10, min_periods=2).median()
        g["hidden_likes_rate_20"] = s_hidden_likes.rolling(20, min_periods=1).mean()
        g["disabled_comments_rate_20"] = s_disabled_comm.rolling(20, min_periods=1).mean()
        g["past_post_count"] = np.arange(len(g), dtype=np.float64)

        group_frames.append(g)

    feat_df = pd.concat(group_frames, ignore_index=True)
    # Restore canonical `is_short` float feature column name for model matrix.
    feat_df["is_short_bool"] = feat_df["is_short"].astype(bool)
    feat_df["is_short"] = feat_df["is_short_num"]
    return feat_df


def _pinball_loss(y_true: np.ndarray, y_pred: np.ndarray, alpha: float) -> float:
    diff = y_true - y_pred
    return float(np.mean(np.maximum(alpha * diff, (alpha - 1.0) * diff)))


def _enforce_monotonicity(
    low: np.ndarray, mid: np.ndarray, high: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Guarantee 0 <= low <= mid <= high for every prediction."""
    low_c = np.clip(low, 0.0, None)
    mid_c = np.clip(mid, 0.0, None)
    high_c = np.clip(high, 0.0, None)

    stacked = np.sort(np.vstack([low_c, mid_c, high_c]), axis=0)
    return stacked[0], stacked[1], stacked[2]


def _compute_regression_metrics(
    y_true_views: np.ndarray,
    low_views: np.ndarray,
    mid_views: np.ndarray,
    high_views: np.ndarray,
    conformal_low: np.ndarray | None = None,
    conformal_high: np.ndarray | None = None,
) -> dict[str, Any]:
    """Compute MAE, MdAPE, WAPE, pinball loss (log & view scale), and PICP."""
    y_true = np.clip(y_true_views.astype(np.float64), 0.0, None)
    abs_err = np.abs(y_true - mid_views)
    mae = float(np.mean(abs_err))
    wape = float(np.sum(abs_err) / max(float(np.sum(y_true)), 1.0) * 100.0)

    nonzero = y_true > 0
    mdape = float(np.median(abs_err[nonzero] / y_true[nonzero]) * 100.0) if nonzero.any() else float("nan")

    y_log = np.log1p(y_true)
    pb_q10 = _pinball_loss(y_log, np.log1p(low_views), 0.10)
    pb_q50 = _pinball_loss(y_log, np.log1p(mid_views), 0.50)
    pb_q90 = _pinball_loss(y_log, np.log1p(high_views), 0.90)
    avg_pb_log = (pb_q10 + pb_q50 + pb_q90) / 3.0

    # Signed bias ratio (median of (pred - actual) / actual) highlights era shifts honestly.
    signed_rel = float(np.median((mid_views[nonzero] - y_true[nonzero]) / y_true[nonzero]) * 100.0) if nonzero.any() else 0.0

    raw_picp = float(np.mean((y_true >= low_views) & (y_true <= high_views)) * 100.0)
    out: dict[str, Any] = {
        "n_posts": int(len(y_true)),
        "mae": round(mae, 1),
        "mdape_pct": round(mdape, 2),
        "wape_pct": round(wape, 2),
        "signed_median_bias_pct": round(signed_rel, 2),
        "pinball_log_q10": round(pb_q10, 4),
        "pinball_log_q50": round(pb_q50, 4),
        "pinball_log_q90": round(pb_q90, 4),
        "pinball_log_avg": round(avg_pb_log, 4),
        "raw_picp_pct": round(raw_picp, 2),
        "mean_interval_width_views": round(float(np.mean(high_views - low_views)), 1),
        "median_interval_width_views": round(float(np.median(high_views - low_views)), 1),
    }
    if conformal_low is not None and conformal_high is not None:
        conf_picp = float(np.mean((y_true >= conformal_low) & (y_true <= conformal_high)) * 100.0)
        out["conformal_picp_pct"] = round(conf_picp, 2)
        out["conformal_median_width_views"] = round(float(np.median(conformal_high - conformal_low)), 1)
    return out


def _fit_quantile_trio(
    X_train: np.ndarray, y_train_log: np.ndarray
) -> dict[str, lgb.LGBMRegressor]:
    models: dict[str, lgb.LGBMRegressor] = {}
    for name, alpha in (("q10", 0.10), ("q50", 0.50), ("q90", 0.90)):
        model = lgb.LGBMRegressor(
            objective="quantile",
            metric="quantile",
            alpha=alpha,
            **LGBM_COMMON_PARAMS,
        )
        model.fit(X_train, y_train_log)
        models[name] = model
    return models


def _predict_trio_views(
    models: dict[str, lgb.LGBMRegressor],
    X: np.ndarray,
    conformal_q_hat_log: float = 0.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Predict raw (low, mid, high) views and conformalized (c_low, c_high) views."""
    p10_log = models["q10"].predict(X)
    p50_log = models["q50"].predict(X)
    p90_log = models["q90"].predict(X)

    # Sort in log space first to guarantee monotonicity before expm1 inversion.
    log_stack = np.sort(np.vstack([p10_log, p50_log, p90_log]), axis=0)
    low_log, mid_log, high_log = log_stack[0], log_stack[1], log_stack[2]

    raw_low, raw_mid, raw_high = _enforce_monotonicity(
        np.expm1(np.clip(low_log, 0.0, 22.0)),
        np.expm1(np.clip(mid_log, 0.0, 22.0)),
        np.expm1(np.clip(high_log, 0.0, 22.0)),
    )

    c_low_log = np.clip(low_log - conformal_q_hat_log, 0.0, 22.0)
    c_high_log = np.clip(high_log + conformal_q_hat_log, 0.0, 22.0)
    c_low, _, c_high = _enforce_monotonicity(
        np.expm1(c_low_log),
        raw_mid,
        np.expm1(c_high_log),
    )
    return raw_low, raw_mid, raw_high, c_low, c_high


def _compute_conformal_q_hat(
    y_cal_log: np.ndarray,
    cal_low_log: np.ndarray,
    cal_high_log: np.ndarray,
    target_coverage: float = 0.80,
) -> float:
    """Split-conformal nonconformity quantile in log1p(view_count) space."""
    n = len(y_cal_log)
    if n == 0:
        return 0.0
    scores = np.maximum(cal_low_log - y_cal_log, y_cal_log - cal_high_log)
    level = min(1.0, float(np.ceil((n + 1) * target_coverage) / n))
    return float(np.quantile(scores, level))


class InfluencerIntel:
    """Temporal LightGBM quantile forecaster + creator-level forecasting engine."""

    def __init__(self) -> None:
        self.models: dict[str, lgb.LGBMRegressor] = {}
        self.no_era_models: dict[str, lgb.LGBMRegressor] = {}
        self.eng_model: lgb.LGBMRegressor | None = None
        self.conformal_q_hat_log: float = 0.0
        self.conformal_q_hat_no_era_log: float = 0.0
        self.metadata: dict[str, Any] = {}

    def fit_and_evaluate(
        self,
        creators_df: pd.DataFrame,
        posts_df: pd.DataFrame,
        train_start: pd.Timestamp = TRAIN_START,
        calibration_start: pd.Timestamp = CALIBRATION_START,
        test_cutoff: pd.Timestamp = TEST_CUTOFF,
    ) -> dict[str, Any]:
        """Train models strictly on `< test_cutoff` and evaluate on `>= test_cutoff`."""
        feat_df = _build_causal_features(posts_df, creators_df)

        train_mask = (feat_df["published_at"] >= train_start) & (feat_df["published_at"] < test_cutoff)
        subtrain_mask = (feat_df["published_at"] >= train_start) & (feat_df["published_at"] < calibration_start)
        cal_mask = (feat_df["published_at"] >= calibration_start) & (feat_df["published_at"] < test_cutoff)
        test_mask = feat_df["published_at"] >= test_cutoff

        train_df = feat_df[train_mask].copy()
        subtrain_df = feat_df[subtrain_mask].copy()
        cal_df = feat_df[cal_mask].copy()
        test_df = feat_df[test_mask].copy()

        # Verify strict zero-overlap temporal ordering.
        assert train_df["published_at"].max() < test_df["published_at"].min(), (
            "Temporal leakage detected between train and test splits!"
        )

        # ---- 1. Split-conformal calibration (unseen 2026-08-27..2026-09-24 slice) ----
        X_sub_era = _to_float64_matrix(subtrain_df, ERA_FEATURE_COLS)
        y_sub_log = subtrain_df["log_views"].to_numpy(dtype=np.float64)
        X_cal_era = _to_float64_matrix(cal_df, ERA_FEATURE_COLS)
        y_cal_log = cal_df["log_views"].to_numpy(dtype=np.float64)

        sub_era_models = _fit_quantile_trio(X_sub_era, y_sub_log)
        cal_p10 = sub_era_models["q10"].predict(X_cal_era)
        cal_p50 = sub_era_models["q50"].predict(X_cal_era)
        cal_p90 = sub_era_models["q90"].predict(X_cal_era)
        cal_stack = np.sort(np.vstack([cal_p10, cal_p50, cal_p90]), axis=0)
        self.conformal_q_hat_log = _compute_conformal_q_hat(
            y_cal_log, cal_stack[0], cal_stack[2], target_coverage=0.80
        )

        # Same calibration for the no-era-flag ablation so comparison is apples-to-apples.
        X_sub_base = _to_float64_matrix(subtrain_df, BASE_FEATURE_COLS)
        X_cal_base = _to_float64_matrix(cal_df, BASE_FEATURE_COLS)
        sub_base_models = _fit_quantile_trio(X_sub_base, y_sub_log)
        cb_stack = np.sort(
            np.vstack([
                sub_base_models["q10"].predict(X_cal_base),
                sub_base_models["q50"].predict(X_cal_base),
                sub_base_models["q90"].predict(X_cal_base),
            ]),
            axis=0,
        )
        self.conformal_q_hat_no_era_log = _compute_conformal_q_hat(
            y_cal_log, cb_stack[0], cb_stack[2], target_coverage=0.80
        )

        # ---- 2. Train primary quantile models on full train window (< 2026-09-25) ----
        X_train_era = _to_float64_matrix(train_df, ERA_FEATURE_COLS)
        y_train_log = train_df["log_views"].to_numpy(dtype=np.float64)
        X_test_era = _to_float64_matrix(test_df, ERA_FEATURE_COLS)
        y_test_views = test_df["view_count"].to_numpy(dtype=np.float64)

        self.models = _fit_quantile_trio(X_train_era, y_train_log)
        r_low, r_mid, r_high, c_low, c_high = _predict_trio_views(
            self.models, X_test_era, conformal_q_hat_log=self.conformal_q_hat_log
        )

        # ---- 3. Train no-era-flag ablation models ----
        X_train_base = _to_float64_matrix(train_df, BASE_FEATURE_COLS)
        X_test_base = _to_float64_matrix(test_df, BASE_FEATURE_COLS)
        self.no_era_models = _fit_quantile_trio(X_train_base, y_train_log)
        nb_low, nb_mid, nb_high, nbc_low, nbc_high = _predict_trio_views(
            self.no_era_models, X_test_base, conformal_q_hat_log=self.conformal_q_hat_no_era_log
        )

        # ---- 4. Train shift-invariant engagement median model (visible rows only!) ----
        train_vis = train_df[train_df["log_eng_total"].notna()].copy()
        test_vis = test_df[test_df["log_eng_total"].notna()].copy()
        X_train_eng = _to_float64_matrix(train_vis, BASE_FEATURE_COLS)
        y_train_eng = train_vis["log_eng_total"].to_numpy(dtype=np.float64)
        X_test_eng = _to_float64_matrix(test_vis, BASE_FEATURE_COLS)
        y_test_eng = test_vis["eng_total"].to_numpy(dtype=np.float64)

        self.eng_model = lgb.LGBMRegressor(
            objective="quantile",
            metric="quantile",
            alpha=0.50,
            **LGBM_COMMON_PARAMS,
        )
        self.eng_model.fit(X_train_eng, y_train_eng)
        eng_pred = np.clip(np.expm1(np.clip(self.eng_model.predict(X_test_eng), 0.0, 20.0)), 0.0, None)

        # ---- 5. Compile honest held-out metrics ----
        short_mask = test_df["is_short_bool"].to_numpy()
        long_mask = ~short_mask

        eng_abs = np.abs(y_test_eng - eng_pred)
        eng_nz = y_test_eng > 0
        eng_metrics_overall = {
            "n_visible_posts": int(len(y_test_eng)),
            "n_excluded_hidden_or_disabled": int(len(test_df) - len(test_vis)),
            "mae": round(float(np.mean(eng_abs)), 1),
            "mdape_pct": round(float(np.median(eng_abs[eng_nz] / y_test_eng[eng_nz]) * 100.0), 2) if eng_nz.any() else None,
            "wape_pct": round(float(np.sum(eng_abs) / max(float(np.sum(y_test_eng)), 1.0) * 100.0), 2),
            "pinball_log_q50": round(_pinball_loss(np.log1p(y_test_eng), np.log1p(eng_pred), 0.50), 4),
        }

        eng_by_format: dict[str, dict[str, Any]] = {}
        vis_short = test_vis["is_short_bool"].to_numpy()
        for label, m in (("shorts", vis_short), ("long_form", ~vis_short)):
            yt = y_test_eng[m]
            yp = eng_pred[m]
            ae = np.abs(yt - yp)
            nz = yt > 0
            eng_by_format[label] = {
                "n_visible_posts": int(len(yt)),
                "mae": round(float(np.mean(ae)), 1),
                "mdape_pct": round(float(np.median(ae[nz] / yt[nz]) * 100.0), 2) if nz.any() else None,
                "wape_pct": round(float(np.sum(ae) / max(float(np.sum(yt)), 1.0) * 100.0), 2),
                "pinball_log_q50": round(_pinball_loss(np.log1p(yt), np.log1p(yp), 0.50), 4),
            }

        self.metadata = {
            "split": {
                "train_start": train_start.isoformat(),
                "calibration_start": calibration_start.isoformat(),
                "test_cutoff": test_cutoff.isoformat(),
                "historical_context_posts": int((feat_df["published_at"] < train_start).sum()),
                "train_posts": int(len(train_df)),
                "subtrain_posts": int(len(subtrain_df)),
                "calibration_posts": int(len(cal_df)),
                "test_posts": int(len(test_df)),
            },
            "feature_cols_era": ERA_FEATURE_COLS,
            "feature_cols_no_era": BASE_FEATURE_COLS,
            "conformal_q_hat_log": round(self.conformal_q_hat_log, 4),
            "conformal_q_hat_no_era_log": round(self.conformal_q_hat_no_era_log, 4),
            "views_with_era_flag": {
                "overall": _compute_regression_metrics(y_test_views, r_low, r_mid, r_high, c_low, c_high),
                "shorts": _compute_regression_metrics(
                    y_test_views[short_mask], r_low[short_mask], r_mid[short_mask], r_high[short_mask],
                    c_low[short_mask], c_high[short_mask],
                ),
                "long_form": _compute_regression_metrics(
                    y_test_views[long_mask], r_low[long_mask], r_mid[long_mask], r_high[long_mask],
                    c_low[long_mask], c_high[long_mask],
                ),
            },
            "views_no_era_flag_ablation": {
                "overall": _compute_regression_metrics(y_test_views, nb_low, nb_mid, nb_high, nbc_low, nbc_high),
                "shorts": _compute_regression_metrics(
                    y_test_views[short_mask], nb_low[short_mask], nb_mid[short_mask], nb_high[short_mask],
                    nbc_low[short_mask], nbc_high[short_mask],
                ),
                "long_form": _compute_regression_metrics(
                    y_test_views[long_mask], nb_low[long_mask], nb_mid[long_mask], nb_high[long_mask],
                    nbc_low[long_mask], nbc_high[long_mask],
                ),
            },
            "engagement_shift_invariant": {
                "overall": eng_metrics_overall,
                "by_format": eng_by_format,
            },
        }
        return self.metadata

    def forecast_creators(
        self,
        creators_df: pd.DataFrame,
        posts_df: pd.DataFrame,
        as_of_date: pd.Timestamp | str | None = None,
        use_conformal: bool = True,
    ) -> pd.DataFrame:
        """Forecast next-post views & engagement per creator using posts `< as_of_date`."""
        if not self.models or self.eng_model is None:
            raise RuntimeError("InfluencerIntel must be fitted or loaded before forecasting.")

        df = posts_df.copy()
        df["published_at"] = pd.to_datetime(df["published_at"], format="ISO8601", utc=True)

        if as_of_date is None:
            as_of_ts = df["published_at"].max() + pd.Timedelta(seconds=1)
        else:
            as_of_ts = pd.Timestamp(as_of_date)
            as_of_ts = as_of_ts.tz_localize("UTC") if as_of_ts.tzinfo is None else as_of_ts.tz_convert("UTC")

        hist = df[df["published_at"] < as_of_ts].copy()
        recent_90_start = as_of_ts - pd.Timedelta(days=90)
        subs_map = creators_df.set_index("channel_id")["subscriber_count"].astype(float).to_dict()
        niche_map = creators_df.set_index("channel_id")["niche"].to_dict()

        # Construct one next-post feature row per observed (channel_id, is_short).
        synth_rows: list[dict[str, Any]] = []
        format_mix_rows: list[dict[str, Any]] = []

        grouped_channel = {cid: grp for cid, grp in hist.groupby("channel_id", sort=False)}
        for _, crow in creators_df.iterrows():
            cid = str(crow["channel_id"])
            c_hist = grouped_channel.get(cid)
            if c_hist is None or c_hist.empty:
                format_mix_rows.append(
                    {
                        "channel_id": cid,
                        "recent_short_share": 0.5,
                        "dominant_format": "unknown",
                        "mix_source": "none",
                        "n_hist_posts": 0,
                    }
                )
                continue

            c_90 = c_hist[c_hist["published_at"] >= recent_90_start]
            if len(c_90) > 0:
                short_share = float(c_90["is_short"].mean())
                mix_source = "last_90d"
            else:
                short_share = float(c_hist["is_short"].mean())
                mix_source = "overall_fallback"

            dominant = "short" if short_share >= 0.5 else "long_form"
            format_mix_rows.append(
                {
                    "channel_id": cid,
                    "recent_short_share": round(short_share, 4),
                    "dominant_format": dominant,
                    "mix_source": mix_source,
                    "n_hist_posts": int(len(c_hist)),
                }
            )

            for is_short_b, g in c_hist.groupby("is_short", sort=False):
                g_sorted = g.sort_values(["published_at", "video_id"])
                views = g_sorted["view_count"].to_numpy(dtype=np.float64, na_value=np.nan)
                log_v = np.where(np.isnan(views), np.nan, np.log1p(np.clip(views, 0.0, None)))
                likes = pd.to_numeric(g_sorted["like_count"], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)
                comms = pd.to_numeric(g_sorted["comment_count"], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)
                safe_d = np.where(np.isnan(views) | (views <= 0), np.nan, np.maximum(views, 1.0))
                lr = np.where(np.isnan(likes), np.nan, np.clip(likes / safe_d, 0.0, 2.0))
                cr = np.where(np.isnan(comms), np.nan, np.clip(comms / safe_d, 0.0, 2.0))
                both_vis = (~np.isnan(likes)) & (~np.isnan(comms))
                log_eng = np.where(both_vis, np.log1p(np.clip(likes, 0.0, None) + np.clip(comms, 0.0, None)), np.nan)

                def _tail_med(arr: np.ndarray, w: int, min_n: int = 1) -> float:
                    tail = arr[-w:]
                    valid = tail[~np.isnan(tail)]
                    return float(np.median(valid)) if len(valid) >= min_n else np.nan

                def _tail_iqr(arr: np.ndarray, w: int, min_n: int = 3) -> float:
                    tail = arr[-w:]
                    valid = tail[~np.isnan(tail)]
                    if len(valid) < min_n:
                        return np.nan
                    return float(np.quantile(valid, 0.75) - np.quantile(valid, 0.25))

                diffs = g_sorted["published_at"].diff().dt.total_seconds().to_numpy(dtype=np.float64) / 86400.0
                valid_diffs = diffs[~np.isnan(diffs)]
                cadence_10 = float(np.median(valid_diffs[-10:])) if len(valid_diffs) >= 2 else np.nan
                last_dt = g_sorted["published_at"].iloc[-1]
                days_since = max(0.0, float((as_of_ts - last_dt).total_seconds() / 86400.0))

                durations = g_sorted["duration_sec"].to_numpy(dtype=np.float64, na_value=np.nan)
                med_dur = float(np.nanmedian(durations[-10:])) if not np.all(np.isnan(durations[-10:])) else np.nan
                pub_hours = g_sorted["published_at"].dt.hour.to_numpy(dtype=np.float64)
                pub_dows = g_sorted["published_at"].dt.dayofweek.to_numpy(dtype=np.float64)

                hid_l = g_sorted["likes_hidden"].to_numpy(dtype=np.float64)[-20:]
                dis_c = g_sorted["comments_disabled"].to_numpy(dtype=np.float64)[-20:]

                subs = float(subs_map.get(cid, 0.0))
                niche = str(niche_map.get(cid, ""))

                synth_rows.append(
                    {
                        "channel_id": cid,
                        "is_short_bool": bool(is_short_b),
                        "is_short": 1.0 if is_short_b else 0.0,
                        "niche_code": float(NICHE_TO_CODE.get(niche, -1)),
                        "log_subs": float(np.log1p(max(subs, 0.0))),
                        "log_duration_sec": float(np.log1p(max(med_dur, 0.0))) if not np.isnan(med_dur) else np.nan,
                        "publish_hour": float(np.median(pub_hours[-10:])) if len(pub_hours) else 12.0,
                        "publish_dow": float(np.median(pub_dows[-10:])) if len(pub_dows) else 3.0,
                        "days_since_last_post": days_since,
                        "cadence_median_days_10": cadence_10,
                        "lag_log_views_med_5": _tail_med(log_v, 5, 1),
                        "lag_log_views_med_10": _tail_med(log_v, 10, 1),
                        "lag_log_views_med_20": _tail_med(log_v, 20, 1),
                        "lag_log_views_iqr_5": _tail_iqr(log_v, 5, 3),
                        "lag_log_views_iqr_10": _tail_iqr(log_v, 10, 3),
                        "lag_log_views_iqr_20": _tail_iqr(log_v, 20, 3),
                        "lag_like_rate_med_10": _tail_med(lr, 10, 2),
                        "lag_comment_rate_med_10": _tail_med(cr, 10, 2),
                        "lag_log_eng_med_10": _tail_med(log_eng, 10, 2),
                        "hidden_likes_rate_20": float(np.mean(hid_l)) if len(hid_l) else np.nan,
                        "disabled_comments_rate_20": float(np.mean(dis_c)) if len(dis_c) else np.nan,
                        "past_post_count": float(len(g_sorted)),
                        "post_aug27_flag": 1.0 if as_of_ts >= AUG27_FLAG_DATE else 0.0,
                    }
                )

        synth_df = pd.DataFrame(synth_rows)
        mix_df = pd.DataFrame(format_mix_rows).set_index("channel_id")

        if not synth_df.empty:
            X_era = _to_float64_matrix(synth_df, ERA_FEATURE_COLS)
            X_base = _to_float64_matrix(synth_df, BASE_FEATURE_COLS)
            q_hat = self.conformal_q_hat_log if use_conformal else 0.0
            r_low, r_mid, r_high, c_low, c_high = _predict_trio_views(
                self.models, X_era, conformal_q_hat_log=q_hat
            )
            use_low = c_low if use_conformal else r_low
            use_high = c_high if use_conformal else r_high

            eng_pred = np.clip(
                np.expm1(np.clip(self.eng_model.predict(X_base), 0.0, 20.0)), 0.0, None
            )

            synth_df["pred_low_views"] = use_low
            synth_df["pred_expected_views"] = r_mid
            synth_df["pred_high_views"] = use_high
            synth_df["pred_raw_low_views"] = r_low
            synth_df["pred_raw_high_views"] = r_high
            synth_df["pred_engagement"] = eng_pred

        # Blend Shorts vs long-form predictions using each creator's recent 90-day format mix.
        out_rows: list[dict[str, Any]] = []
        grouped_synth = {cid: g for cid, g in synth_df.groupby("channel_id", sort=False)} if not synth_df.empty else {}

        for _, crow in creators_df.iterrows():
            cid = str(crow["channel_id"])
            mix_info = mix_df.loc[cid]
            short_share = float(mix_info["recent_short_share"])
            s_grp = grouped_synth.get(cid)

            if s_grp is None or s_grp.empty:
                out_rows.append(
                    {
                        "channel_id": cid,
                        "low_views": 0.0,
                        "expected_views": 0.0,
                        "high_views": 0.0,
                        "raw_low_views": 0.0,
                        "raw_high_views": 0.0,
                        "expected_engagement": 0.0,
                        "expected_like_rate": np.nan,
                        "uncertainty_ratio": 0.0,
                        "dominant_format": str(mix_info["dominant_format"]),
                        "recent_short_share": short_share,
                        "format_mix_source": str(mix_info["mix_source"]),
                    }
                )
                continue

            has_short = s_grp[s_grp["is_short_bool"]]
            has_long = s_grp[~s_grp["is_short_bool"]]

            if not has_short.empty and not has_long.empty:
                w_s, w_l = short_share, 1.0 - short_share
            elif not has_short.empty:
                w_s, w_l = 1.0, 0.0
            else:
                w_s, w_l = 0.0, 1.0

            def _blend(col: str) -> float:
                val = 0.0
                if w_s > 0.0 and not has_short.empty:
                    val += w_s * float(has_short[col].iloc[0])
                if w_l > 0.0 and not has_long.empty:
                    val += w_l * float(has_long[col].iloc[0])
                return max(0.0, val)

            def _blend_nan(col: str) -> float:
                parts: list[tuple[float, float]] = []
                if w_s > 0.0 and not has_short.empty:
                    v = float(has_short[col].iloc[0])
                    if not np.isnan(v):
                        parts.append((w_s, v))
                if w_l > 0.0 and not has_long.empty:
                    v = float(has_long[col].iloc[0])
                    if not np.isnan(v):
                        parts.append((w_l, v))
                if not parts:
                    return np.nan
                wt_sum = sum(w for w, _ in parts)
                return float(sum(w * v for w, v in parts) / wt_sum)

            low_v, exp_v, high_v = _enforce_monotonicity(
                np.array([_blend("pred_low_views")]),
                np.array([_blend("pred_expected_views")]),
                np.array([_blend("pred_high_views")]),
            )
            r_low_v, _, r_high_v = _enforce_monotonicity(
                np.array([_blend("pred_raw_low_views")]),
                exp_v,
                np.array([_blend("pred_raw_high_views")]),
            )
            low_f, exp_f, high_f = float(low_v[0]), float(exp_v[0]), float(high_v[0])
            exp_eng = _blend("pred_engagement")
            exp_lr = _blend_nan("lag_like_rate_med_10")
            unc_ratio = (high_f - low_f) / max(exp_f, 1.0)

            out_rows.append(
                {
                    "channel_id": cid,
                    "low_views": round(low_f, 1),
                    "expected_views": round(exp_f, 1),
                    "high_views": round(high_f, 1),
                    "raw_low_views": round(float(r_low_v[0]), 1),
                    "raw_high_views": round(float(r_high_v[0]), 1),
                    "expected_engagement": round(exp_eng, 1),
                    "expected_like_rate": round(exp_lr, 5) if not np.isnan(exp_lr) else np.nan,
                    "uncertainty_ratio": round(float(unc_ratio), 3),
                    "dominant_format": str(mix_info["dominant_format"]),
                    "recent_short_share": short_share,
                    "format_mix_source": str(mix_info["mix_source"]),
                }
            )

        return pd.DataFrame(out_rows)

    def save_artifacts(self, artifacts_dir: Path) -> None:
        """Persist trained LightGBM models & metadata offline for fast FastAPI startup."""
        artifacts_dir.mkdir(parents=True, exist_ok=True)
        for name, filename in (
            ("q10", "intel_q10.pkl"),
            ("q50", "intel_q50.pkl"),
            ("q90", "intel_q90.pkl"),
        ):
            with (artifacts_dir / filename).open("wb") as fh:
                pickle.dump(self.models[name], fh)

        with (artifacts_dir / "intel_eng_q50.pkl").open("wb") as fh:
            pickle.dump(self.eng_model, fh)

        with (artifacts_dir / "intel_metadata.json").open("w", encoding="utf-8") as fh:
            json.dump(self.metadata, fh, indent=2)

    @classmethod
    def load_artifacts(cls, artifacts_dir: Path) -> "InfluencerIntel":
        """Reload pre-trained LightGBM artifacts offline (<100ms)."""
        inst = cls()
        for name, filename in (
            ("q10", "intel_q10.pkl"),
            ("q50", "intel_q50.pkl"),
            ("q90", "intel_q90.pkl"),
        ):
            with (artifacts_dir / filename).open("rb") as fh:
                inst.models[name] = pickle.load(fh)
        with (artifacts_dir / "intel_eng_q50.pkl").open("rb") as fh:
            inst.eng_model = pickle.load(fh)
        with (artifacts_dir / "intel_metadata.json").open("r", encoding="utf-8") as fh:
            inst.metadata = json.load(fh)
        inst.conformal_q_hat_log = float(inst.metadata.get("conformal_q_hat_log", 0.0))
        inst.conformal_q_hat_no_era_log = float(inst.metadata.get("conformal_q_hat_no_era_log", 0.0))
        return inst
