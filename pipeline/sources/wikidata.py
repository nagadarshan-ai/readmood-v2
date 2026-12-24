"""Wikidata (CC0). SPARQL finds item IDs; entity JSON comes from wbgetentities
(50 per request, cached). Everything is driven by config: one query template
per language, the same for every language.

raw/wikidata/<date>/sparql/<tag>.json        SPARQL result pages, untouched
raw/wikidata/<date>/entities-NNNN.jsonl.gz   entity JSON, untouched
parquet/wikidata/<date>/entities.parquet     qid, tags[], json
"""

from __future__ import annotations

import asyncio
import datetime as dt
import gzip
import json
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import polars as pl
import yaml

from pipeline import config, net, paths

SOURCE = "wikidata"
SPARQL = "https://query.wikidata.org/sparql"
API = "https://www.wikidata.org/w/api.php"

# Written-work classes. Matching P31 directly (no P279* walk) keeps queries
# inside the 60 s WDQS limit for every language, English included.
WORK_CLASSES = [
    "Q7725634",  # literary work
    "Q47461344",  # written work
    "Q571",  # book
    "Q3331189",  # version, edition or translation
    "Q8261",  # novel
    "Q149537",  # novella
    "Q49084",  # short story
    "Q1279564",  # short story collection
    "Q5185279",  # poem
    "Q12106333",  # poetry collection
    "Q37484",  # epic poem
    "Q25379",  # play
    "Q35760",  # essay
    "Q4184",  # autobiography
    "Q36279",  # biography
    "Q112983",  # memoir
    "Q1667921",  # novel series
    "Q277759",  # book series
    "Q7725310",  # series of creative works
    "Q1004",  # comics
    "Q725377",  # graphic novel
    "Q8274",  # manga
    "Q20540385",  # non-fiction book
    "Q17518461",  # posthumous work
    "Q13136",  # reference work
    "Q1318295",  # narrative
    "Q108329152",  # collection of literary works
    "Q21112633",  # edition of a translation
]
# Properties whose targets we also fetch (one hop): people, editions, works.
EXPAND = ("P50", "P655", "P110", "P98", "P747", "P629", "P123", "P144", "P1686")

_VALUES = " ".join(f"wd:{q}" for q in WORK_CLASSES)


def q_language_works(lang_qid: str) -> str:
    return f"""SELECT DISTINCT ?item WHERE {{
  VALUES ?cls {{ {_VALUES} }}
  {{ ?item wdt:P407 wd:{lang_qid} }} UNION {{ ?item wdt:P364 wd:{lang_qid} }}
  ?item wdt:P31 ?cls .
}}"""


def q_indian_english(bridge_qid: str, country_qid: str) -> str:
    """Rule M1-b: bridge-language works by authors who are citizens of `country_qid`."""
    return f"""SELECT DISTINCT ?item WHERE {{
  VALUES ?cls {{ {_VALUES} }}
  ?item wdt:P407 wd:{bridge_qid} ; wdt:P31 ?cls ; wdt:P50 ?a .
  ?a wdt:P27 wd:{country_qid} .
}}"""


def q_award_works(award_qids: Iterable[str]) -> str:
    """Works that won an award directly, or via a laureate's 'for work' (P1686)."""
    vals = " ".join(f"wd:{q}" for q in award_qids)
    return f"""SELECT DISTINCT ?item ?award ?year WHERE {{
  VALUES ?award {{ {vals} }}
  {{ ?item p:P166 ?st . ?st ps:P166 ?award .
     OPTIONAL {{ ?st pq:P585 ?t }} }}
  UNION
  {{ ?person p:P166 ?st . ?st ps:P166 ?award ; pq:P1686 ?item .
     OPTIONAL {{ ?st pq:P585 ?t }} }}
  BIND(YEAR(?t) AS ?year)
}}"""


def q_laureate_notable_works(award_qids: Iterable[str]) -> str:
    """Major works (P800) of laureates — used for Nobel (awarded to people)."""
    vals = " ".join(f"wd:{q}" for q in award_qids)
    return f"""SELECT DISTINCT ?item ?award WHERE {{
  VALUES ?award {{ {vals} }}
  ?person wdt:P166 ?award ; wdt:P800 ?item .
}}"""


class Wikidata:
    def __init__(self, date: str) -> None:
        self.date = date
        self.raw = paths.ensure(paths.raw(SOURCE, date))
        self.sparql_dir = paths.ensure(self.raw / "sparql")
        self.http = net.Polite("wikidata", per_sec=1.0, timeout=120)

    async def close(self) -> None:
        await self.http.client.aclose()

    async def sparql(self, tag: str, query: str) -> list[dict[str, Any]]:
        status, body = await self.http.request(
            "POST",
            SPARQL,
            data={"query": query, "format": "json"},
            headers={"Accept": "application/sparql-results+json"},
            validate=_is_json,
        )
        if status != 200:
            raise RuntimeError(f"SPARQL {tag} failed with {status}: {body[:300]}")
        (self.sparql_dir / f"{tag}.json").write_text(body, encoding="utf-8")
        rows: list[dict[str, Any]] = json.loads(body)["results"]["bindings"]
        return [
            {
                k: v["value"].rsplit("/", 1)[-1] if v["type"] == "uri" else v["value"]
                for k, v in row.items()
            }
            for row in rows
        ]

    async def entities(self, qids: list[str]) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        batches = [qids[i : i + 50] for i in range(0, len(qids), 50)]

        async def one(batch: list[str]) -> None:
            data = await self.http.get_json(
                API,
                params={
                    "action": "wbgetentities",
                    "ids": "|".join(batch),
                    "format": "json",
                    "props": "labels|aliases|descriptions|claims|sitelinks",
                    "maxlag": "5",
                },
            )
            for qid, ent in (data or {}).get("entities", {}).items():
                if "missing" not in ent:
                    out[ent.get("id", qid)] = ent  # redirects resolve to the target id

        sem = asyncio.Semaphore(4)

        async def guarded(b: list[str]) -> None:
            async with sem:
                await one(b)

        for i in range(0, len(batches), 200):
            await asyncio.gather(*(guarded(b) for b in batches[i : i + 200]))
            print(f"    entities {min(len(qids), (i + 200) * 50)}/{len(qids)}", flush=True)
        return out


def _is_json(body: str) -> bool:
    try:
        json.loads(body)
    except ValueError:
        return False
    return True


def _targets(ent: dict[str, Any]) -> set[str]:
    found: set[str] = set()
    for prop in EXPAND:
        for st in ent.get("claims", {}).get(prop, []):
            v = st.get("mainsnak", {}).get("datavalue", {}).get("value")
            if isinstance(v, dict) and v.get("id", "").startswith("Q"):
                found.add(v["id"])
    return found


def q_award_variants(root_qids: Iterable[str]) -> str:
    vals = " ".join(f"wd:{q}" for q in root_qids)
    return f"""SELECT DISTINCT ?a ?root WHERE {{
  VALUES ?root {{ {vals} }}
  ?a (wdt:P279|wdt:P361|wdt:P31)* ?root .
}}"""


def load_awards() -> dict[str, dict[str, Any]]:
    with (config.CONFIG_DIR / "awards.yaml").open(encoding="utf-8") as f:
        return dict(yaml.safe_load(f)["awards"])


async def ingest(
    cfg: config.Config, date: str | None = None, languages: list[str] | None = None
) -> dict[str, Any]:
    """Fetch works for each configured language + English rules b/c, their
    people/editions/translations one hop out, and write raw + Parquet."""
    date = date or dt.date.today().isoformat()
    wd = Wikidata(date)
    tags: dict[str, set[str]] = defaultdict(set)
    award_rows: list[dict[str, Any]] = []
    counts: dict[str, int] = {}
    awards = load_awards()
    try:
        for code in languages or list(cfg.languages):
            if cfg.languages[code].tier == "bridge":
                continue  # English is selected by rule, never wholesale
            rows = await wd.sparql(
                f"lang-{code}", q_language_works(cfg.languages[code].wikidata_qid)
            )
            for r in rows:
                tags[r["item"]].add(f"lang:{code}")
            counts[f"lang:{code}"] = len(rows)
            print(f"  wikidata lang {code}: {len(rows)} works", flush=True)
        bridge = cfg.languages[cfg.by_tier("bridge")[0]]
        rule_b = next(r for r in bridge.english_cap.rules if r.id.startswith("b_"))  # type: ignore[union-attr]
        rows = await wd.sparql(
            "eng-indian-writing",
            q_indian_english(bridge.wikidata_qid, rule_b.author_citizenship_qid or ""),
        )
        for r in rows:
            tags[r["item"]].add("eng:b_indian_writing_in_english")
        counts["eng:b_indian_writing_in_english"] = len(rows)

        # award QID (incl. sub-awards) -> slug
        slug_of = {a["qid"]: slug for slug, a in awards.items()}
        roots = [a["qid"] for a in awards.values() if a.get("expand")]
        for r in await wd.sparql("award-variants", q_award_variants(roots)):
            slug_of.setdefault(r["a"], slug_of[r["root"]])
        # One query per award QID keeps each inside the 60 s WDQS limit.
        direct = []
        for qid in sorted(slug_of):
            direct += await wd.sparql(f"award-{qid}", q_award_works([qid]))
        laureate = []
        for a in awards.values():
            if a.get("via_laureate"):
                laureate += await wd.sparql(
                    f"laureate-{a['qid']}", q_laureate_notable_works([a["qid"]])
                )
        for r, via in [(r, "work") for r in direct] + [(r, "laureate_P800") for r in laureate]:
            slug = slug_of[r["award"]]
            tags[r["item"]].add(f"award:{slug}")
            award_rows.append(
                {
                    "qid": r["item"],
                    "award": slug,
                    "award_qid": r["award"],
                    "year": int(r["year"]) if r.get("year") else None,
                    "via": via,
                }
            )
        counts["award_rows"] = len(award_rows)

        seeds = sorted(tags)
        ents = await wd.entities(seeds)
        # Two hops: work -> edition/translation -> its translator/publisher.
        for _ in range(2):
            hop = sorted({t for e in ents.values() for t in _targets(e)} - set(ents))
            print(f"  wikidata expand: {len(hop)} linked items", flush=True)
            for qid, ent in (await wd.entities(hop)).items():
                ents[qid] = ent
                tags[qid].add("linked")
    finally:
        await wd.close()

    _write_raw(wd.raw, ents)
    (wd.raw / "awards.json").write_text(json.dumps(award_rows), encoding="utf-8")
    out = paths.ensure(paths.parquet(SOURCE, date))
    pl.DataFrame(
        {
            "qid": list(ents),
            "tags": [sorted(tags.get(q, {"linked"})) for q in ents],
            "json": [json.dumps(e, ensure_ascii=False) for e in ents.values()],
        },
        schema={"qid": pl.Utf8, "tags": pl.List(pl.Utf8), "json": pl.Utf8},
    ).write_parquet(out / "entities.parquet", compression="zstd")
    pl.DataFrame(
        award_rows,
        schema={
            "qid": pl.Utf8,
            "award": pl.Utf8,
            "award_qid": pl.Utf8,
            "year": pl.Int64,
            "via": pl.Utf8,
        },
    ).write_parquet(out / "awards.parquet")
    (out / "_SUCCESS").write_text(date)
    (wd.raw / "_SUCCESS").write_text(date)
    return {
        "date": date,
        "entities": len(ents),
        "seeds": len(seeds),
        **counts,
        "cache_hits": wd.http.hits,
        "fetches": wd.http.fetches,
    }


def _write_raw(raw: Path, ents: dict[str, dict[str, Any]]) -> None:
    items = sorted(ents.items())
    for n, i in enumerate(range(0, len(items), 50_000)):
        with gzip.open(raw / f"entities-{n:04d}.jsonl.gz", "wt", encoding="utf-8") as f:
            for _q, e in items[i : i + 50_000]:
                f.write(json.dumps(e, ensure_ascii=False) + "\n")
