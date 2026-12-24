-- 0001 — extensions, helper functions, persistent `ops` schema.
--
-- Layout
--   catalog          Serving data, rebuilt by every pipeline load. Created by
--                    ops.create_catalog_schema() so that the load stage can build
--                    `catalog_staging` with byte-identical DDL and swap it in one
--                    transaction (catalog -> catalog_previous, staging -> catalog).
--   ops              Data that must survive a swap: review decisions, curated
--                    collections, quarantine, catalog versions. Rows refer to
--                    catalog entities by UUID only (no cross-schema FKs), because
--                    work/edition/person IDs are kept stable across refreshes.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE SCHEMA IF NOT EXISTS ops;

-- UUID v7 (RFC 9562): 48-bit Unix ms timestamp + random. Postgres 18 ships
-- uuidv7(); this keeps us independent of the Neon major version.
CREATE OR REPLACE FUNCTION ops.uuid_v7() RETURNS uuid
LANGUAGE plpgsql VOLATILE PARALLEL SAFE AS $$
DECLARE
  ts bytea := substring(int8send((extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3);
  b  bytea := ts || substring(uuid_send(gen_random_uuid()) FROM 7);
BEGIN
  b := set_byte(b, 6, (b'0111' || get_byte(b, 6)::bit(4))::bit(8)::int);   -- version 7
  b := set_byte(b, 8, (b'10'   || get_byte(b, 8)::bit(6))::bit(8)::int);   -- variant 10
  RETURN encode(b, 'hex')::uuid;
END $$;

-- unaccent() is STABLE; an IMMUTABLE wrapper lets it be used in indexes.
CREATE OR REPLACE FUNCTION ops.f_unaccent(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS
$$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

-- Search config per language: 'english' stemming for English, 'simple' for
-- every other language (no Indic stemmers ship with Postgres). Driven by a
-- lookup on the language code, not by per-language code paths.
CREATE OR REPLACE FUNCTION ops.ts_config(lang text) RETURNS regconfig
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS
$$ SELECT CASE WHEN lang = 'eng' THEN 'pg_catalog.english'::regconfig
               ELSE 'pg_catalog.simple'::regconfig END $$;

-- Snapshot of config/languages.yaml, written by every load.
CREATE TABLE ops.languages (
  iso639_3       text PRIMARY KEY CHECK (iso639_3 ~ '^[a-z]{3}$'),
  name           text NOT NULL,
  native_name    text NOT NULL,
  bcp47          text NOT NULL,
  scripts        text[] NOT NULL,
  direction      text NOT NULL CHECK (direction IN ('ltr', 'rtl')),
  declared_tier  text NOT NULL CHECK (declared_tier IN ('launch', 'bridge', 'beta', 'hold')),
  effective_tier text NOT NULL CHECK (effective_tier IN ('launch', 'bridge', 'beta', 'hold')),
  config_hash    text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ops.catalog_versions (
  id               uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  pipeline_version text NOT NULL,
  source_dates     jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {"openlibrary": "2026-10-31", ...}
  config_hash      text NOT NULL,
  scoring_version  int,
  row_counts       jsonb NOT NULL DEFAULT '{}'::jsonb,
  status           text NOT NULL DEFAULT 'staged'
                   CHECK (status IN ('staged', 'live', 'previous', 'retired', 'failed')),
  loaded_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX catalog_versions_one_live ON ops.catalog_versions ((true)) WHERE status = 'live';

CREATE TABLE ops.quarantine (
  id                 uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  catalog_version_id uuid REFERENCES ops.catalog_versions(id),
  source             text NOT NULL,
  entity_type        text,
  record             jsonb NOT NULL,
  reasons            text[] NOT NULL CHECK (cardinality(reasons) > 0),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quarantine_source_idx ON ops.quarantine (source, created_at DESC);

CREATE TABLE ops.review_queue (
  id            uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  kind          text NOT NULL CHECK (kind IN (
                  'low_confidence_match', 'suspected_duplicate', 'reader_submission',
                  'reported_error', 'correction', 'collection_proposal')),
  language      text,
  payload       jsonb NOT NULL,
  dedupe_key    text,                       -- re-runs never enqueue the same item twice
  status        text NOT NULL DEFAULT 'open'
                CHECK (status IN ('open', 'approved', 'rejected', 'merged', 'deferred')),
  submitted_by  text,                       -- Firebase uid or 'pipeline'
  reviewer      text,
  decision_note text,
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'open') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX review_queue_dedupe ON ops.review_queue (kind, dedupe_key)
  WHERE dedupe_key IS NOT NULL;
CREATE INDEX review_queue_open_idx ON ops.review_queue (kind, language) WHERE status = 'open';

-- Append-only log of every review decision (who, when, why). Decisions here are
-- applied as source 'curated' on the next refresh and beat automated sources.
CREATE TABLE ops.review_events (
  id          uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  queue_id    uuid NOT NULL REFERENCES ops.review_queue(id),
  actor       text NOT NULL,
  action      text NOT NULL,
  reason      text,
  patch       jsonb,                        -- field-level changes to apply
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_events_queue_idx ON ops.review_events (queue_id, created_at);

CREATE TABLE ops.curated_collections (
  id         uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  language   text NOT NULL,
  name       text NOT NULL,
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (language, name)
);
CREATE UNIQUE INDEX curated_collections_one_published
  ON ops.curated_collections (language) WHERE status = 'published';

CREATE TABLE ops.collection_items (
  collection_id uuid NOT NULL REFERENCES ops.curated_collections(id) ON DELETE CASCADE,
  work_id       uuid NOT NULL,              -- catalog.works.id (validated at load)
  position      int NOT NULL CHECK (position > 0),
  added_by      text NOT NULL,
  added_at      timestamptz NOT NULL DEFAULT now(),
  note          text,
  PRIMARY KEY (collection_id, work_id),
  UNIQUE (collection_id, position) DEFERRABLE INITIALLY DEFERRED
);

-- Who did what to a collection (selections, removals, reorders, publishes).
CREATE TABLE ops.collection_events (
  id            uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  collection_id uuid NOT NULL REFERENCES ops.curated_collections(id) ON DELETE CASCADE,
  work_id       uuid,
  actor         text NOT NULL,
  action        text NOT NULL CHECK (action IN ('add', 'remove', 'reorder', 'publish', 'unpublish', 'note')),
  detail        jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
