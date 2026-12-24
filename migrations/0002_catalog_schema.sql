-- 0002 — serving catalog DDL.
--
-- The catalog is defined ONCE, inside ops.create_catalog_schema(target), and
-- created here as schema `catalog`. The load stage (milestone 6) calls the same
-- function for `catalog_staging`, bulk-loads with COPY, then runs
-- ops.create_catalog_indexes(target) (HNSW last), validates, and swaps schemas
-- in one transaction. A later migration that changes catalog DDL must replace
-- both functions AND alter the live `catalog` schema.

CREATE OR REPLACE FUNCTION ops.create_catalog_schema(target text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE
  ddl text := $ddl$
CREATE SCHEMA {s};

CREATE TABLE {s}.publishers (
  id       uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  name     text NOT NULL,
  country  text CHECK (country ~ '^[A-Z]{2}$')            -- ISO 3166-1 alpha-2
);

CREATE TABLE {s}.persons (
  id            uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  birth_year    int,
  death_year    int,
  wikidata_qid  text UNIQUE CHECK (wikidata_qid ~ '^Q[0-9]+$'),
  gender        text,                                     -- Wikidata P21, for collection quotas
  verified      boolean NOT NULL DEFAULT false,           -- identity confirmed (QID/OL/curator)
  verified_by   text
);

CREATE TABLE {s}.works (
  id               uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  primary_language text NOT NULL CHECK (primary_language ~ '^[a-z]{3}$'),
  first_published  text CHECK (first_published ~ '^-?[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$'),
  genres           text[] NOT NULL DEFAULT '{}',
  mood_tags        text[] NOT NULL DEFAULT '{}',
  tones            text[] NOT NULL DEFAULT '{}',
  fiction          boolean,
  page_bucket      text CHECK (page_bucket IN ('short', 'medium', 'long')),
  quality_score    int NOT NULL DEFAULT 0 CHECK (quality_score BETWEEN 0 AND 100),
  -- quality = meets the quality-work bar (served everywhere)
  -- basic   = served in search/detail only; hidden = stored, never served
  tier             text NOT NULL DEFAULT 'hidden' CHECK (tier IN ('quality', 'basic', 'hidden')),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'withdrawn')),
  merged_into      uuid REFERENCES {s}.works(id),
  embedding        vector(384),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'merged') = (merged_into IS NOT NULL))
);

CREATE TABLE {s}.editions (
  id              uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  work_id         uuid NOT NULL REFERENCES {s}.works(id) ON DELETE CASCADE,
  isbn13          text UNIQUE CHECK (isbn13 ~ '^97[89][0-9]{10}$'),
  isbn10          text CHECK (isbn10 ~ '^[0-9]{9}[0-9X]$'),
  language        text NOT NULL CHECK (language ~ '^[a-z]{3}$'),
  script          text NOT NULL CHECK (script ~ '^[A-Z][a-z]{3}$'),
  format          text,
  publisher_id    uuid REFERENCES {s}.publishers(id),
  published       text CHECK (published ~ '^-?[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$'),
  pages           int CHECK (pages > 0),
  cover_id        bigint,
  cover_source    text,
  is_translation  boolean NOT NULL DEFAULT false,
  translated_from text CHECK (translated_from ~ '^[a-z]{3}$'),
  CHECK (is_translation OR translated_from IS NULL)
);

-- Titles, person names, publisher names in every language/script/romanization.
CREATE TABLE {s}.names (
  id          uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  entity_type text NOT NULL CHECK (entity_type IN ('work', 'edition', 'person', 'publisher')),
  entity_id   uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('original', 'translated', 'romanized', 'alias')),
  language    text NOT NULL CHECK (language ~ '^[a-z]{3}$'),
  script      text NOT NULL CHECK (script ~ '^[A-Z][a-z]{3}$'),
  scheme      text CHECK (scheme IN ('iso15919', 'common')),   -- romanized only
  text        text NOT NULL CHECK (text <> ''),
  is_primary  boolean NOT NULL DEFAULT false,
  search_tsv  tsvector GENERATED ALWAYS AS
                (to_tsvector(ops.ts_config(language), ops.f_unaccent(text))) STORED,
  UNIQUE (entity_type, entity_id, kind, language, script, text),
  CHECK ((kind = 'romanized') = (scheme IS NOT NULL))
);

-- Descriptions are long text with their own translation flag (not in `names`).
CREATE TABLE {s}.descriptions (
  id                 uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  work_id            uuid NOT NULL REFERENCES {s}.works(id) ON DELETE CASCADE,
  edition_id         uuid REFERENCES {s}.editions(id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN ('original', 'translated')),
  language           text NOT NULL CHECK (language ~ '^[a-z]{3}$'),
  script             text NOT NULL CHECK (script ~ '^[A-Z][a-z]{3}$'),
  text               text NOT NULL CHECK (text <> ''),
  machine_translated boolean NOT NULL DEFAULT false,
  translated_from    text CHECK (translated_from ~ '^[a-z]{3}$'),
  CHECK ((kind = 'translated') = (translated_from IS NOT NULL))
);

CREATE TABLE {s}.contributions (
  id         uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  work_id    uuid NOT NULL REFERENCES {s}.works(id) ON DELETE CASCADE,
  edition_id uuid REFERENCES {s}.editions(id) ON DELETE CASCADE,
  person_id  uuid NOT NULL REFERENCES {s}.persons(id),
  role       text NOT NULL CHECK (role IN ('author', 'translator', 'editor', 'illustrator')),
  position   int NOT NULL DEFAULT 1 CHECK (position > 0),
  UNIQUE NULLS NOT DISTINCT (work_id, edition_id, person_id, role)
);

-- Controlled vocabulary: genres, moods and tones share one tree.
CREATE TABLE {s}.subjects (
  id        uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  slug      text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  kind      text NOT NULL CHECK (kind IN ('genre', 'mood', 'tone')),
  parent_id uuid REFERENCES {s}.subjects(id)
);

CREATE TABLE {s}.subject_labels (
  subject_id uuid NOT NULL REFERENCES {s}.subjects(id) ON DELETE CASCADE,
  language   text NOT NULL CHECK (language ~ '^[a-z]{3}$'),
  label      text NOT NULL,
  PRIMARY KEY (subject_id, language)
);

CREATE TABLE {s}.work_subjects (
  work_id    uuid NOT NULL REFERENCES {s}.works(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES {s}.subjects(id),
  weight     real NOT NULL DEFAULT 1 CHECK (weight BETWEEN 0 AND 1),  -- classifier confidence
  source     text NOT NULL,
  PRIMARY KEY (work_id, subject_id, source)
);

CREATE TABLE {s}.external_ids (
  entity_type text NOT NULL CHECK (entity_type IN ('work', 'edition', 'person', 'publisher')),
  entity_id   uuid NOT NULL,
  system      text NOT NULL,       -- openlibrary_work | openlibrary_edition | openlibrary_author
                                   -- | wikidata | googlebooks | isbn10 | publisher:<code> ...
  value       text NOT NULL,
  UNIQUE (system, value)
);

CREATE TABLE {s}.awards (
  id        uuid PRIMARY KEY DEFAULT ops.uuid_v7(),
  work_id   uuid NOT NULL REFERENCES {s}.works(id) ON DELETE CASCADE,
  award     text NOT NULL,         -- slug, e.g. sahitya_akademi
  award_qid text CHECK (award_qid ~ '^Q[0-9]+$'),
  year      int,
  language  text CHECK (language ~ '^[a-z]{3}$'),
  UNIQUE NULLS NOT DISTINCT (work_id, award, year)
);

CREATE TABLE {s}.provenance (
  entity_type      text NOT NULL,
  entity_id        uuid NOT NULL,
  field            text NOT NULL,
  source           text NOT NULL,
  source_record_id text,
  fetched_at       timestamptz NOT NULL,
  license          text NOT NULL,
  PRIMARY KEY (entity_type, entity_id, field, source)
);

CREATE TABLE {s}.similar_works (
  work_id    uuid NOT NULL REFERENCES {s}.works(id) ON DELETE CASCADE,
  similar_id uuid NOT NULL REFERENCES {s}.works(id) ON DELETE CASCADE,
  score      real NOT NULL,
  reason     text NOT NULL,        -- content | co_reading | co_rating | translation | blend
  rank       int NOT NULL CHECK (rank BETWEEN 1 AND 20),
  PRIMARY KEY (work_id, rank),
  UNIQUE (work_id, similar_id),
  CHECK (work_id <> similar_id)
);

CREATE TABLE {s}.popularity (
  work_id     uuid NOT NULL REFERENCES {s}.works(id) ON DELETE CASCADE,
  period_type text NOT NULL CHECK (period_type IN ('all', 'year', 'month', 'genre', 'language')),
  period      text NOT NULL,       -- 'all' | '2026' | '2026-06' | genre slug | language code
  score       real NOT NULL,
  PRIMARY KEY (work_id, period_type, period)
);

CREATE TABLE {s}.collection_candidates (
  language        text NOT NULL CHECK (language ~ '^[a-z]{3}$'),
  work_id         uuid NOT NULL REFERENCES {s}.works(id) ON DELETE CASCADE,
  rank            int NOT NULL CHECK (rank > 0),
  score           real NOT NULL,
  score_breakdown jsonb NOT NULL,
  generated_at    timestamptz NOT NULL,
  PRIMARY KEY (language, work_id),
  UNIQUE (language, rank)
);
$ddl$;
BEGIN
  IF target !~ '^catalog(_[a-z]+)?$' THEN
    RAISE EXCEPTION 'refusing to create catalog in schema %', target;
  END IF;
  EXECUTE replace(ddl, '{s}', quote_ident(target));
END $fn$;

-- Secondary indexes, built after bulk COPY. HNSW is last and optional so the
-- load stage can build it once embeddings are present.
CREATE OR REPLACE FUNCTION ops.create_catalog_indexes(target text, with_vector boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  ddl text := $ddl$
CREATE INDEX works_lang_tier_quality_idx ON {s}.works (primary_language, tier, quality_score DESC);
CREATE INDEX works_genres_idx    ON {s}.works USING gin (genres);
CREATE INDEX works_moods_idx     ON {s}.works USING gin (mood_tags);
CREATE INDEX works_fiction_idx   ON {s}.works (fiction, page_bucket);
CREATE INDEX editions_work_idx   ON {s}.editions (work_id);
CREATE INDEX editions_lang_idx   ON {s}.editions (language);
CREATE INDEX editions_isbn10_idx ON {s}.editions (isbn10);
CREATE INDEX names_entity_idx    ON {s}.names (entity_type, entity_id);
CREATE INDEX names_tsv_idx       ON {s}.names USING gin (search_tsv);
CREATE INDEX names_trgm_idx      ON {s}.names USING gin (lower(ops.f_unaccent(text)) gin_trgm_ops);
CREATE INDEX names_lang_idx      ON {s}.names (language, entity_type);
CREATE INDEX descriptions_work_idx  ON {s}.descriptions (work_id);
CREATE INDEX contributions_work_idx ON {s}.contributions (work_id);
CREATE INDEX contributions_person_idx ON {s}.contributions (person_id);
CREATE INDEX work_subjects_subject_idx ON {s}.work_subjects (subject_id);
CREATE INDEX external_ids_entity_idx ON {s}.external_ids (entity_type, entity_id);
CREATE INDEX awards_work_idx     ON {s}.awards (work_id);
CREATE INDEX popularity_period_idx ON {s}.popularity (period_type, period, score DESC);
CREATE INDEX collection_candidates_rank_idx ON {s}.collection_candidates (language, rank);
$ddl$;
BEGIN
  IF target !~ '^catalog(_[a-z]+)?$' THEN
    RAISE EXCEPTION 'refusing to index schema %', target;
  END IF;
  EXECUTE replace(ddl, '{s}', quote_ident(target));
  IF with_vector THEN
    EXECUTE format('CREATE INDEX works_embedding_hnsw ON %I.works USING hnsw (embedding vector_cosine_ops)', target);
  END IF;
END $fn$;

SELECT ops.create_catalog_schema('catalog');
SELECT ops.create_catalog_indexes('catalog', true);
