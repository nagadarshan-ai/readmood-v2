# ReadMood book data platform

An offline pipeline that collects book data for the 22 scheduled Indian
languages and English, standardizes it, and loads a Postgres (Neon) catalog that
the Vercel `/api` routes read. It never runs inside Vercel (`.vercelignore`
excludes it).

## Layout

| Path | What it holds |
|---|---|
| `config/languages.yaml` | The language registry: all 23 languages, tiers, scripts, BCP 47 tags, fonts, source-code aliases, thresholds, `english_cap`. The only place a language is defined. |
| `config/scripts.yaml` | ISO 15924 scripts: Unicode script name, direction, Brahmic or not |
| `config/sources.yaml` | Sources, merge precedence, licenses, rate limits, refresh cadence |
| `config/scoring.yaml` | Versioned quality-score and collection-candidate weights and quotas |
| `migrations/` | Versioned SQL, applied in order and checksummed in `ops.schema_migrations` |
| `pipeline/` | Python 3.11 package (`readmood` CLI) and tests |
| `reports/` | `<stage>.md` reports written by each stage |
| `data/` | Local cache, raw, Parquet (git-ignored; mirrors the GCS bucket) |

## Running it

```sh
uv sync --all-extras                 # or: make install
uv run readmood config check         # validate config/ (make config-check)
DATABASE_URL=... uv run readmood db migrate   # make migrate
DATABASE_URL=... uv run readmood db check     # CI migration check
uv run pytest -q                     # DB tests need DATABASE_URL
make <stage>                         # ingest … load, one at a time
make all                             # all stages in order
```

Data location: set `READMOOD_DATA_DIR` (e.g. `D:/readmood-data`); a full
Open Library dump needs ~18 GB raw + ~25 GB Parquet.

| Stage | Command | Reads | Writes |
|---|---|---|---|
| ingest | `readmood ingest [--source openlibrary\|wikidata\|bookcrossing\|publisher]` | the internet | `raw/`, `parquet/`, `parquet/openlibrary/<date>/selected/` |
| normalize | `readmood normalize` | latest complete Parquet snapshots | `stage/normalize/*.parquet` |

Windows has no `make` by default; each target is a single `uv run readmood …`
command, so run that instead.

Local Postgres for the DB tests:

```sh
docker run -d --name readmood-pg -e POSTGRES_PASSWORD=pg -p 55432:5432 pgvector/pgvector:pg17
export DATABASE_URL=postgresql://postgres:pg@localhost:55432/postgres
```

## Database layout

- **`catalog`**: serving data, rebuilt by every load. The DDL exists once, in
  `ops.create_catalog_schema(target)`, plus `ops.create_catalog_indexes(target)`.
  The load stage builds `catalog_staging` with the same functions, bulk-loads it
  with COPY, adds indexes (HNSW last), validates it, then in one transaction
  renames `catalog` to `catalog_previous` and `catalog_staging` to `catalog`.
  Rollback is the reverse rename. `readmood db check` proves the staging DDL
  matches the live DDL.
- **`ops`**: data that must survive a swap: `languages` (config snapshot),
  `catalog_versions`, `quarantine`, `review_queue` + `review_events` (who, when,
  why), `curated_collections` + `collection_items` + `collection_events`. These
  tables refer to catalog rows by UUID, not by foreign key, because work, edition
  and person IDs stay the same across refreshes (they are re-resolved through
  `external_ids`).

Additions beyond the section F list, and why:

| Addition | Reason |
|---|---|
| `catalog.descriptions` | Descriptions need their own `original`/`translated` + `machine_translated` flags. They are long text, not names. |
| `persons.gender`, `persons.verified` | Needed for the "women writers" quota and for the "verified author" quality rule |
| `works.status` / `merged_into` | A duplicate merged by a reviewer keeps its ID as a redirect |
| `works.tier` = `quality` / `basic` / `hidden` | Store everything, serve only quality records |
| `names.scheme` (`iso15919` / `common`) | Separates the ISO 15919 romanization from common-spelling aliases |
| `subjects.kind` (`genre` / `mood` / `tone`) | One controlled vocabulary tree for all three |
| `ops.review_events`, `ops.collection_events` | Every decision and selection is logged |
| `ops.languages` | Lets the API read tiers without shipping YAML to Vercel |

Search: `names.search_tsv` is a generated column that uses
`ops.ts_config(language)` (`english` for `eng`, `simple` for every other
language) over unaccented text, indexed with GIN. Trigram search uses a GIN index
on `lower(ops.f_unaccent(text))`, so queries must use that same expression.
Tokenization of every served script is tested (`script_samples.yaml`).

IDs are UUID v7 (`ops.uuid_v7()`, independent of the Postgres major version).
Partial dates are ISO 8601 text (`1936`, `1936-06`, and negative years for
classical Sanskrit works).
