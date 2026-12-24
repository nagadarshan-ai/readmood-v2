"""Stage 1 — ingest: sources -> untouched raw archive -> Parquet -> selection.

Every step is resumable: downloads resume by byte range, Parquet files are
written atomically and skipped when present, HTTP responses are cached.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import json
from typing import Any

from pipeline import archive, config, paths
from pipeline.report import Report
from pipeline.sources import bookcrossing, openlibrary, openlibrary_select, publisher, wikidata


def run(cfg: config.Config, sources: list[str] | None = None, wd_date: str | None = None) -> str:
    sources = sources or ["openlibrary", "wikidata", "bookcrossing", "publisher"]
    rep = Report("ingest", cfg)
    done: dict[str, Any] = {}
    keep = int(cfg.sources.get("keep_snapshots", 3))

    if "bookcrossing" in sources:
        raw = paths.ensure(paths.raw(bookcrossing.SOURCE, bookcrossing.SNAPSHOT))
        if not (raw / "BX-CSV-Dump.zip").exists():
            from pipeline import net

            size = 26085508
            asyncio.run(
                net.download(
                    net.RemoteFile(bookcrossing.URL, size), raw / "BX-CSV-Dump.zip", connections=1
                )
            )
        (raw / "_SUCCESS").write_text(bookcrossing.SNAPSHOT)
        done["bookcrossing"] = {"snapshot": bookcrossing.SNAPSHOT, **bookcrossing.ingest()}

    if "wikidata" in sources:
        wd_date = wd_date or dt.date.today().isoformat()
        if not (paths.parquet(wikidata.SOURCE, wd_date) / "_SUCCESS").exists():
            done["wikidata"] = asyncio.run(wikidata.ingest(cfg, date=wd_date))
        else:
            done["wikidata"] = {"date": wd_date, "note": "snapshot already complete"}

    if "openlibrary" in sources:
        date, _raw = asyncio.run(openlibrary.download_all())
        counts = openlibrary.to_parquet(date)
        wd = _latest("wikidata")
        sel = openlibrary_select.select(cfg, date, wd, bookcrossing.SNAPSHOT)
        done["openlibrary"] = {"date": date, "parquet_rows": counts, "selection": sel}

    if "publisher" in sources:
        feeds = []
        base = paths.data_dir() / "raw" / publisher.SOURCE
        for date_dir in sorted(base.glob("*")) if base.exists() else []:
            for f in sorted(date_dir.rglob("*")):
                if f.suffix.lower() in (".xml", ".csv"):
                    feeds.append(
                        (
                            f.parent.name,
                            date_dir.name,
                            publisher.ingest_file(f, f.parent.name, date_dir.name),
                        )
                    )
        done["publisher"] = {"feeds": feeds or "none uploaded yet (admin upload tool: milestone 9)"}

    archived: dict[str, Any] = {}
    for kind in ("raw", "parquet"):
        for src_dir in sorted((paths.data_dir() / kind).glob("*")):
            snap = paths.latest_snapshot(kind, src_dir.name)
            if snap is None:
                continue
            archived[f"{kind}/{src_dir.name}/{snap.name}"] = {
                "local_gb": round(archive.local_size(snap) / 1e9, 2),
                "uploaded_objects": archive.upload_snapshot(kind, src_dir.name, snap.name),
                "pruned": archive.prune(kind, src_dir.name, keep),
            }
    _write(rep, cfg, done, archived)
    return rep.write()


def _latest(source: str) -> str | None:
    p = paths.latest_snapshot("parquet", source)
    return p.name if p else None


def _write(rep: Report, cfg: config.Config, done: dict[str, Any], archived: dict[str, Any]) -> None:
    bucket = archive.bucket_name()
    rep.para(
        f"Raw archive: {'gs://' + bucket if bucket else 'local only (GCS_BUCKET not set)'}"
        f" · data dir `{paths.data_dir()}`"
    )
    if "openlibrary" in done:
        ol = done["openlibrary"]
        rep.kv(f"Open Library dump {ol['date']}: rows in Parquet (all records)", ol["parquet_rows"])
        s = ol["selection"]
        rep.kv("Open Library selection", {k: v for k, v in s.items() if not isinstance(v, dict)})
        rep.kv("In-scope editions by scope rule", s.get("scope_editions_by_rule", {}))
        rep.kv(
            "English candidate works by M1 rule (pool before cap)",
            s.get("english_works_by_rule", {}),
        )
    if "wikidata" in done:
        w = done["wikidata"]
        rep.per_language(
            "Wikidata works found per language (SPARQL P407/P364)",
            {"works": {k.split(":", 1)[1]: v for k, v in w.items() if str(k).startswith("lang:")}},
        )
        rep.kv("Wikidata totals", {k: v for k, v in w.items() if not str(k).startswith("lang:")})
    if "bookcrossing" in done:
        rep.kv("Book-Crossing rows (raw, before repairs)", done["bookcrossing"])
    if "publisher" in done:
        rep.kv("Publisher / NBT feeds", {"feeds": json.dumps(done["publisher"]["feeds"])})
    rep.table(
        "Archive snapshots",
        ["snapshot", "local GB", "uploaded objects", "pruned"],
        [
            [k, v["local_gb"], v["uploaded_objects"], ", ".join(v["pruned"]) or "-"]
            for k, v in archived.items()
        ],
    )
