"""Raw archive: mirror local raw/ and parquet/ snapshots to the private GCS
bucket (gs://$GCS_BUCKET/raw/<source>/<date>/, /parquet/<source>/<date>/) and
keep the newest `keep` snapshots per source, locally and in the bucket.

Without GCS_BUCKET the archive is local only (and the report says so)."""

from __future__ import annotations

import os
import shutil
from pathlib import Path

from pipeline import paths


def bucket_name() -> str | None:
    return os.environ.get("GCS_BUCKET") or None


def upload_snapshot(kind: str, source: str, date: str) -> int:
    """Upload one snapshot directory; skips objects already present with the same size."""
    name = bucket_name()
    if not name:
        return 0
    from google.cloud import storage

    local = paths.data_dir() / kind / source / date
    bucket = storage.Client().bucket(name)
    existing = {b.name: b.size for b in bucket.list_blobs(prefix=f"{kind}/{source}/{date}/")}
    sent = 0
    for f in sorted(local.rglob("*")):
        if not f.is_file() or f.suffix in (".tmp", ".joining") or ".parts" in f.parts[-2]:
            continue
        key = f"{kind}/{source}/{date}/{f.relative_to(local).as_posix()}"
        if existing.get(key) == f.stat().st_size:
            continue
        blob = bucket.blob(key)
        blob.chunk_size = 64 * 1024 * 1024
        blob.upload_from_filename(str(f), timeout=3600)
        sent += 1
    return sent


def prune(kind: str, source: str, keep: int = 3) -> list[str]:
    """Delete all but the newest `keep` complete snapshots for a source."""
    base = paths.data_dir() / kind / source
    snaps = sorted(p for p in base.glob("*") if p.is_dir() and (p / "_SUCCESS").exists())
    removed = []
    for old in snaps[:-keep]:
        shutil.rmtree(old)
        removed.append(old.name)
    name = bucket_name()
    if name:
        from google.cloud import storage

        bucket = storage.Client().bucket(name)
        dates = sorted(
            {
                b.name.split("/")[2]
                for b in bucket.list_blobs(prefix=f"{kind}/{source}/")
                if b.name.count("/") >= 3
            }
        )
        for d in dates[:-keep]:
            for b in bucket.list_blobs(prefix=f"{kind}/{source}/{d}/"):
                b.delete()
            removed.append(f"gs:{d}")
    return removed


def local_size(path: Path) -> int:
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file())
