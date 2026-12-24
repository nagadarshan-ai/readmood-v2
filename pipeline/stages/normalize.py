"""Stage 2 — normalize.

Reads every source's Parquet snapshot and writes one standard form to
stage/normalize/:
  editions.parquet  works.parquet  persons.parquet  signals.parquet
  awards.parquet    rejects.parquet (-> quarantine at load)

Applied to every record of every source, the same way for every language:
ftfy + NFC + whitespace; ISBN check digits -> ISBN-13 (ISBN-10 kept as alias);
source language codes -> ISO 639-3; script detection per text with mismatch
and romanization flags; ISO 8601 partial dates. A record is rejected only when
it is unusable (no title / no name); everything else is kept and flagged.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq

from pipeline import config, paths
from pipeline.normalize import dates, isbn, text
from pipeline.normalize.script import ScriptDetector
from pipeline.report import Report

OUT = "normalize"


def licenses(cfg: config.Config) -> dict[str, str]:
    """source -> license string, from config/sources.yaml (the single record)."""
    out: dict[str, str] = {}
    for src in cfg.sources["sources"].values():
        out.setdefault(src["precedence_as"], src["license"])
    return out


NAME = pa.struct(
    [
        ("text", pa.string()),
        ("language", pa.string()),
        ("script", pa.string()),
        ("kind", pa.string()),
        ("scheme", pa.string()),
    ]
)
CONTRIB = pa.struct(
    [("id", pa.string()), ("name", pa.string()), ("role", pa.string()), ("position", pa.int32())]
)
S = pa.string()
LS = pa.list_(S)

EDITION_SCHEMA = pa.schema(
    [
        ("source", S),
        ("source_id", S),
        ("work_source_id", S),
        ("title", S),
        ("subtitle", S),
        ("names", pa.list_(NAME)),
        ("title_script", S),
        ("title_romanized", pa.bool_()),
        ("language", S),
        ("language_method", S),
        ("languages_declared", LS),
        ("languages_other", LS),
        ("script", S),
        ("script_mismatch", pa.bool_()),
        ("isbn13", LS),
        ("isbn10", LS),
        ("publishers", LS),
        ("published", S),
        ("pages", pa.int32()),
        ("format", S),
        ("cover_id", pa.int64()),
        ("translated_from", LS),
        ("translation_of", S),
        ("contributors", pa.list_(CONTRIB)),
        ("subjects", LS),
        ("description", S),
        ("external_ids", pa.map_(S, S)),
        ("rules", LS),
        ("flags", LS),
        ("fetched_at", S),
        ("license", S),
    ]
)
WORK_SCHEMA = pa.schema(
    [
        ("source", S),
        ("source_id", S),
        ("title", S),
        ("subtitle", S),
        ("names", pa.list_(NAME)),
        ("title_script", S),
        ("title_romanized", pa.bool_()),
        ("languages", LS),
        ("entity_kind", S),
        ("contributors", pa.list_(CONTRIB)),
        ("subjects", LS),
        ("genre_qids", LS),
        ("description", S),
        ("description_language", S),
        ("description_script", S),
        ("first_published", S),
        ("cover_id", pa.int64()),
        ("pages", pa.int32()),
        ("isbn13", LS),
        ("isbn10", LS),
        ("edition_of", LS),
        ("editions", LS),
        ("sitelinks", pa.int32()),
        ("external_ids", pa.map_(S, S)),
        ("rules", LS),
        ("flags", LS),
        ("fetched_at", S),
        ("license", S),
    ]
)
PERSON_SCHEMA = pa.schema(
    [
        ("source", S),
        ("source_id", S),
        ("name", S),
        ("names", pa.list_(NAME)),
        ("name_script", S),
        ("birth_year", pa.int32()),
        ("death_year", pa.int32()),
        ("gender", S),
        ("citizenship_qids", LS),
        ("languages", LS),
        ("external_ids", pa.map_(S, S)),
        ("flags", LS),
        ("fetched_at", S),
        ("license", S),
    ]
)
SIGNAL_SCHEMA = pa.schema(
    [
        ("source", S),
        ("work_source_id", S),
        ("edition_source_id", S),
        ("isbn13", S),
        ("user_ref", S),
        ("kind", S),
        ("value", pa.int16()),
        ("date", S),
    ]
)
AWARD_SCHEMA = pa.schema(
    [
        ("source", S),
        ("work_source_id", S),
        ("award", S),
        ("award_qid", S),
        ("year", pa.int32()),
        ("via", S),
    ]
)
REJECT_SCHEMA = pa.schema(
    [
        ("source", S),
        ("entity_type", S),
        ("source_id", S),
        ("reasons", LS),
        ("record", S),
    ]
)


class Sink:
    """Buffered Parquet writer with a fixed schema."""

    def __init__(self, path: Path, schema: pa.Schema, batch: int = 50_000) -> None:
        self.path, self.schema, self.batch = path, schema, batch
        self.tmp = path.with_suffix(".tmp")
        self.writer = pq.ParquetWriter(self.tmp, schema, compression="zstd")
        self.rows: list[dict[str, Any]] = []
        self.count = 0

    def add(self, row: dict[str, Any]) -> None:
        self.rows.append(row)
        if len(self.rows) >= self.batch:
            self.flush()

    def flush(self) -> None:
        if self.rows:
            self.writer.write_table(pa.Table.from_pylist(self.rows, self.schema))
            self.count += len(self.rows)
            self.rows = []

    def close(self) -> int:
        self.flush()
        self.writer.close()
        self.tmp.replace(self.path)
        return self.count


@dataclass
class Stats:
    rows_in: Counter[str] = field(default_factory=Counter)
    rows_out: Counter[str] = field(default_factory=Counter)
    rejects: Counter[str] = field(default_factory=Counter)
    flags: dict[str, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))
    by_lang: dict[str, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))


class Normalizer:
    def __init__(self, cfg: config.Config) -> None:
        self.cfg = cfg
        self.det = ScriptDetector(cfg)
        self.code_map = cfg.code_map
        self.bridge = cfg.by_tier("bridge")[0]
        self.qid_lang = {lang.wikidata_qid: code for code, lang in cfg.languages.items()}
        self.stats = Stats()
        self.lic = licenses(cfg)

    # ---------------------------------------------------------------- shared rules

    def iso(self, codes: Iterable[str]) -> tuple[list[str], list[str]]:
        """Source codes -> (configured ISO 639-3 codes, other codes), order kept."""
        mine: list[str] = []
        other: list[str] = []
        for c in codes:
            c = c.strip().lower().replace("/languages/", "")
            if not c or c in ("und", "mul", "zxx"):
                continue
            iso = self.code_map.get(c)
            if iso and iso not in mine:
                mine.append(iso)
            elif not iso and c not in other:
                other.append(c)
        return mine, other

    def choose_language(
        self, declared: list[str], title: str | None
    ) -> tuple[str | None, str, Any]:
        d = self.det.detect(title)
        if len(declared) == 1:
            return declared[0], "declared", d
        if declared:
            fits = [
                c
                for c in declared
                if d.script in self.cfg.languages[c].scripts
                and not (d.script == "Latn" and d.romanized and c == self.bridge)
            ]
            if d.script == "Latn" and d.romanized:
                fits = [c for c in declared if c != self.bridge] or fits
            return (fits or declared)[0], "declared_script_tiebreak", d
        lang, method = self.det.infer_language(title, d.script)
        return lang, method, d

    def script_flags(self, lang: str | None, d: Any) -> tuple[bool, list[str]]:
        flags: list[str] = []
        if d.script is None:
            flags.append("title_no_letters")
            return False, flags
        if d.mixed:
            flags.append("title_mixed_script")
        if lang is None:
            flags.append("language_unresolved")
            return False, flags
        expected = self.cfg.languages[lang].scripts
        if d.script in expected:
            return False, flags
        # Detected script is not one the language is written in. Say why.
        if d.romanized:
            flags.append("title_romanized_only")  # ALA-LC / ISO 15919 diacritics
        elif d.script == "Latn":
            flags.append("title_latin_unmarked")  # English title or plain romanization
        else:
            flags.append("title_other_script")  # e.g. Bengali script under Hindi
        flags.append("script_mismatch")
        return True, flags

    def isbns(self, raws: Iterable[str]) -> tuple[list[str], list[str], list[str]]:
        i13: list[str] = []
        i10: list[str] = []
        bad: list[str] = []
        for raw in raws:
            if not raw:
                continue
            a, b, reason = isbn.to_isbn13(str(raw))
            if reason:
                bad.append(f"isbn_invalid:{reason}")
                continue
            if a and a not in i13:
                i13.append(a)
            if b and b not in i10:
                i10.append(b)
        return i13, i10, sorted(set(bad))

    def name(
        self, value: str | None, language: str | None, kind: str = "original"
    ) -> dict[str, Any] | None:
        if not value:
            return None
        d = self.det.detect(value)
        return {
            "text": value,
            "language": language,
            "script": d.script,
            "kind": "romanized" if d.romanized and kind == "original" else kind,
            "scheme": "ala_lc" if d.romanized and kind == "original" else None,
        }

    def reject(
        self, sink: Sink, source: str, entity: str, sid: str, reasons: list[str], record: Any
    ) -> None:
        for r in reasons:
            self.stats.rejects[f"{source}/{entity}: {r}"] += 1
        sink.add(
            {
                "source": source,
                "entity_type": entity,
                "source_id": sid,
                "reasons": reasons,
                "record": record
                if isinstance(record, str)
                else json.dumps(record, ensure_ascii=False),
            }
        )

    def _count(self, src: str, lang: str | None, flags: list[str], **has: bool) -> None:
        self.stats.rows_out[src] += 1
        bucket = self.stats.by_lang[lang or "unresolved"]
        bucket[src] += 1
        for k, v in has.items():
            if v:
                bucket[f"{src}:{k}"] += 1

    # ---------------------------------------------------------------- Open Library

    def ol_editions(
        self, rows: Iterator[dict[str, Any]], fetched: str, out: Sink, rej: Sink
    ) -> None:
        for r in rows:
            self.stats.rows_in["openlibrary/editions"] += 1
            j = json.loads(r["json"])
            title = text.clean_title(
                " ".join(x for x in (j.get("title_prefix"), j.get("title")) if x)
            )
            if not title:
                self.reject(rej, "openlibrary", "edition", r["key"], ["title_missing"], r["json"])
                continue
            declared, other = self.iso(lang.get("key", "") for lang in j.get("languages", []))
            lang, method, d = self.choose_language(declared, title)
            mismatch, flags = self.script_flags(lang, d)
            i13, i10, bad = self.isbns([*j.get("isbn_13", []), *j.get("isbn_10", [])])
            flags += bad
            published, dflag = dates.parse(text.clean(j.get("publish_date")))
            if dflag:
                flags.append(dflag)
            covers = [c for c in j.get("covers", []) if isinstance(c, int) and c > 0]
            tf, _ = self.iso(x.get("key", "") for x in j.get("translated_from", []))
            ids = {
                k: str(v[0])
                for k, v in (j.get("identifiers") or {}).items()
                if isinstance(v, list)
                and v
                and k in ("goodreads", "librarything", "google", "amazon", "wikidata")
            }
            if j.get("ocaid"):
                ids["ia"] = j["ocaid"]
            contributors = [
                {"id": a.get("key"), "name": None, "role": "author", "position": i + 1}
                for i, a in enumerate(j.get("authors", []))
                if a.get("key")
            ]
            for c in j.get("contributors", []) or []:
                role = (c.get("role") or "").lower()
                role = next((x for x in ("translator", "editor", "illustrator") if x in role), None)
                if role and text.clean(c.get("name")):
                    contributors.append(
                        {
                            "id": None,
                            "name": text.clean(c.get("name")),
                            "role": role,
                            "position": len(contributors) + 1,
                        }
                    )
            subtitle = text.clean_title(j.get("subtitle"))
            names = [n for n in (self.name(title, lang), self.name(subtitle, lang, "alias")) if n]
            for ot in j.get("other_titles", []) or []:
                n = self.name(text.clean_title(ot), None, "alias")
                if n:
                    names.append(n)
            out.add(
                {
                    "source": "openlibrary",
                    "source_id": r["key"],
                    "work_source_id": (j.get("works") or [{}])[0].get("key"),
                    "title": title,
                    "subtitle": subtitle,
                    "names": names,
                    "title_script": d.script,
                    "title_romanized": d.romanized,
                    "language": lang,
                    "language_method": method,
                    "languages_declared": declared,
                    "languages_other": other,
                    "script": d.script
                    if not d.romanized
                    else (self.cfg.languages[lang].primary_script if lang else None),
                    "script_mismatch": mismatch,
                    "isbn13": i13,
                    "isbn10": i10,
                    "publishers": [
                        p for p in (text.clean(x) for x in j.get("publishers", [])) if p
                    ],
                    "published": published,
                    "pages": dates.pages(j.get("number_of_pages"), j.get("pagination")),
                    "format": text.clean(j.get("physical_format")),
                    "cover_id": covers[0] if covers else None,
                    "translated_from": tf,
                    "translation_of": text.clean_title(j.get("translation_of")),
                    "contributors": contributors,
                    "subjects": [
                        s
                        for s in (
                            text.clean(x) for x in j.get("subjects", []) if isinstance(x, str)
                        )
                        if s
                    ],
                    "description": _desc(j.get("description")),
                    "external_ids": ids,
                    "rules": list(r.get("rules") or []),
                    "flags": flags,
                    "fetched_at": fetched,
                    "license": self.lic["openlibrary"],
                }
            )
            self._count(
                "openlibrary/editions",
                lang,
                flags,
                has_isbn=bool(i13),
                has_cover=bool(covers),
                has_desc=bool(_desc(j.get("description"))),
            )

    def ol_works(self, rows: Iterator[dict[str, Any]], fetched: str, out: Sink, rej: Sink) -> None:
        for r in rows:
            self.stats.rows_in["openlibrary/works"] += 1
            j = json.loads(r["json"])
            title = text.clean_title(j.get("title"))
            if not title:
                self.reject(rej, "openlibrary", "work", r["key"], ["title_missing"], r["json"])
                continue
            d = self.det.detect(title)
            first, dflag = dates.parse(text.clean(j.get("first_publish_date")))
            covers = [c for c in j.get("covers", []) if isinstance(c, int) and c > 0]
            desc = _desc(j.get("description"))
            dd = self.det.detect(desc[:500]) if desc else None
            contributors = []
            for i, a in enumerate(j.get("authors", []) or []):
                key = (
                    (a.get("author") or {}).get("key")
                    if isinstance(a.get("author"), dict)
                    else a.get("author")
                )
                if key:
                    contributors.append(
                        {"id": key, "name": None, "role": "author", "position": i + 1}
                    )
            flags = [f for f in (dflag,) if f]
            if d.romanized:
                flags.append("title_romanized_only")
            subjects = []
            for k in ("subjects", "subject_places", "subject_people", "subject_times"):
                subjects += [
                    s
                    for s in (text.clean(x) for x in j.get(k, []) or [] if isinstance(x, str))
                    if s
                ]
            out.add(
                {
                    "source": "openlibrary",
                    "source_id": r["key"],
                    "title": title,
                    "subtitle": text.clean_title(j.get("subtitle")),
                    "names": [n for n in (self.name(title, None),) if n],
                    "title_script": d.script,
                    "title_romanized": d.romanized,
                    "languages": [],
                    "entity_kind": "work",
                    "contributors": contributors,
                    "subjects": subjects,
                    "genre_qids": [],
                    "description": desc,
                    "description_language": None,
                    "description_script": dd.script if dd else None,
                    "first_published": first,
                    "cover_id": covers[0] if covers else None,
                    "pages": None,
                    "isbn13": [],
                    "isbn10": [],
                    "edition_of": [],
                    "editions": [],
                    "sitelinks": None,
                    "external_ids": {},
                    "rules": list(r.get("rules") or []),
                    "flags": flags,
                    "fetched_at": fetched,
                    "license": self.lic["openlibrary"],
                }
            )
            self.stats.rows_out["openlibrary/works"] += 1

    def ol_authors(
        self, rows: Iterator[dict[str, Any]], fetched: str, out: Sink, rej: Sink
    ) -> None:
        for r in rows:
            self.stats.rows_in["openlibrary/authors"] += 1
            j = json.loads(r["json"])
            name = text.clean(j.get("name") or j.get("personal_name"))
            if not name:
                self.reject(rej, "openlibrary", "person", r["key"], ["name_missing"], r["json"])
                continue
            names = [self.name(name, None)]
            for alt in {
                *(j.get("alternate_names") or []),
                j.get("fuller_name"),
                j.get("personal_name"),
            }:
                n = self.name(text.clean(alt), None, "alias") if isinstance(alt, str) else None
                if n and n["text"] != name:
                    names.append(n)
            remote = j.get("remote_ids") or {}
            out.add(
                {
                    "source": "openlibrary",
                    "source_id": r["key"],
                    "name": name,
                    "names": [n for n in names if n],
                    "name_script": self.det.detect(name).script,
                    "birth_year": dates.year_of(dates.parse(j.get("birth_date"), min_year=1)[0]),
                    "death_year": dates.year_of(dates.parse(j.get("death_date"), min_year=1)[0]),
                    "gender": None,
                    "citizenship_qids": [],
                    "languages": [],
                    "external_ids": {
                        k: str(v) for k, v in remote.items() if k in ("wikidata", "viaf", "isni")
                    },
                    "flags": [],
                    "fetched_at": fetched,
                    "license": self.lic["openlibrary"],
                }
            )
            self.stats.rows_out["openlibrary/authors"] += 1

    # ---------------------------------------------------------------- Wikidata

    def wd_entities(
        self, rows: Iterator[dict[str, Any]], fetched: str, works: Sink, persons: Sink, rej: Sink
    ) -> None:
        from pipeline.sources.wikidata import WORK_CLASSES

        work_classes = set(WORK_CLASSES)
        for r in rows:
            self.stats.rows_in["wikidata/entities"] += 1
            e = json.loads(r["json"])
            claims = e.get("claims", {})
            p31 = set(_ids(claims, "P31"))
            names = []
            for wiki_lang, lab in (e.get("labels") or {}).items():
                iso = self.code_map.get(wiki_lang.split("-")[0])
                n = self.name(text.clean(lab.get("value")), iso)
                if n:
                    names.append(n)
            for st in claims.get("P1476", []):  # title (monolingual text)
                v = _val(st)
                if isinstance(v, dict):
                    n = self.name(
                        text.clean_title(v.get("text")),
                        self.code_map.get(v.get("language", "").split("-")[0]),
                    )
                    if n:
                        names.append({**n, "kind": n["kind"]})
            for wiki_lang, als in (e.get("aliases") or {}).items():
                iso = self.code_map.get(wiki_lang.split("-")[0])
                for a in als:
                    n = self.name(text.clean(a.get("value")), iso, "alias")
                    if n:
                        names.append(n)
            names = _dedupe_names(names)
            ext = {"wikidata": e["id"]}
            for prop, key in (
                ("P648", "openlibrary"),
                ("P675", "googlebooks"),
                ("P2969", "goodreads"),
            ):
                vals = _strs(claims, prop)
                if vals:
                    ext[key] = vals[0]
            if "Q5" in p31:
                primary = _pick(names, [self.bridge])
                if not primary:
                    self.reject(rej, "wikidata", "person", e["id"], ["name_missing"], r["json"])
                    continue
                persons.add(
                    {
                        "source": "wikidata",
                        "source_id": e["id"],
                        "name": primary,
                        "names": names,
                        "name_script": self.det.detect(primary).script,
                        "birth_year": _year(claims, "P569"),
                        "death_year": _year(claims, "P570"),
                        "gender": _GENDER.get((_ids(claims, "P21") or [""])[0]),
                        "citizenship_qids": _ids(claims, "P27"),
                        "languages": [
                            self.qid_lang[q] for q in _ids(claims, "P1412") if q in self.qid_lang
                        ],
                        "external_ids": ext,
                        "flags": [],
                        "fetched_at": fetched,
                        "license": self.lic["wikidata"],
                    }
                )
                self.stats.rows_out["wikidata/persons"] += 1
                continue
            if not (p31 & work_classes):
                self.stats.rows_out["wikidata/other"] += 1  # publishers, places: not catalog rows
                continue
            langs = [
                self.qid_lang[q]
                for q in _ids(claims, "P407") + _ids(claims, "P364")
                if q in self.qid_lang
            ]
            langs = list(dict.fromkeys(langs))
            primary = _pick(names, [*langs, self.bridge])
            if not primary:
                self.reject(rej, "wikidata", "work", e["id"], ["title_missing"], r["json"])
                continue
            d = self.det.detect(primary)
            i13, i10, bad = self.isbns(_strs(claims, "P212") + _strs(claims, "P957"))
            contributors = []
            for prop, role in (
                ("P50", "author"),
                ("P655", "translator"),
                ("P98", "editor"),
                ("P110", "illustrator"),
            ):
                for i, q in enumerate(_ids(claims, prop)):
                    contributors.append({"id": q, "name": None, "role": role, "position": i + 1})
            desc = None
            desc_lang = None
            for lang in [*langs, self.bridge]:
                wiki = self.cfg.languages[lang].wikipedia if lang in self.cfg.languages else None
                dv = (e.get("descriptions") or {}).get(wiki or "", {}).get("value")
                if dv:
                    desc, desc_lang = text.clean(dv), lang
                    break
            published = _time(claims, "P577")
            works.add(
                {
                    "source": "wikidata",
                    "source_id": e["id"],
                    "title": primary,
                    "subtitle": None,
                    "names": names,
                    "title_script": d.script,
                    "title_romanized": d.romanized,
                    "languages": langs,
                    "entity_kind": "edition" if "Q3331189" in p31 else "work",
                    "contributors": contributors,
                    "subjects": [],
                    "genre_qids": _ids(claims, "P136"),
                    "description": desc,
                    "description_language": desc_lang,
                    "description_script": self.det.detect(desc).script if desc else None,
                    "first_published": published,
                    "cover_id": None,
                    "pages": _int(claims, "P1104"),
                    "isbn13": i13,
                    "isbn10": i10,
                    "edition_of": _ids(claims, "P629"),
                    "editions": _ids(claims, "P747"),
                    "sitelinks": len(e.get("sitelinks") or {}),
                    "external_ids": ext,
                    "rules": list(r.get("tags") or []),
                    "flags": bad + ([] if langs else ["language_unresolved"]),
                    "fetched_at": fetched,
                    "license": self.lic["wikidata"],
                }
            )
            self.stats.rows_out["wikidata/works"] += 1
            for lang in langs or [None]:  # type: ignore[list-item]
                self.stats.by_lang[lang or "unresolved"]["wikidata_works"] += 1
                if any(
                    n["language"] == lang
                    and n["script"] in (self.cfg.languages[lang].scripts if lang else [])
                    for n in names
                ):
                    self.stats.by_lang[lang or "unresolved"]["wikidata_native_title"] += 1

    # ---------------------------------------------------------------- Book-Crossing

    def bx_books(self, rows: Iterator[dict[str, Any]], out: Sink, rej: Sink, fetched: str) -> None:
        for r in rows:
            self.stats.rows_in["bookcrossing/book"] += 1
            title, author, year, publisher = (
                r["book_title"],
                r["book_author"],
                r["year_of_publication"],
                r["publisher"],
            )
            flags = []
            # Shifted row guard: author holds the year and year holds the publisher.
            if year and not year.isdigit() and author and author.isdigit():
                title, author, year, publisher = title, None, author, year
                flags.append("bx_shifted_row_repaired")
            title = text.clean_title(_unbalanced_quote(title))
            i13, i10, bad = self.isbns([r["isbn"] or ""])
            if not title or not i13:
                self.reject(
                    rej,
                    "bookcrossing",
                    "edition",
                    r["isbn"] or str(r["line"]),
                    (["title_missing"] if not title else [])
                    + (bad or (["isbn_missing"] if not i13 else [])),
                    {
                        k: r[k]
                        for k in (
                            "line",
                            "isbn",
                            "book_title",
                            "book_author",
                            "year_of_publication",
                        )
                    },
                )
                continue
            y = int(year) if year and year.isdigit() else 0
            if not (1400 <= y <= 2004):  # crawl ended 2004: later years are errors
                flags.append("bx_year_invalid")
                y = 0
            if title and "�" in title:
                flags.append("text_damaged")
            lang, method, d = self.choose_language([], title)
            out.add(
                {
                    "source": "bookcrossing",
                    "source_id": i13[0],
                    "work_source_id": None,
                    "title": title,
                    "subtitle": None,
                    "names": [n for n in (self.name(title, lang),) if n],
                    "title_script": d.script,
                    "title_romanized": d.romanized,
                    "language": lang,
                    "language_method": method,
                    "languages_declared": [],
                    "languages_other": [],
                    "script": d.script,
                    "script_mismatch": False,
                    "isbn13": i13,
                    "isbn10": i10,
                    "publishers": [p for p in (text.clean(publisher),) if p],
                    "published": str(y) if y else None,
                    "pages": None,
                    "format": None,
                    "cover_id": None,
                    "translated_from": [],
                    "translation_of": None,
                    "contributors": [
                        {"id": None, "name": text.clean(author), "role": "author", "position": 1}
                    ]
                    if text.clean(author)
                    else [],
                    "subjects": [],
                    "description": None,
                    "external_ids": {},
                    "rules": [],
                    "flags": flags + bad,
                    "fetched_at": fetched,
                    "license": self.lic["bookcrossing"],
                }
            )
            self.stats.rows_out["bookcrossing/book"] += 1
            for f in flags:
                self.stats.flags["bookcrossing/book"][f] += 1


# ------------------------------------------------------------------- helpers

_GENDER = {
    "Q6581072": "female",
    "Q6581097": "male",
    "Q1097630": "intersex",
    "Q48270": "non-binary",
    "Q1052281": "trans woman",
    "Q2449503": "trans man",
}


def _desc(v: Any) -> str | None:
    if isinstance(v, dict):
        v = v.get("value")
    return text.clean(v) if isinstance(v, str) else None


def _val(st: dict[str, Any]) -> Any:
    return (st.get("mainsnak") or {}).get("datavalue", {}).get("value")


def _ids(claims: dict[str, Any], prop: str) -> list[str]:
    out = []
    for st in claims.get(prop, []):
        v = _val(st)
        if (
            isinstance(v, dict)
            and str(v.get("id", "")).startswith("Q")
            and st.get("rank") != "deprecated"
        ):
            out.append(v["id"])
    return out


def _strs(claims: dict[str, Any], prop: str) -> list[str]:
    return [v for st in claims.get(prop, []) if isinstance(v := _val(st), str)]


def _int(claims: dict[str, Any], prop: str) -> int | None:
    for st in claims.get(prop, []):
        v = _val(st)
        if isinstance(v, dict) and "amount" in v:
            try:
                n = int(float(v["amount"]))
            except ValueError:
                continue
            if 0 < n < 20000:
                return n
    return None


def _time(claims: dict[str, Any], prop: str) -> str | None:
    """Wikidata time -> ISO partial date honouring precision (9 year, 10 month, 11 day)."""
    best = None
    for st in claims.get(prop, []):
        v = _val(st)
        if not isinstance(v, dict) or "time" not in v:
            continue
        m = re.match(r"([+-])(\d+)-(\d\d)-(\d\d)", v["time"])
        if not m:
            continue
        sign = "-" if m.group(1) == "-" else ""
        y = f"{sign}{int(m.group(2)):04d}"
        prec = int(v.get("precision", 9))
        iso = (
            y
            if prec <= 9
            else f"{y}-{m.group(3)}"
            if prec == 10
            else f"{y}-{m.group(3)}-{m.group(4)}"
        )
        if prec < 9:
            continue  # decade/century precision: not a usable date
        if best is None or iso < best:
            best = iso
    return best


def _year(claims: dict[str, Any], prop: str) -> int | None:
    t = _time(claims, prop)
    return int(t[: t.find("-", 1)] if t.find("-", 1) > 0 else t) if t else None


def _pick(names: list[dict[str, Any]], prefer: list[str]) -> str | None:
    for lang in prefer:
        for n in names:
            if n["language"] == lang and n["kind"] in ("original", "romanized"):
                return str(n["text"])
    for n in names:
        if n["kind"] == "original":
            return str(n["text"])
    return str(names[0]["text"]) if names else None


def _dedupe_names(names: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[Any, ...]] = set()
    out = []
    for n in names:
        k = (n["text"], n["language"], n["kind"])
        if k not in seen:
            seen.add(k)
            out.append(n)
    return out


def _unbalanced_quote(s: str | None) -> str | None:
    if s and s.count('"') % 2 == 1:
        return s.rstrip('"').lstrip('"')
    return s


def _rows(
    con: duckdb.DuckDBPyConnection, sql: str, batch: int = 20_000
) -> Iterator[dict[str, Any]]:
    reader: Any = con.execute(sql).to_arrow_reader(batch)
    for rb in reader:
        yield from rb.to_pylist()


def _q(path: Path) -> str:
    return "'" + path.as_posix().replace("'", "''") + "'"


# ------------------------------------------------------------------- stage


def run(
    cfg: config.Config,
    ol_date: str | None = None,
    wd_date: str | None = None,
    bx_snapshot: str | None = None,
) -> str:
    rep = Report("normalize", cfg)
    out_dir = paths.ensure(paths.stage(OUT))
    ol_date = ol_date or _latest("openlibrary")
    wd_date = wd_date or _latest("wikidata")
    bx_snapshot = bx_snapshot or _latest("bookcrossing")
    n = Normalizer(cfg)
    con = duckdb.connect()
    con.execute(f"SET enable_progress_bar=false; SET memory_limit='{paths.duckdb_memory()}'")

    editions = Sink(out_dir / "editions.parquet", EDITION_SCHEMA)
    works = Sink(out_dir / "works.parquet", WORK_SCHEMA)
    persons = Sink(out_dir / "persons.parquet", PERSON_SCHEMA)
    rejects = Sink(out_dir / "rejects.parquet", REJECT_SCHEMA)
    signals = Sink(out_dir / "signals.parquet", SIGNAL_SCHEMA, batch=500_000)
    awards = Sink(out_dir / "awards.parquet", AWARD_SCHEMA)

    if ol_date:
        sel = paths.parquet("openlibrary", ol_date) / "selected"
        n.ol_editions(
            _rows(
                con, f"SELECT key, json, rules FROM read_parquet({_q(sel / 'editions.parquet')})"
            ),
            ol_date,
            editions,
            rejects,
        )
        n.ol_works(
            _rows(con, f"SELECT key, json, rules FROM read_parquet({_q(sel / 'works.parquet')})"),
            ol_date,
            works,
            rejects,
        )
        n.ol_authors(
            _rows(con, f"SELECT key, json FROM read_parquet({_q(sel / 'authors.parquet')})"),
            ol_date,
            persons,
            rejects,
        )
        _ol_signals(con, paths.parquet("openlibrary", ol_date), signals, n.stats)
    if wd_date:
        wd = paths.parquet("wikidata", wd_date)
        n.wd_entities(
            _rows(con, f"SELECT qid, tags, json FROM read_parquet({_q(wd / 'entities.parquet')})"),
            wd_date,
            works,
            persons,
            rejects,
        )
        if (wd / "awards.parquet").exists():
            for r in _rows(con, f"SELECT * FROM read_parquet({_q(wd / 'awards.parquet')})"):
                awards.add(
                    {
                        "source": "wikidata",
                        "work_source_id": r["qid"],
                        "award": r["award"],
                        "award_qid": r["award_qid"],
                        "year": r["year"],
                        "via": r["via"],
                    }
                )
    if bx_snapshot:
        bx = paths.parquet("bookcrossing", bx_snapshot)
        n.bx_books(
            _rows(con, f"SELECT * FROM read_parquet({_q(bx / 'book.parquet')})"),
            editions,
            rejects,
            bx_snapshot,
        )
        _bx_signals(con, bx, signals, n.stats)
        _bx_users_report(con, bx, n.stats)

    counts = {
        name: s.close()
        for name, s in (
            ("editions", editions),
            ("works", works),
            ("persons", persons),
            ("rejects", rejects),
            ("signals", signals),
            ("awards", awards),
        )
    }
    _write_report(
        rep,
        cfg,
        n.stats,
        counts,
        out_dir,
        con,
        {"openlibrary": ol_date, "wikidata": wd_date, "bookcrossing": bx_snapshot},
    )
    (out_dir / "_SUCCESS").write_text(
        json.dumps({"openlibrary": ol_date, "wikidata": wd_date, "bookcrossing": bx_snapshot})
    )
    return rep.write()


def _latest(source: str) -> str | None:
    p = paths.latest_snapshot("parquet", source)
    return p.name if p else None


def _ol_signals(con: duckdb.DuckDBPyConnection, src: Path, sink: Sink, stats: Stats) -> None:
    """OL ratings (1-5) and reading-log shelves, with merged-work redirects resolved."""
    sink.flush()
    redirects = f"""(SELECT key AS old, json_extract_string(json, '$.location') AS new
                       FROM read_parquet({_q(src / "redirects.parquet")}) WHERE json_valid(json))"""
    for kind, value in (("ratings", "rating::SMALLINT"), ("reading-log", "NULL::SMALLINT")):
        shelf = "'rating'" if kind == "ratings" else "lower(replace(shelf, ' ', '_'))"
        tbl: Any = con.execute(f"""
            SELECT 'openlibrary' AS source, coalesce(r.new, x.work_key) AS work_source_id,
                   nullif(x.edition_key, '') AS edition_source_id, NULL::VARCHAR AS isbn13,
                   NULL::VARCHAR AS user_ref, {shelf} AS kind, {value} AS value,
                   CASE WHEN regexp_matches(x.date, '^\\d{{4}}-\\d{{2}}-\\d{{2}}') THEN left(x.date, 10) END AS date
              FROM read_parquet({_q(src / f"{kind}.parquet")}) x LEFT JOIN {redirects} r ON r.old = x.work_key
        """).to_arrow_table()
        sink.writer.write_table(tbl.cast(SIGNAL_SCHEMA))
        sink.count += tbl.num_rows
        stats.rows_in[f"openlibrary/{kind}"] += tbl.num_rows
        stats.rows_out[f"openlibrary/{kind}"] += tbl.num_rows


def _bx_signals(con: duckdb.DuckDBPyConnection, bx: Path, sink: Sink, stats: Stats) -> None:
    """Book-Crossing ratings keyed by validated ISBN-13; user ids are kept only as
    opaque co-rating keys (never accounts). 0 = implicit interaction."""
    sink.flush()
    rows = con.execute(
        f"SELECT user_id, isbn, book_rating FROM read_parquet({_q(bx / 'rating.parquet')})"
    ).fetchall()
    batch: list[dict[str, Any]] = []
    bad = Counter[str]()
    for user, raw, rating in rows:
        stats.rows_in["bookcrossing/rating"] += 1
        i13, _, reason = isbn.to_isbn13(raw or "")
        v = int(rating) if rating and rating.isdigit() else None
        if not i13 or v is None or not 0 <= v <= 10:
            bad[reason or "rating_invalid"] += 1
            continue
        batch.append(
            {
                "source": "bookcrossing",
                "work_source_id": None,
                "edition_source_id": None,
                "isbn13": i13,
                "user_ref": f"bx:{user}",
                "kind": "implicit" if v == 0 else "rating",
                "value": v,
                "date": None,
            }
        )
    for k, c in bad.items():
        stats.rejects[f"bookcrossing/rating: {k}"] += c
    sink.writer.write_table(pa.Table.from_pylist(batch, SIGNAL_SCHEMA))
    sink.count += len(batch)
    stats.rows_out["bookcrossing/rating"] += len(batch)


def _bx_users_report(con: duckdb.DuckDBPyConnection, bx: Path, stats: Stats) -> None:
    """Users are not imported. We only report the age repair rule (5-100, else null)."""
    r = con.execute(f"""SELECT count(*),
        count(*) FILTER (WHERE try_cast(age AS INT) IS NULL),
        count(*) FILTER (WHERE try_cast(age AS INT) NOT BETWEEN 5 AND 100)
        FROM read_parquet({_q(bx / "user.parquet")})""").fetchone()
    assert r is not None
    stats.rows_in["bookcrossing/user"] = r[0]
    stats.flags["bookcrossing/user"]["age_null_in_source"] = r[1]
    stats.flags["bookcrossing/user"]["age_outside_5_100_set_null"] = r[2]


def _write_report(
    rep: Report,
    cfg: config.Config,
    st: Stats,
    counts: dict[str, int],
    out: Path,
    con: duckdb.DuckDBPyConnection,
    dates_used: dict[str, str | None],
) -> None:
    rep.kv("Source snapshots", {k: v or "missing" for k, v in dates_used.items()})
    rep.table(
        "Rows in / out by source",
        ["source", "rows in", "rows out"],
        [
            [k, st.rows_in.get(k, 0), st.rows_out.get(k, 0)]
            for k in sorted(set(st.rows_in) | set(st.rows_out))
        ],
    )
    rep.kv("Output files", counts)
    rep.table(
        "Rejects (sent to quarantine at load)",
        ["reason", "rows"],
        sorted(([k, v] for k, v in st.rejects.items()), key=lambda r: -r[1]) or [["none", 0]],
    )
    eds = _q(out / "editions.parquet")
    q = con.execute(f"""
        SELECT language, count(*) AS editions,
               count(DISTINCT work_source_id) AS ol_works,
               count(*) FILTER (WHERE len(isbn13) > 0) AS with_isbn,
               count(*) FILTER (WHERE cover_id IS NOT NULL) AS with_cover,
               count(*) FILTER (WHERE description IS NOT NULL) AS with_description,
               count(*) FILTER (WHERE language IS NOT NULL AND title_script IS NOT NULL
                                AND NOT title_romanized AND NOT script_mismatch) AS native_script_title,
               count(*) FILTER (WHERE list_contains(flags, 'title_romanized_only')) AS romanized_only,
               count(*) FILTER (WHERE script_mismatch) AS script_mismatch,
               count(*) FILTER (WHERE language_method IN ('script_unique', 'distinguishing_chars')) AS language_inferred
          FROM read_parquet({eds}) WHERE source = 'openlibrary' GROUP BY 1""").fetchall()
    cols = [
        "editions",
        "ol_works",
        "with_isbn",
        "with_cover",
        "with_description",
        "native_script_title",
        "romanized_only",
        "script_mismatch",
        "language_inferred",
    ]
    per = {c: {r[0]: r[i + 1] for r in q if r[0]} for i, c in enumerate(cols)}
    rep.per_language("Open Library editions per language", per)
    unresolved = next((r for r in q if r[0] is None), None)
    if unresolved:
        rep.para(
            f"Open Library editions with **language unresolved** (title in a shared script, "
            f"no declared language): {unresolved[1]:,}. They stay in the stage output and are "
            "resolved in `match` from sibling editions, authors and Wikidata."
        )
    rep.per_language(
        "Wikidata works per language",
        {
            "works": {k: v["wikidata_works"] for k, v in st.by_lang.items()},
            "with native-script title": {
                k: v["wikidata_native_title"] for k, v in st.by_lang.items()
            },
        },
    )
    eng: list[Any] = con.execute(f"""SELECT r, count(DISTINCT source_id) FROM (
        SELECT unnest(rules) AS r, source_id FROM read_parquet({_q(out / "works.parquet")})
         WHERE source = 'openlibrary') WHERE r LIKE 'eng:%'
        GROUP BY 1 ORDER BY 1""").fetchall()
    any_eng = con.execute(f"""SELECT count(*) FROM read_parquet({_q(out / "works.parquet")})
         WHERE source = 'openlibrary' AND len(list_filter(rules, lambda r: r LIKE 'eng:%')) > 0""").fetchone()
    eng = [*eng, ["any rule (distinct works)", any_eng[0] if any_eng else 0]]
    rep.table(
        "English candidate works by M1 rule (before the cap, applied in derive)",
        ["rule", "works"],
        eng or [["none", 0]],
    )
    flags: list[Any] = (
        con.execute(f"""SELECT f, count(*) FROM (SELECT unnest(flags) AS f FROM read_parquet({eds}))
                             GROUP BY 1 ORDER BY 2 DESC""").fetchall()
    )
    rep.table("Edition flags (records kept, flagged)", ["flag", "editions"], flags or [["none", 0]])
    for src, c in st.flags.items():
        rep.kv(f"Repairs: {src}", dict(c))
