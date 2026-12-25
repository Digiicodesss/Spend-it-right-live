"""Deterministic Phase 2 ML & PuLP ILP optimization engine for Spend It Right."""

from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = BACKEND_DIR / "data"
ARTIFACTS_DIR = BACKEND_DIR / "artifacts"

CREATORS_PATH = DATA_DIR / "creators.parquet"
POSTS_PATH = DATA_DIR / "posts.parquet"
