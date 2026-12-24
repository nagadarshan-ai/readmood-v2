"""Text standardization shared by every source: ftfy (mojibake repair), NFC,
trimmed and collapsed whitespace. ZWJ/ZWNJ are kept: they are meaningful in
Indic scripts (Malayalam chillu, Devanagari half forms) and in Urdu."""

from __future__ import annotations

import re
import unicodedata

import ftfy

_INVISIBLE = dict.fromkeys(map(ord, "​⁠﻿­‎‏‪‫‬‭‮"))
_SPACE = re.compile(r"[\s   -     　]+")
_FTFY = ftfy.TextFixerConfig(normalization="NFC", unescape_html=True, explain=False)
# Indic and Arabic-Indic digits -> ASCII (for years and page counts only).
_DIGITS = {
    ord(ch): str(d)
    for block in ("०", "০", "੦", "૦", "୦", "௦", "౦", "೦", "൦", "٠", "۰", "꯰", "᱐")
    for d, ch in enumerate(chr(ord(block) + i) for i in range(10))
}


def clean(value: object) -> str | None:
    """Repair, NFC-normalize and tidy one string. Empty results become None."""
    if value is None:
        return None
    s = str(value)
    if not s.strip():
        return None
    s = ftfy.fix_text(s, _FTFY)
    s = unicodedata.normalize("NFC", s).translate(_INVISIBLE)
    s = _SPACE.sub(" ", s).strip()
    return s or None


def clean_title(value: object) -> str | None:
    """`clean` plus trailing ISBD punctuation left over from MARC (' /', ' :')."""
    s = clean(value)
    if s is None:
        return None
    s = re.sub(r"\s*[/:;,=]\s*$", "", s).strip()
    return s or None


def ascii_digits(s: str) -> str:
    return s.translate(_DIGITS)
