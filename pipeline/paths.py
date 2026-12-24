"""Where data lives. READMOOD_DATA_DIR moves it off the repo drive (e.g. D:/readmood-data).

<data>/raw/<source>/<date>/        untouched downloads (mirrored to gs://<bucket>/raw/...)
<data>/parquet/<source>/<date>/    ingest output (mirrored to gs://<bucket>/parquet/...)
<data>/stage/<stage>/              normalize/match/... outputs (latest run)
<data>/cache/<namespace>/          HTTP response cache
"""

from __future__ import annotations

import os
from pathlib import Path

from pipeline.config import ROOT

REPORTS = ROOT / "reports"


def data_dir() -> Path:
    return Path(os.environ.get("READMOOD_DATA_DIR") or ROOT / "data")


def raw(source: str, date: str) -> Path:
    return data_dir() / "raw" / source / date


def parquet(source: str, date: str) -> Path:
    return data_dir() / "parquet" / source / date


def stage(name: str) -> Path:
    return data_dir() / "stage" / name


def cache(namespace: str) -> Path:
    return data_dir() / "cache" / namespace


def latest_snapshot(kind: str, source: str) -> Path | None:
    base = data_dir() / kind / source
    dates = sorted(p for p in base.glob("*") if p.is_dir() and (p / "_SUCCESS").exists())
    return dates[-1] if dates else None


def ensure(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    return path


def duckdb_memory() -> str:
    """DuckDB memory cap (READMOOD_DUCKDB_MEMORY, default 3GB). Larger work
    spills to <data>/tmp/duckdb instead of exhausting RAM."""
    return os.environ.get("READMOOD_DUCKDB_MEMORY", "3GB")
