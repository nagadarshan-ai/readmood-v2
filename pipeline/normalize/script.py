"""Script detection (ISO 15924) and script-based language inference. All
per-language knowledge comes from config; nothing here names a language."""

from __future__ import annotations

from dataclasses import dataclass
from functools import cached_property

import regex

from pipeline.config import Config

_MARK = regex.compile(r"\p{M}")
_SHARED = regex.compile(r"[\p{Script=Inherited}\p{Script=Common}]")
# ISO 15919 / ALA-LC diacritics, precomposed and combining (r̥ stays decomposed after NFC)
ROMANIZATION_MARKS = set("āīūṛṝḷḹēōṃḥṅñṭḍṇśṣẓġḳʼʻ̣̥̱̄̐")


@dataclass(frozen=True)
class Detected:
    script: str | None  # dominant ISO 15924 code among letters, None if no letters
    share: float  # share of letters in that script
    mixed: bool  # a second script holds >= 20% of letters
    romanized: bool  # Latin text carrying Indic romanization diacritics


class ScriptDetector:
    def __init__(self, cfg: Config) -> None:
        self.cfg = cfg
        self._patterns = {
            code: regex.compile(rf"\p{{Script={s.unicode}}}") for code, s in cfg.scripts.items()
        }

        self._cache: dict[str, str | None] = {}

    def _char_script(self, ch: str) -> str | None:
        """ISO 15924 code of a letter or script-specific mark; 'Zzzz' for a script
        we don't configure; None for digits, punctuation and Inherited/Common marks."""
        try:
            return self._cache[ch]
        except KeyError:
            pass
        code: str | None = None
        if (ch.isalpha() or _MARK.match(ch)) and not _SHARED.match(ch):
            code = next((c for c, pat in self._patterns.items() if pat.match(ch)), "Zzzz")
        self._cache[ch] = code
        return code

    @cached_property
    def _languages_by_script(self) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        for code, lang in self.cfg.languages.items():
            for s in lang.scripts:
                out.setdefault(s, []).append(code)
        return out

    def detect(self, text: str | None) -> Detected:
        if not text:
            return Detected(None, 0.0, False, False)
        counts: dict[str, int] = {}
        letters = 0
        for ch in text:
            code = self._char_script(ch)
            if code is None:
                continue
            letters += 1
            counts[code] = counts.get(code, 0) + 1
        if not letters:
            return Detected(None, 0.0, False, False)
        ranked = sorted(counts.items(), key=lambda kv: -kv[1])
        top, n = ranked[0]
        mixed = len(ranked) > 1 and ranked[1][1] / letters >= 0.2
        romanized = top == "Latn" and any(c in ROMANIZATION_MARKS for c in text.lower())
        return Detected(top if top != "Zzzz" else None, n / letters, mixed, romanized)

    def languages_for(self, script: str | None) -> list[str]:
        return self._languages_by_script.get(script or "", [])

    def infer_language(self, text: str | None, script: str | None) -> tuple[str | None, str]:
        """Language from script alone: when exactly one configured language uses
        the script, or the text holds characters only one candidate language uses
        (`distinguishing_chars` in languages.yaml). Returns (code, method)."""
        candidates = list(self.languages_for(script))
        shared = script is not None and not self.cfg.scripts[script].infer_language
        if len(candidates) == 1 and not shared:
            return candidates[0], "script_unique"
        if text and candidates:
            hits = [
                c
                for c in candidates
                if (chars := self.cfg.languages[c].distinguishing_chars)
                and any(ch in chars for ch in text)
            ]
            if len(hits) == 1:
                return hits[0], "distinguishing_chars"
        return None, "unresolved"
