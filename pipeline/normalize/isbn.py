"""ISBN validation. ISBN-13 (with a valid check digit) is the book ID; a valid
ISBN-10 is converted to ISBN-13 and kept as an alias."""

from __future__ import annotations

import re

from pipeline.normalize.text import ascii_digits

_STRIP = re.compile(r"[^0-9Xx]")


def _digits(raw: str) -> str:
    return _STRIP.sub("", ascii_digits(raw)).upper()


def isbn10_valid(s: str) -> bool:
    if not re.fullmatch(r"\d{9}[\dX]", s):
        return False
    total = sum((10 - i) * (10 if c == "X" else int(c)) for i, c in enumerate(s))
    return total % 11 == 0


def isbn13_check(first12: str) -> str:
    total = sum(int(c) * (1 if i % 2 == 0 else 3) for i, c in enumerate(first12))
    return str((10 - total % 10) % 10)


def isbn13_valid(s: str) -> bool:
    return bool(re.fullmatch(r"97[89]\d{10}", s)) and isbn13_check(s[:12]) == s[12]


def to_isbn13(raw: str) -> tuple[str | None, str | None, str | None]:
    """Return (isbn13, isbn10, reject_reason). Exactly one of isbn13/reason is set."""
    s = _digits(raw)
    if len(s) == 10:
        if not isbn10_valid(s):
            return None, None, "isbn10_bad_check_digit"
        core = "978" + s[:9]
        return core + isbn13_check(core), s, None
    if len(s) == 13:
        if not s.isdigit() or not s.startswith(("978", "979")):
            return None, None, "isbn13_bad_prefix"
        if not isbn13_valid(s):
            return None, None, "isbn13_bad_check_digit"
        return s, to_isbn10(s), None
    return None, None, f"isbn_bad_length_{len(s)}"


def to_isbn10(isbn13: str) -> str | None:
    if not isbn13.startswith("978"):
        return None
    core = isbn13[3:12]
    total = sum((10 - i) * int(c) for i, c in enumerate(core))
    check = (11 - total % 11) % 11
    return core + ("X" if check == 10 else str(check))
