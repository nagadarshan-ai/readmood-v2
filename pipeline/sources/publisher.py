"""Publisher / National Book Trust catalog importer: ONIX 3.0 XML or CSV.

The admin upload tool (milestone 9) stores the uploaded file under
raw/publisher/<date>/<feed>/ and calls `ingest_file`. Output rows share one
shape across both formats so `normalize` treats them identically.

CSV columns (header names, case-insensitive): isbn, title, subtitle, author
(';'-separated, optional ' (translator)' etc. role suffix), language, publisher,
published, pages, format, description, translated_from, original_title.
"""

from __future__ import annotations

import csv
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

import polars as pl

from pipeline import paths

SOURCE = "publisher"
FIELDS = (
    "feed",
    "record_ref",
    "isbn",
    "title",
    "subtitle",
    "contributors",
    "language",
    "publisher",
    "published",
    "pages",
    "format",
    "description",
    "translated_from",
    "original_title",
)

# ONIX code lists: List 17 contributor roles, List 150 product forms.
_ROLES = {"A01": "author", "B06": "translator", "B01": "editor", "A12": "illustrator"}
_FORMS = {"BB": "hardcover", "BC": "paperback", "ED": "ebook", "EA": "ebook", "AJ": "audiobook"}
_ROLE_SUFFIX = re.compile(
    r"^(?P<name>.+?)\s*\((?P<role>author|translator|editor|illustrator)\)$", re.I
)


def _strip_ns(root: ET.Element) -> None:
    for el in root.iter():
        if "}" in el.tag:
            el.tag = el.tag.split("}", 1)[1]


def _t(el: ET.Element | None, path: str) -> str | None:
    if el is None:
        return None
    found = el.find(path)
    return found.text.strip() if found is not None and found.text else None


def parse_onix(path: Path, feed: str) -> list[dict[str, Any]]:
    root = ET.parse(path).getroot()
    _strip_ns(root)
    out: list[dict[str, Any]] = []
    for p in root.iter("Product"):
        isbn = None
        for pid in p.findall("ProductIdentifier"):
            if _t(pid, "ProductIDType") in ("15", "03"):  # ISBN-13 / GTIN-13
                isbn = _t(pid, "IDValue")
        dd = p.find("DescriptiveDetail")
        title_el = dd.find("TitleDetail/TitleElement") if dd is not None else None
        contributors: list[dict[str, Any]] = []
        for c in dd.findall("Contributor") if dd is not None else []:
            name = _t(c, "PersonName") or " ".join(
                x for x in (_t(c, "NamesBeforeKey"), _t(c, "KeyNames")) if x
            )
            if name:
                contributors.append(
                    {
                        "name": name,
                        "role": _ROLES.get(_t(c, "ContributorRole") or "", "author"),
                        "position": int(_t(c, "SequenceNumber") or len(contributors) + 1),
                    }
                )
        pages = None
        for ext in dd.findall("Extent") if dd is not None else []:
            if _t(ext, "ExtentType") in ("00", "11"):
                pages = _t(ext, "ExtentValue")
        cd = p.find("CollateralDetail")
        desc = None
        for tc in cd.findall("TextContent") if cd is not None else []:
            if _t(tc, "TextType") in ("03", "02"):
                desc = _t(tc, "Text")
        pub = p.find("PublishingDetail")
        date = None
        for pd in pub.findall("PublishingDate") if pub is not None else []:
            if _t(pd, "PublishingDateRole") in ("01", None):
                date = _t(pd, "Date")
        lang = translated_from = None
        for lg in dd.findall("Language") if dd is not None else []:
            role = _t(lg, "LanguageRole")
            if role == "01":
                lang = _t(lg, "LanguageCode")
            elif role == "02":
                translated_from = _t(lg, "LanguageCode")
        out.append(
            {
                "feed": feed,
                "record_ref": _t(p, "RecordReference"),
                "isbn": isbn,
                "title": _t(title_el, "TitleText") or _t(title_el, "TitleWithoutPrefix"),
                "subtitle": _t(title_el, "Subtitle"),
                "contributors": contributors,
                "language": lang,
                "publisher": _t(pub, "Publisher/PublisherName"),
                "published": date,
                "pages": pages,
                "format": _FORMS.get(_t(dd, "ProductForm") or "", _t(dd, "ProductForm")),
                "description": desc,
                "translated_from": translated_from,
                "original_title": None,
            }
        )
    return out


def parse_csv(path: Path, feed: str) -> list[dict[str, Any]]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        out: list[dict[str, Any]] = []
        for i, row in enumerate(reader, start=2):
            r = {k.strip().lower(): (v or "").strip() or None for k, v in row.items() if k}
            contributors = []
            for n, part in enumerate((r.get("author") or "").split(";"), start=1):
                part = part.strip()
                if not part:
                    continue
                m = _ROLE_SUFFIX.match(part)
                contributors.append(
                    {
                        "name": m["name"] if m else part,
                        "role": m["role"].lower() if m else "author",
                        "position": n,
                    }
                )
            out.append(
                {
                    "feed": feed,
                    "record_ref": f"line:{i}",
                    "contributors": contributors,
                    **{
                        k: r.get(k)
                        for k in FIELDS
                        if k not in ("feed", "record_ref", "contributors")
                    },
                }
            )
        return out


def ingest_file(path: Path, feed: str, date: str) -> int:
    rows = parse_onix(path, feed) if path.suffix.lower() == ".xml" else parse_csv(path, feed)
    out = paths.ensure(paths.parquet(SOURCE, date))
    frame = (
        pl.DataFrame(
            rows,
            schema={
                **{k: pl.Utf8 for k in FIELDS if k != "contributors"},
                "contributors": pl.List(
                    pl.Struct({"name": pl.Utf8, "role": pl.Utf8, "position": pl.Int64})
                ),
            },
        )
        if rows
        else pl.DataFrame()
    )
    frame.write_parquet(out / f"{re.sub(r'[^a-z0-9_-]+', '_', feed.lower())}.parquet")
    (out / "_SUCCESS").write_text(date)
    return len(rows)
