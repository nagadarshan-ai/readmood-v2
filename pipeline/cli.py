"""`readmood` command line. The Makefile targets call into this, so every stage
also runs on machines without `make` (e.g. `uv run readmood config check`)."""

from __future__ import annotations

import argparse
import sys
from collections import Counter

from pipeline import PIPELINE_VERSION, config

STAGES = ["ingest", "normalize", "match", "merge", "enrich", "derive", "embed", "recommend", "load"]
STAGE_MILESTONE = {
    "ingest": 2,
    "normalize": 2,
    "match": 3,
    "merge": 3,
    "enrich": 4,
    "derive": 4,
    "embed": 5,
    "recommend": 5,
    "load": 6,
}


def cmd_config_check(_: argparse.Namespace) -> int:
    cfg = config.load()
    tiers = Counter(lang.tier for lang in cfg.languages.values())
    print(
        f"config OK  hash={cfg.config_hash}  languages={len(cfg.languages)}  "
        + "  ".join(f"{t}={n}" for t, n in sorted(tiers.items()))
    )
    for code, lang in cfg.languages.items():
        print(
            f"  {code}  {lang.tier:<6}  {lang.bcp47:<9} {lang.direction}  "
            f"{','.join(lang.scripts):<9} {lang.name}"
        )
    return 0


def cmd_db_migrate(_: argparse.Namespace) -> int:
    from pipeline import db

    with db.connect() as conn:
        ran = db.migrate(conn)
    print("applied: " + (", ".join(ran) if ran else "nothing (up to date)"))
    return 0


def cmd_db_status(_: argparse.Namespace) -> int:
    from pipeline import db

    with db.connect() as conn:
        done = db.applied(conn)
    for m in db.discover():
        state = "applied" if m.version in done else "pending"
        if m.version in done and done[m.version] != m.checksum:
            state = "EDITED AFTER APPLY"
        print(f"  {m.name:<40} {state}")
    return 0


def cmd_db_check(_: argparse.Namespace) -> int:
    from pipeline import db

    with db.connect() as conn:
        problems = db.check(conn)
    for p in problems:
        print(f"FAIL  {p}")
    print("migration check OK" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0


def cmd_ingest(args: argparse.Namespace) -> int:
    from pipeline.stages import ingest

    print(ingest.run(config.load(), args.source or None, args.wikidata_date))
    return 0


def cmd_normalize(args: argparse.Namespace) -> int:
    from pipeline.stages import normalize

    print(normalize.run(config.load(), args.ol_date, args.wikidata_date, args.bx_snapshot))
    return 0


IMPLEMENTED = {"ingest": cmd_ingest, "normalize": cmd_normalize}


def cmd_stage(args: argparse.Namespace) -> int:
    print(
        f"stage '{args.stage}' is built in milestone {STAGE_MILESTONE[args.stage]}", file=sys.stderr
    )
    return 2


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="readmood", description=f"pipeline {PIPELINE_VERSION}")
    sub = p.add_subparsers(required=True)
    c = sub.add_parser("config").add_subparsers(required=True)
    c.add_parser("check", help="validate config/*.yaml").set_defaults(fn=cmd_config_check)
    d = sub.add_parser("db").add_subparsers(required=True)
    d.add_parser("migrate").set_defaults(fn=cmd_db_migrate)
    d.add_parser("status").set_defaults(fn=cmd_db_status)
    d.add_parser("check", help="CI migration check").set_defaults(fn=cmd_db_check)
    ing = sub.add_parser("ingest", help="sources -> raw archive -> Parquet -> selection")
    ing.add_argument(
        "--source",
        action="append",
        choices=["openlibrary", "wikidata", "bookcrossing", "publisher"],
        help="repeatable; default all",
    )
    ing.add_argument("--wikidata-date", help="snapshot date to (re)use, default today")
    ing.set_defaults(fn=cmd_ingest)
    nor = sub.add_parser("normalize", help="standardize every source")
    nor.add_argument("--ol-date")
    nor.add_argument("--wikidata-date")
    nor.add_argument("--bx-snapshot")
    nor.set_defaults(fn=cmd_normalize)
    for stage in STAGES:
        if stage not in IMPLEMENTED:
            sub.add_parser(stage).set_defaults(fn=cmd_stage, stage=stage)
    args = p.parse_args(argv)
    return int(args.fn(args))


if __name__ == "__main__":
    raise SystemExit(main())
