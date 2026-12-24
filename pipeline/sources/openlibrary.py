"""Open Library monthly dumps (https://openlibrary.org/developers/dumps).

ingest:  latest dump item on archive.org -> raw/openlibrary/<date>/*.txt.gz
         (MD5-verified, untouched) -> parquet/openlibrary/<date>/<kind>.parquet
         with columns (type, key, revision, last_modified, json) — every row, so
         later stages can select without re-reading the 17 GB of gzip.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import re
import time
from pathlib import Path
from typing import Any

import duckdb
import httpx
import pyarrow as pa
import pyarrow.parquet as pq

from pipeline import net, paths

SOURCE = "openlibrary"
KINDS = ("works", "editions", "authors", "ratings", "reading-log", "redirects")
# ratings / reading-log are TSVs with their own columns (see _SCHEMAS).
_NULL = r"\N"  # null marker in ratings / reading-log
_LATEST = "https://openlibrary.org/data/ol_dump_works_latest.txt.gz"
_ITEM = re.compile(r"/items/(ol_dump_(\d{4}-\d{2}-\d{2}))/")

_RECORD_COLS = {
    "type": "VARCHAR",
    "key": "VARCHAR",
    "revision": "BIGINT",
    "last_modified": "VARCHAR",
    "json": "VARCHAR",
}
_SCHEMAS: dict[str, dict[str, str]] = {
    "works": _RECORD_COLS,
    "editions": _RECORD_COLS,
    "authors": _RECORD_COLS,
    "redirects": _RECORD_COLS,
    # work key, edition key (may be empty), rating 1-5, date
    "ratings": {
        "work_key": "VARCHAR",
        "edition_key": "VARCHAR",
        "rating": "INTEGER",
        "date": "VARCHAR",
    },
    # work key, edition key, shelf (Want to Read | Currently Reading | Already Read), date
    "reading-log": {
        "work_key": "VARCHAR",
        "edition_key": "VARCHAR",
        "shelf": "VARCHAR",
        "date": "VARCHAR",
    },
}


async def latest_dump() -> tuple[str, str, dict[str, net.RemoteFile]]:
    """Return (dump date, archive item id, {kind: RemoteFile})."""
    headers = {"User-Agent": net.user_agent()}
    async with httpx.AsyncClient(headers=headers, timeout=60) as c:
        r = await c.head(_LATEST, follow_redirects=True)
        m = _ITEM.search(str(r.url))
        if not m:
            raise RuntimeError(f"cannot find dump item in {r.url}")
        item, date = m.group(1), m.group(2)
        meta = (await c.get(f"https://archive.org/metadata/{item}")).json()
    hosts = [h for h in (meta.get("d1"), meta.get("d2")) if h]
    files: dict[str, net.RemoteFile] = {}
    for f in meta["files"]:
        for kind in KINDS:
            if f["name"] == f"ol_dump_{kind}_{date}.txt.gz":
                urls = [f"https://{h}{meta['dir']}/{f['name']}" for h in hosts]
                files[kind] = net.RemoteFile(urls[0], int(f["size"]), f.get("md5"), tuple(urls[1:]))
    missing = set(KINDS) - set(files)
    if missing:
        raise RuntimeError(f"dump {date} is missing {sorted(missing)}")
    return date, item, files


async def download_all(connections: int = 8) -> tuple[str, Path]:
    date, _item, files = await latest_dump()
    raw = paths.ensure(paths.raw(SOURCE, date))
    # Small files first so later stages can be developed while editions arrive.
    for kind, f in sorted(files.items(), key=lambda kv: kv[1].size):
        dest = raw / f"ol_dump_{kind}_{date}.txt.gz"
        t = time.monotonic()
        print(f"download {dest.name} ({f.size / 1e9:.2f} GB)", flush=True)
        conns = connections if f.size > 200_000_000 else 2
        await net.download(f, dest, connections=conns)
        print(f"  done in {(time.monotonic() - t) / 60:.1f} min", flush=True)
    (raw / "_SUCCESS").write_text(date)
    return date, raw


_ARROW = {"VARCHAR": pa.string(), "BIGINT": pa.int64(), "INTEGER": pa.int32()}


def to_parquet(
    date: str, kinds: tuple[str, ...] = KINDS, threads: int = 6, batch: int = 50_000
) -> dict[str, int]:
    """Stream each .txt.gz line by line into Parquet in fixed-size batches.
    Memory stays bounded whatever the line length; malformed lines (wrong
    field count) are written to <kind>.rejects.jsonl, never dropped silently."""
    del threads  # kept for call compatibility
    raw = paths.raw(SOURCE, date)
    out = paths.ensure(paths.parquet(SOURCE, date))
    counts: dict[str, int] = {}
    for kind in kinds:
        src = raw / f"ol_dump_{kind}_{date}.txt.gz"
        dest = out / f"{kind}.parquet"
        if not dest.exists():
            _convert(src, dest, kind, batch)
        counts[kind] = pq.ParquetFile(dest).metadata.num_rows
    if all((out / f"{k}.parquet").exists() for k in KINDS):  # complete snapshot only
        (out / "_SUCCESS").write_text(date)
    return counts


def _convert(src: Path, dest: Path, kind: str, batch: int) -> None:
    cols = _SCHEMAS[kind]
    schema = pa.schema([(c, _ARROW[t]) for c, t in cols.items()])
    names, types = list(cols), list(cols.values())
    width = len(names)
    tmp = dest.with_suffix(".tmp")
    rejects = dest.with_suffix(".rejects.jsonl")
    writer = pq.ParquetWriter(tmp, schema, compression="zstd")
    buf: list[list[Any]] = [[] for _ in names]
    n = bad = 0
    started = time.monotonic()
    with (
        gzip.open(src, "rt", encoding="utf-8", errors="replace", newline="\n") as f,
        rejects.open("w", encoding="utf-8") as rej,
    ):
        for lineno, line in enumerate(f, 1):
            parts = line.rstrip("\n").split("\t")
            if len(parts) != width:
                bad += 1
                rej.write(
                    json.dumps(
                        {"line": lineno, "fields": len(parts), "text": line[:2000]},
                        ensure_ascii=False,
                    )
                    + "\n"
                )
                continue
            for i, (v, t) in enumerate(zip(parts, types, strict=True)):
                if v == _NULL or (v == "" and t != "VARCHAR"):
                    buf[i].append(None)
                elif t == "VARCHAR":
                    buf[i].append(v)
                else:
                    buf[i].append(int(v) if v.lstrip("-").isdigit() else None)
            n += 1
            if len(buf[0]) >= batch:
                writer.write_table(pa.table(dict(zip(names, buf, strict=True)), schema=schema))
                buf = [[] for _ in names]
                if n % 2_000_000 < batch:
                    print(
                        f"  {kind}: {n:,} rows ({(time.monotonic() - started) / 60:.1f} min)",
                        flush=True,
                    )
    if buf[0]:
        writer.write_table(pa.table(dict(zip(names, buf, strict=True)), schema=schema))
    writer.close()
    tmp.replace(dest)
    if not bad:
        rejects.unlink()
    print(f"  {kind}: {n:,} rows, {bad:,} malformed lines", flush=True)


def _duck(threads: int) -> duckdb.DuckDBPyConnection:
    tmp = paths.ensure(paths.data_dir() / "tmp" / "duckdb")
    con = duckdb.connect()
    con.execute(
        f"SET threads={threads}; SET memory_limit='{paths.duckdb_memory()}'; "
        f"SET temp_directory='{_p(tmp)}'; SET preserve_insertion_order=false"
    )
    return con


def _p(path: Path) -> str:
    return path.as_posix().replace("'", "''")


if __name__ == "__main__":
    asyncio.run(download_all())
