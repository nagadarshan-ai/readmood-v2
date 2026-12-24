"""Select the Open Library records the catalog needs (ingest, step 2).

Input:  parquet/openlibrary/<date>/{editions,works,authors,ratings,reading-log,redirects}.parquet
        parquet/wikidata/<date>/entities.parquet  (English rules b and c)
        parquet/bookcrossing/<snapshot>/rating.parquet + book.parquet (rule d)
Output: parquet/openlibrary/<date>/selected/{editions,works,authors}.parquet
        with a `rules` column saying why each record is in.

Scope rule, identical for every configured language:
  an edition is in scope when one of its languages maps to a configured language,
  OR it declares no usable language and its title contains a configured
  non-Latin script. English (the bridge) is selected only through the M1 rules:
    a  translations of works in configured languages (shared OL work, or
       `translated_from` a configured language, or a Wikidata translation link)
    b  Indian writing in English (Wikidata rule-b set; OL subjects in
       `indian_english_subjects`; English works by authors of in-scope works)
    c  award works / laureates' major works (Wikidata, config/awards.yaml)
    d  popular works by reader activity (OL ratings + reading log, Book-Crossing),
       a candidate pool of `english_pool_factor` x the cap; `derive` applies the cap.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import duckdb
import regex

from pipeline import config, paths

SOURCE = "openlibrary"
ENGLISH_POOL_FACTOR = 4
# LoC subject headings OL inherits from MARC records for Indian writing in English.
INDIAN_ENGLISH_SUBJECTS = [
    "Indic fiction (English)",
    "Indic literature (English)",
    "Indic poetry (English)",
    "Indic drama (English)",
    "Indic essays (English)",
    "Indian fiction (English)",
    "Indian literature (English)",
    "Indian poetry (English)",
]


def script_char_class(cfg: config.Config) -> str:
    """RE2 character class covering every configured non-Latin script, built by
    scanning Unicode with the same script properties ScriptDetector uses."""
    pats = [
        regex.compile(rf"\p{{Script={s.unicode}}}")
        for code, s in cfg.scripts.items()
        if code != "Latn"
    ]
    ranges: list[tuple[int, int]] = []
    for cp in range(0x0590, 0x1FFFF):
        if any(p.match(chr(cp)) for p in pats):
            if ranges and ranges[-1][1] == cp - 1:
                ranges[-1] = (ranges[-1][0], cp)
            else:
                ranges.append((cp, cp))
    return "[" + "".join(f"\\x{{{a:04X}}}-\\x{{{b:04X}}}" for a, b in ranges) + "]"


def _q(path: Path) -> str:
    return "'" + path.as_posix().replace("'", "''") + "'"


def select(
    cfg: config.Config, ol_date: str, wd_date: str | None, bx_snapshot: str | None, threads: int = 6
) -> dict[str, Any]:
    t0 = time.monotonic()
    src = paths.parquet(SOURCE, ol_date)
    out = paths.ensure(src / "selected")
    tmp = paths.ensure(paths.data_dir() / "tmp" / "duckdb")
    con = duckdb.connect(str(paths.ensure(paths.data_dir() / "tmp") / "select.duckdb"))
    con.execute(
        f"SET threads={threads}; SET memory_limit='{paths.duckdb_memory()}'; SET temp_directory={_q(tmp)};"
        " SET preserve_insertion_order=false; SET enable_progress_bar=false"
    )

    bridge = cfg.by_tier("bridge")[0]
    code_map = cfg.code_map
    eng_codes = [c for c, iso in code_map.items() if iso == bridge]
    indic_codes = [c for c, iso in code_map.items() if iso != bridge]
    con.execute("CREATE OR REPLACE TABLE code_map (code VARCHAR, iso VARCHAR)")
    con.executemany("INSERT INTO code_map VALUES (?, ?)", list(code_map.items()))
    cls = script_char_class(cfg)
    stats: dict[str, Any] = {}

    # 1. Lean edition index over ALL editions (one JSON pass, reused below).
    lean = out / "_editions_lean.parquet"
    if not lean.exists():
        con.execute(f"""
        COPY (
          SELECT key,
                 json_extract_string(json, '$.works[0].key') AS work_key,
                 list_transform(coalesce(json_extract_string(json, '$.languages[*].key'), []),
                                lambda x: replace(x, '/languages/', '')) AS langs,
                 list_transform(coalesce(json_extract_string(json, '$.translated_from[*].key'), []),
                                lambda x: replace(x, '/languages/', '')) AS translated_from,
                 json_extract_string(json, '$.title') AS title,
                 coalesce(json_extract_string(json, '$.isbn_13[*]'), []) AS isbn13,
                 coalesce(json_extract_string(json, '$.isbn_10[*]'), []) AS isbn10,
                 coalesce(json_extract_string(json, '$.authors[*].key'), []) AS author_keys
            FROM read_parquet({_q(src / "editions.parquet")})
           WHERE type = '/type/edition' AND json_valid(json)
        ) TO {_q(lean)} (FORMAT parquet, COMPRESSION zstd)""")
    con.execute(f"CREATE OR REPLACE VIEW ed AS SELECT * FROM read_parquet({_q(lean)})")
    stats["editions_total"] = con.execute("SELECT count(*) FROM ed").fetchone()[0]  # type: ignore[index]
    for kind in ("editions", "works", "authors"):
        stats[f"{kind}_invalid_json"] = con.execute(
            f"SELECT count(*) FROM read_parquet({_q(src / f'{kind}.parquet')}) WHERE NOT json_valid(json)"
        ).fetchone()[0]  # type: ignore[index]
    # Equi-join indexes (list_contains over 50M rows would be a nested loop).
    con.execute("""CREATE OR REPLACE TABLE isbn_ix AS
        SELECT DISTINCT upper(replace(i, '-', '')) AS isbn, work_key
          FROM (SELECT unnest(isbn13 || isbn10) AS i, work_key FROM ed WHERE work_key IS NOT NULL)""")
    con.execute(f"""CREATE OR REPLACE TABLE eng_ed_authors AS
        SELECT DISTINCT unnest(author_keys) AS akey, work_key FROM ed
         WHERE work_key IS NOT NULL
           AND list_has_any(langs, {[c for c, i in code_map.items() if i == bridge]!r}::VARCHAR[])""")

    # 2. In-scope editions for every configured non-bridge language.
    con.execute(f"""
    CREATE OR REPLACE TABLE scope_ed AS
    SELECT key, work_key, 'lang' AS rule FROM ed
     WHERE list_has_any(langs, {indic_codes!r}::VARCHAR[])
    UNION
    SELECT key, work_key, 'script' FROM ed
     WHERE (len(list_filter(langs, lambda x: x NOT IN ('und', 'mul', 'zxx'))) = 0)
       AND regexp_matches(coalesce(title, ''), '{cls}')""")
    con.execute(
        "CREATE OR REPLACE TABLE scope_works AS SELECT DISTINCT work_key FROM scope_ed"
        " WHERE work_key IS NOT NULL"
    )
    con.execute("""CREATE OR REPLACE TABLE scope_authors AS
        SELECT DISTINCT unnest(author_keys) AS akey FROM ed WHERE key IN (SELECT key FROM scope_ed)""")

    # 3. English rules.
    eng = f"list_has_any(langs, {eng_codes!r}::VARCHAR[])"
    con.execute(f"""
    CREATE OR REPLACE TABLE eng_rules (work_key VARCHAR, rule VARCHAR);
    INSERT INTO eng_rules
      SELECT DISTINCT work_key, 'a_translations_of_launch_works' FROM ed
       WHERE {eng} AND work_key IS NOT NULL
         AND (work_key IN (SELECT work_key FROM scope_works)
              OR list_has_any(translated_from, {indic_codes!r}::VARCHAR[]));""")

    works_pq = _q(src / "works.parquet")
    subj = ", ".join("'" + s.replace("'", "''") + "'" for s in INDIAN_ENGLISH_SUBJECTS)
    con.execute(f"""
    INSERT INTO eng_rules
      SELECT DISTINCT e.work_key, 'b_indian_writing_in_english' FROM ed e
       WHERE {eng} AND e.work_key IN (
         SELECT key FROM read_parquet({works_pq})
          WHERE json_valid(json)
            AND list_has_any(coalesce(json_extract_string(json, '$.subjects[*]'), []), [{subj}]))
      UNION
      SELECT DISTINCT x.work_key, 'b_indian_writing_in_english' FROM eng_ed_authors x
        JOIN scope_authors s ON s.akey = x.akey""")

    if wd_date:
        _wikidata_english_rules(con, wd_date, cfg.languages[bridge].wikidata_qid)

    _popular_rule(con, cfg, src, bx_snapshot)

    # 4. Materialize the selection with full JSON.
    con.execute("""CREATE OR REPLACE TABLE sel_works AS
        SELECT work_key, list(DISTINCT rule ORDER BY rule) AS rules FROM (
          SELECT work_key, 'lang:' || rule AS rule FROM scope_ed WHERE work_key IS NOT NULL
          UNION ALL SELECT work_key, 'eng:' || rule FROM eng_rules)
        GROUP BY work_key""")
    con.execute(f"""COPY (
        SELECT w.*, s.rules FROM read_parquet({works_pq}) w JOIN sel_works s ON s.work_key = w.key
         WHERE json_valid(w.json)
      ) TO {_q(out / "works.parquet")} (FORMAT parquet, COMPRESSION zstd)""")
    con.execute(f"""COPY (
        SELECT e.*, coalesce(se.rules, ['eng:edition_of_selected_work']) AS rules
          FROM read_parquet({_q(src / "editions.parquet")}) e
          JOIN ed l ON l.key = e.key
          LEFT JOIN (SELECT key, list(DISTINCT 'lang:' || rule) AS rules FROM scope_ed GROUP BY key) se
                 ON se.key = e.key
         WHERE se.key IS NOT NULL
            OR (l.work_key IN (SELECT work_key FROM eng_rules) AND {eng})
      ) TO {_q(out / "editions.parquet")} (FORMAT parquet, COMPRESSION zstd)""")
    con.execute(f"""COPY (
        SELECT a.* FROM read_parquet({_q(src / "authors.parquet")}) a
         WHERE a.key IN (
           SELECT unnest(coalesce(json_extract_string(json, '$.authors[*].author.key'), []))
             FROM read_parquet({_q(out / "works.parquet")})
           UNION SELECT unnest(coalesce(json_extract_string(json, '$.authors[*].key'), []))
             FROM read_parquet({_q(out / "editions.parquet")}))
      ) TO {_q(out / "authors.parquet")} (FORMAT parquet, COMPRESSION zstd)""")

    for name in ("works", "editions", "authors"):
        stats[f"selected_{name}"] = con.execute(
            f"SELECT count(*) FROM read_parquet({_q(out / f'{name}.parquet')})"
        ).fetchone()[0]  # type: ignore[index]
    stats["scope_editions_by_rule"] = dict(
        con.execute("SELECT rule, count(*) FROM scope_ed GROUP BY 1").fetchall()
    )
    stats["english_works_by_rule"] = dict(
        con.execute(
            "SELECT rule, count(DISTINCT work_key) FROM eng_rules GROUP BY 1 ORDER BY 1"
        ).fetchall()
    )
    stats["english_works_any_rule"] = con.execute(
        "SELECT count(DISTINCT work_key) FROM eng_rules"
    ).fetchone()[0]  # type: ignore[index]
    stats["seconds"] = round(time.monotonic() - t0)
    (out / "stats.json").write_text(json.dumps(stats, indent=1, default=str), encoding="utf-8")
    (out / "_SUCCESS").write_text(ol_date)
    return stats


def _wikidata_english_rules(con: duckdb.DuckDBPyConnection, wd_date: str, bridge_qid: str) -> None:
    """Rules a/b/c via Wikidata: OL work IDs (P648) and ISBNs (P212/P957) of
    English editions/works tagged by the Wikidata ingest."""
    ents = _q(paths.parquet("wikidata", wd_date) / "entities.parquet")
    con.execute(f"""
    CREATE OR REPLACE TABLE wd_eng AS
    WITH e AS (
      SELECT qid, tags,
             coalesce(json_extract_string(json, '$.claims.P648[*].mainsnak.datavalue.value'), []) AS olids,
             coalesce(json_extract_string(json, '$.claims.P212[*].mainsnak.datavalue.value'), [])
               || coalesce(json_extract_string(json, '$.claims.P957[*].mainsnak.datavalue.value'), []) AS isbns,
             coalesce(json_extract_string(json, '$.claims.P407[*].mainsnak.datavalue.value.id'), []) AS langs,
             coalesce(json_extract_string(json, '$.claims.P629[*].mainsnak.datavalue.value.id'), []) AS edition_of
        FROM read_parquet({ents})
    ),
    indic AS (SELECT qid FROM e WHERE len(list_filter(tags, lambda t: t LIKE 'lang:%')) > 0),
    tagged AS (
      SELECT olids, isbns, CASE
          WHEN list_has_any(edition_of, (SELECT list(qid) FROM indic)) AND list_contains(langs, '{bridge_qid}')
            THEN 'a_translations_of_launch_works'
          WHEN list_contains(tags, 'eng:b_indian_writing_in_english') THEN 'b_indian_writing_in_english'
          WHEN len(list_filter(tags, lambda t: t LIKE 'award:%' OR t LIKE 'laureate_work:%')) > 0
            THEN 'c_global_awards_and_classics' END AS rule,
          tags
        FROM e)
    SELECT * FROM tagged WHERE rule IS NOT NULL""")
    # Award rule c is only for awards flagged english_rule_c.
    rule_c = [s for s, a in _awards().items() if a.get("english_rule_c")]
    con.execute(f"""DELETE FROM wd_eng WHERE rule = 'c_global_awards_and_classics'
        AND NOT list_has_any(tags, list_transform({rule_c!r}::VARCHAR[], lambda s: 'award:' || s)
                                   || list_transform({rule_c!r}::VARCHAR[], lambda s: 'laureate_work:' || s))""")
    con.execute("""
    INSERT INTO eng_rules
      SELECT DISTINCT '/works/' || olid, rule
        FROM (SELECT unnest(olids) AS olid, rule FROM wd_eng) WHERE olid LIKE '%W'
      UNION
      SELECT DISTINCT ed.work_key, w.rule
        FROM (SELECT '/books/' || unnest(olids) AS k, rule FROM wd_eng) w
        JOIN ed ON ed.key = w.k WHERE ed.work_key IS NOT NULL
      UNION
      SELECT DISTINCT ix.work_key, w.rule
        FROM (SELECT upper(replace(unnest(isbns), '-', '')) AS isbn, rule FROM wd_eng) w
        JOIN isbn_ix ix ON ix.isbn = w.isbn""")


def _awards() -> dict[str, dict[str, Any]]:
    from pipeline.sources.wikidata import load_awards

    return load_awards()


def _popular_rule(
    con: duckdb.DuckDBPyConnection, cfg: config.Config, src: Path, bx_snapshot: str | None
) -> None:
    cap = cfg.languages[cfg.by_tier("bridge")[0]].english_cap
    pool = (cap.target_works if cap else 28000) * ENGLISH_POOL_FACTOR
    con.execute(f"""
    CREATE OR REPLACE TABLE activity AS
    SELECT work_key, sum(n) AS n FROM (
      SELECT coalesce(r.new_key, x.work_key) AS work_key, count(*) AS n FROM (
        SELECT work_key FROM read_parquet({_q(src / "ratings.parquet")})
        UNION ALL SELECT work_key FROM read_parquet({_q(src / "reading-log.parquet")})) x
      LEFT JOIN (SELECT key AS old_key,
                        json_extract_string(json, '$.location') AS new_key
                   FROM read_parquet({_q(src / "redirects.parquet")})) r ON r.old_key = x.work_key
      GROUP BY 1
    ) GROUP BY 1""")
    if bx_snapshot:
        bx = paths.parquet("bookcrossing", bx_snapshot)
        con.execute(f"""
        INSERT INTO activity
        SELECT ix.work_key, count(*) FROM read_parquet({_q(bx / "rating.parquet")}) r
          JOIN isbn_ix ix ON ix.isbn = upper(replace(r.isbn, '-', ''))
         GROUP BY 1""")
    con.execute(f"""
    INSERT INTO eng_rules
    SELECT work_key, 'd_popular_by_reader_activity' FROM (
      SELECT a.work_key, sum(a.n) AS n FROM activity a
       WHERE a.work_key IN (SELECT work_key FROM eng_ed_authors)
       GROUP BY 1 ORDER BY n DESC LIMIT {pool})""")
    con.execute(f"COPY activity TO {_q(src / 'selected' / 'activity.parquet')} (FORMAT parquet)")
