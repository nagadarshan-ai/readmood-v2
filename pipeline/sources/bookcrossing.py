"""Book-Crossing (Ziegler et al., 2004), from the original BX-CSV-Dump.zip.

Used ONLY for collaborative signals (ratings). Users are never imported as
accounts; the modified database is never published (see DATA_LICENSES.md).

Files are ';'-separated, '"'-quoted, backslash-escaped latin-1. Ingest keeps
every field as the raw string (plus its line number); `normalize` repairs
shifted rows, years and ages.
"""

from __future__ import annotations

import csv
import io
import zipfile
from pathlib import Path

import polars as pl

from pipeline import paths

SOURCE = "bookcrossing"
SNAPSHOT = "2004-09-01"  # the dataset is static; crawl ended Sept 2004
URL = (
    "https://web.archive.org/web/20161027170542id_/"
    "http://www2.informatik.uni-freiburg.de/~cziegler/BX/BX-CSV-Dump.zip"
)
# Canonical names (spec: book.csv, user.csv, rating.csv) -> names inside the zip.
FILES = {"book": "BX-Books.csv", "user": "BX-Users.csv", "rating": "BX-Book-Ratings.csv"}
ENCODING = "latin-1"


def _rows(raw: bytes) -> tuple[list[str], list[list[str]]]:
    text = io.StringIO(raw.decode(ENCODING), newline="")
    reader = csv.reader(text, delimiter=";", quotechar='"', escapechar="\\", doublequote=False)
    header = next(reader)
    return header, [row for row in reader if row]


def ingest(zip_path: Path | None = None) -> dict[str, int]:
    raw_dir = paths.raw(SOURCE, SNAPSHOT)
    zip_path = zip_path or raw_dir / "BX-CSV-Dump.zip"
    if not zip_path.exists():
        raise SystemExit(f"missing {zip_path}; download {URL}")
    out = paths.ensure(paths.parquet(SOURCE, SNAPSHOT))
    counts: dict[str, int] = {}
    with zipfile.ZipFile(zip_path) as z:
        names = {Path(n).name: n for n in z.namelist()}
        for canon, member in FILES.items():
            header, rows = _rows(z.read(names[member]))
            width = len(header)
            cols = [h.lower().replace("-", "_") for h in header]
            data: dict[str, list[object]] = {
                "line": [i + 2 for i in range(len(rows))],
                "n_fields": [len(r) for r in rows],
                **{c: [r[j] if j < len(r) else None for r in rows] for j, c in enumerate(cols)},
                "overflow": [r[width:] or None for r in rows],
            }
            frame = pl.DataFrame(data, schema_overrides={"overflow": pl.List(pl.Utf8)})
            frame.write_parquet(out / f"{canon}.parquet", compression="zstd")
            counts[canon] = len(rows)
    (out / "_SUCCESS").write_text(SNAPSHOT)
    return counts
