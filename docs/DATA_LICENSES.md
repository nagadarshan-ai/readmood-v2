# Data sources and licenses

The machine-readable record is `config/sources.yaml`. Every stored field carries
its source, fetch date and license (`provenance` table). Terms were checked on
2026-11-08; re-check them when a source changes its pages.

| Source | Used for | Terms (as verified) | Status |
|---|---|---|---|
| Open Library dumps and API | Works, editions, authors, covers (`cover_id` only), dated ratings and reading log | No license is declared on the dumps page or on the archive.org dump items. The licensing page (https://openlibrary.org/developers/licensing, last edited 2021-06-27) says the Internet Archive "does not assert any new copyright or other proprietary rights over any of the material in the Open Library database. There may be existing rights issues on some contributions and in some jurisdictions." | OK for bibliographic facts. Descriptions: **provisionally displayed during the build** (owner decision, 2026-11-08); review before public launch, since many are copied from publishers or retailers. |
| Wikidata | Native-script titles and names, genres, awards, translation links, identifiers, sitelink counts | CC0 1.0 | OK |
| Google Books API | Gap filling by ISBN (description, page count) | Google APIs Terms of Service and the Books API terms. Keep only `id`, `pageCount`, `description`, `language` and `publishedDate`, and show a Google attribution wherever a Google-sourced description appears. | OK within quota. Descriptions provisionally displayed during the build, same as Open Library. |
| Book-Crossing (Ziegler et al., 2004) | Co-rating signals only. Never accounts, never shown, never republished. | Original distribution: "Freely available for research use when acknowledged" with the citation below. Book metadata in the dump came from Amazon Web Services. The project spec lists ODbL, but the original page does not say that. | **Provisional: used in production during the build** (owner decision, 2026-11-08). Confirm before public launch. |
| Publisher / National Book Trust feeds | Authoritative edition data | A per-feed agreement (to be recorded per feed) | Importer built; no feeds yet |
| Reader submissions | "Add a book", corrections, reports | ReadMood terms of use. Moderated; reviewer decisions become source `curated`. | Intake in milestones 7 and 9 |

## Before public launch

Owner decision (2026-11-08): while ReadMood is being built, every source above
is used, including Book-Crossing signals and Open Library / Google Books
descriptions. Sources marked `license_review: before_launch` in
`config/sources.yaml` must be confirmed (or switched off with
`allowed_in_production: false`) before the app is publicly launched.

## Attribution text ("About our data" page)

> Book data comes from **Open Library** (an initiative of the Internet Archive)
> and **Wikidata** (CC0). Some descriptions and page counts come from
> **Google Books**. Covers are served by Open Library Covers.

Book-Crossing signals are in use, so the page also shows:

> Recommendations use rating data from the Book-Crossing dataset: Cai-Nicolas
> Ziegler, Sean M. McNee, Joseph A. Konstan, Georg Lausen. *Improving
> Recommendation Lists Through Topic Diversification.* WWW '05.

## Rules the pipeline enforces

- Covers are never bulk-downloaded by ISBN; only `cover_id` is stored, and
  covers are served from `covers.openlibrary.org/b/id/{id}-{S|M|L}.jpg`.
- Book-Crossing users are never imported as accounts, and the modified dataset
  is never published.
- Only anonymous, aggregated reader signals from Firebase enter the pipeline.
