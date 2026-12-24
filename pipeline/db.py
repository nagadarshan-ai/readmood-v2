"""Versioned SQL migrations (migrations/NNNN_name.sql).

Each file runs in its own transaction and is recorded in ops.schema_migrations
with a checksum; editing an applied migration is an error — add a new one.
"""

from __future__ import annotations

import hashlib
import os
import re
from dataclasses import dataclass
from pathlib import Path

import psycopg

from pipeline.config import ROOT

MIGRATIONS_DIR = ROOT / "migrations"
_NAME = re.compile(r"^(?P<version>\d{4})_[a-z0-9_]+\.sql$")

# Tables required by the data model (section F), per schema.
CATALOG_TABLES = frozenset(
    {
        "works",
        "editions",
        "names",
        "descriptions",
        "persons",
        "contributions",
        "publishers",
        "subjects",
        "subject_labels",
        "work_subjects",
        "external_ids",
        "awards",
        "provenance",
        "similar_works",
        "popularity",
        "collection_candidates",
    }
)
OPS_TABLES = frozenset(
    {
        "schema_migrations",
        "languages",
        "catalog_versions",
        "quarantine",
        "review_queue",
        "review_events",
        "curated_collections",
        "collection_items",
        "collection_events",
    }
)


@dataclass(frozen=True)
class Migration:
    version: int
    name: str
    path: Path

    @property
    def sql(self) -> str:
        return self.path.read_text(encoding="utf-8")

    @property
    def checksum(self) -> str:
        return hashlib.sha256(self.sql.replace("\r\n", "\n").encode()).hexdigest()


def discover(directory: Path = MIGRATIONS_DIR) -> list[Migration]:
    found: list[Migration] = []
    for path in sorted(directory.glob("*.sql")):
        m = _NAME.match(path.name)
        if not m:
            raise ValueError(f"bad migration filename {path.name} (want NNNN_snake_name.sql)")
        found.append(Migration(int(m["version"]), path.stem, path))
    versions = [m.version for m in found]
    if versions != list(range(1, len(found) + 1)):
        raise ValueError(f"migration versions must be 1..N with no gaps, got {versions}")
    return found


def connect(url: str | None = None) -> psycopg.Connection[tuple[object, ...]]:
    url = url or os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL is not set")
    return psycopg.connect(url, autocommit=False)


def _ensure_table(conn: psycopg.Connection[tuple[object, ...]]) -> None:
    conn.execute("CREATE SCHEMA IF NOT EXISTS ops")
    conn.execute(
        """CREATE TABLE IF NOT EXISTS ops.schema_migrations (
             version int PRIMARY KEY, name text NOT NULL, checksum text NOT NULL,
             applied_at timestamptz NOT NULL DEFAULT now())"""
    )
    conn.commit()


def applied(conn: psycopg.Connection[tuple[object, ...]]) -> dict[int, str]:
    _ensure_table(conn)
    rows = conn.execute("SELECT version, checksum FROM ops.schema_migrations").fetchall()
    return {int(v): str(c) for v, c in rows}  # type: ignore[call-overload]


def migrate(conn: psycopg.Connection[tuple[object, ...]]) -> list[str]:
    """Apply pending migrations. Returns the names applied."""
    done = applied(conn)
    ran: list[str] = []
    for m in discover():
        if m.version in done:
            if done[m.version] != m.checksum:
                raise SystemExit(f"{m.name} was edited after it was applied; add a new migration")
            continue
        with conn.transaction():
            conn.execute(m.sql.encode())
            conn.execute(
                "INSERT INTO ops.schema_migrations (version, name, checksum) VALUES (%s, %s, %s)",
                (m.version, m.name, m.checksum),
            )
        ran.append(m.name)
    conn.commit()
    return ran


def tables(conn: psycopg.Connection[tuple[object, ...]], schema: str) -> set[str]:
    rows = conn.execute(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = %s", (schema,)
    ).fetchall()
    return {str(r[0]) for r in rows}


def _columns(conn: psycopg.Connection[tuple[object, ...]], schema: str) -> list[tuple[object, ...]]:
    return conn.execute(
        """SELECT table_name, column_name, data_type, udt_name, is_nullable,
                  coalesce(column_default, ''), coalesce(generation_expression, '')
             FROM information_schema.columns WHERE table_schema = %s
            ORDER BY table_name, ordinal_position""",
        (schema,),
    ).fetchall()


def check(conn: psycopg.Connection[tuple[object, ...]]) -> list[str]:
    """Migration check for CI: apply, re-apply (no-op), verify model + staging parity."""
    problems: list[str] = []
    migrate(conn)
    if again := migrate(conn):
        problems.append(f"re-running migrations applied {again}; they must be recorded once")
    if missing := CATALOG_TABLES - tables(conn, "catalog"):
        problems.append(f"catalog is missing tables {sorted(missing)}")
    if missing := OPS_TABLES - tables(conn, "ops"):
        problems.append(f"ops is missing tables {sorted(missing)}")

    # The load stage builds staging with the same function; prove it is identical.
    with conn.transaction(force_rollback=True):
        conn.execute("SELECT ops.create_catalog_schema('catalog_staging')")
        conn.execute("SELECT ops.create_catalog_indexes('catalog_staging', true)")
        if _columns(conn, "catalog") != _columns(conn, "catalog_staging"):
            problems.append("catalog_staging DDL differs from catalog — functions out of date")
        idx = conn.execute(
            """SELECT schemaname, count(*) FROM pg_indexes
                WHERE schemaname IN ('catalog', 'catalog_staging') GROUP BY 1"""
        ).fetchall()
        counts = {str(s): int(n) for s, n in idx}  # type: ignore[call-overload]
        if counts.get("catalog") != counts.get("catalog_staging"):
            problems.append(f"index count differs between catalog and staging: {counts}")
    conn.commit()
    return problems
