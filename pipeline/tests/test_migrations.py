"""Migration tests. File-level checks always run; DB checks need DATABASE_URL
pointing at a disposable Postgres with pgvector (CI provides one)."""

from __future__ import annotations

import os
import uuid
from pathlib import Path

import pytest
import yaml

from pipeline import config, db


def test_migrations_are_numbered_without_gaps() -> None:
    assert [m.version for m in db.discover()] == list(range(1, len(db.discover()) + 1))


def test_every_catalog_table_is_created_by_the_schema_function() -> None:
    sql = "\n".join(m.sql for m in db.discover())
    for table in db.CATALOG_TABLES:
        assert f"CREATE TABLE {{s}}.{table} (" in sql, table


needs_db = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="no DATABASE_URL")


@needs_db
@pytest.mark.db
def test_migration_check_passes() -> None:
    with db.connect() as conn:
        assert db.check(conn) == []


@needs_db
@pytest.mark.db
def test_uuid_v7_is_version_7_and_time_ordered() -> None:
    with db.connect() as conn:
        db.migrate(conn)
        rows = conn.execute("SELECT ops.uuid_v7() FROM generate_series(1, 50)").fetchall()
    ids = [uuid.UUID(str(r[0])) for r in rows]
    assert all(u.version == 7 and u.variant == uuid.RFC_4122 for u in ids)
    stamps = [u.int >> 80 for u in ids]
    assert stamps == sorted(stamps)


@needs_db
@pytest.mark.db
def test_constraints_reject_bad_rows() -> None:
    import psycopg

    with db.connect() as conn:
        db.migrate(conn)
        bad = [
            "INSERT INTO catalog.works (primary_language) VALUES ('kannada')",
            "INSERT INTO catalog.works (primary_language, first_published) VALUES ('kan', '36')",
            "INSERT INTO catalog.names (entity_type, entity_id, kind, language, script, text)"
            " VALUES ('work', ops.uuid_v7(), 'romanized', 'kan', 'Latn', 'Karvalo')",
        ]
        for stmt in bad:
            with (
                pytest.raises(psycopg.errors.CheckViolation),
                conn.transaction(force_rollback=True),
            ):
                conn.execute(stmt)


SAMPLES = Path(__file__).parent / "fixtures" / "script_samples.yaml"


def test_every_served_language_has_a_tokenizer_sample() -> None:
    samples = yaml.safe_load(SAMPLES.read_text(encoding="utf-8"))
    assert set(samples) == set(config.load().served)


@needs_db
@pytest.mark.db
def test_fulltext_keeps_each_script_word_whole() -> None:
    samples = yaml.safe_load(SAMPLES.read_text(encoding="utf-8"))
    with db.connect() as conn:
        db.migrate(conn)
        for lang, word in samples.items():
            row = conn.execute(
                "SELECT tsvector_to_array(to_tsvector(ops.ts_config(%s), ops.f_unaccent(%s)))",
                (lang, word),
            ).fetchone()
            assert row is not None and len(row[0]) == 1, (lang, word, row)  # type: ignore[arg-type]


@needs_db
@pytest.mark.db
def test_search_vectors_cover_native_and_romanized_text() -> None:
    with db.connect() as conn:
        db.migrate(conn)
    with db.connect() as conn, conn.transaction(force_rollback=True):
        wid = conn.execute(
            "INSERT INTO catalog.works (primary_language) VALUES ('kan') RETURNING id"
        ).fetchone()[0]  # type: ignore[index]
        conn.execute(
            """INSERT INTO catalog.names (entity_type, entity_id, kind, language, script,
                                          scheme, text) VALUES
               ('work', %s, 'original',  'kan', 'Knda', NULL, 'ಕರ್ವಾಲೊ'),
               ('work', %s, 'romanized', 'kan', 'Latn', 'iso15919', 'Karvālō')""",
            (wid, wid),
        )
        hits = conn.execute(
            """SELECT text FROM catalog.names
                WHERE search_tsv @@ plainto_tsquery(ops.ts_config(language), %s)
                   OR search_tsv @@ plainto_tsquery(ops.ts_config(language), %s)
                ORDER BY kind""",
            ("ಕರ್ವಾಲೊ", "karvalo"),
        ).fetchall()
        assert [h[0] for h in hits] == ["ಕರ್ವಾಲೊ", "Karvālō"]
