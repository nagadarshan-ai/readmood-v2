"""Free-text publication dates -> ISO 8601 partial dates ('1936', '1936-06',
'1936-06-12'). Anything we can't read with confidence becomes None + a flag;
the raw string stays in the raw archive."""

from __future__ import annotations

import re

from pipeline.normalize.text import ascii_digits

# split() keeps month names out of string literals that collide with language codes
MONTHS = {m: i for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split(), 1)}  # noqa: SIM905
_ISO = re.compile(r"^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?")
_MONTH_YEAR = re.compile(r"\b([a-z]{3})[a-z]*\.?\s+(?:(\d{1,2}),?\s+)?(\d{4})\b")
_DAY_MONTH_YEAR = re.compile(r"\b(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})\b")
_YEAR = re.compile(r"(?<!\d)(\d{4})(?!\d)")
# Indian calendars that show up in imprints; years in them are not Gregorian.
_OTHER_ERA = re.compile(
    r"(saṃvat|samvat|sam\.|vikram|bangabda|baṅgābda|শক|সন|বঙ্গাব্দ|संवत|शक|"
    r"hijri|hijrī|a\.h\.|ہجری|\dھ|\d\sھ)",  # 'ھ' alone is a common Urdu letter
    re.I,
)


def parse(
    raw: str | None, *, min_year: int = 1000, max_year: int = 2030
) -> tuple[str | None, str | None]:
    """Return (iso_date, flag). flag is None when the parse is clean."""
    if not raw:
        return None, None
    s = ascii_digits(raw).strip().lower()
    if _OTHER_ERA.search(s):
        return None, "date_non_gregorian_era"
    s = s.strip("[]()?. c©")
    m = _ISO.match(s)
    if m and _ok(m.group(1), min_year, max_year):
        y, mo, d = m.group(1), m.group(2), m.group(3)
        if mo and 1 <= int(mo) <= 12:
            if d and 1 <= int(d) <= 31:
                return f"{y}-{int(mo):02d}-{int(d):02d}", None
            return f"{y}-{int(mo):02d}", None
        return y, None
    m = _DAY_MONTH_YEAR.search(s)
    if m and m.group(2) in MONTHS and _ok(m.group(3), min_year, max_year):
        return f"{m.group(3)}-{MONTHS[m.group(2)]:02d}-{int(m.group(1)):02d}", None
    m = _MONTH_YEAR.search(s)
    if m and m.group(1) in MONTHS and _ok(m.group(3), min_year, max_year):
        if m.group(2):
            return f"{m.group(3)}-{MONTHS[m.group(1)]:02d}-{int(m.group(2)):02d}", None
        return f"{m.group(3)}-{MONTHS[m.group(1)]:02d}", None
    years = [y for y in _YEAR.findall(s) if _ok(y, min_year, max_year)]
    if years:
        return min(years), (
            "date_year_extracted" if len(set(years)) == 1 else "date_multiple_years"
        )
    return None, "date_unparsed"


def _ok(year: str, lo: int, hi: int) -> bool:
    return lo <= int(year) <= hi


def year_of(iso: str | None) -> int | None:
    return int(iso[:4]) if iso else None


_PAGES = re.compile(r"(\d{1,5})\s*(?:p\b|pp\b|pages|pāge|पृ|পৃ)", re.I)


def pages(number: object, pagination: str | None = None) -> int | None:
    """Page count from a number field, else from a pagination string ('xii, 345 p.')."""
    if isinstance(number, int) and 0 < number < 20000:
        return number
    if isinstance(number, str) and ascii_digits(number).strip().isdigit():
        n = int(ascii_digits(number).strip())
        return n if 0 < n < 20000 else None
    if pagination:
        found = [int(x) for x in _PAGES.findall(ascii_digits(pagination))]
        if found and 0 < max(found) < 20000:
            return max(found)
    return None
