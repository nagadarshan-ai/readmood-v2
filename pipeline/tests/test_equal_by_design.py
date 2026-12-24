"""Principle A1: languages live in config/languages.yaml; no code branches on one.
Fails if any configured language code, BCP 47 tag or language QID appears as a
string literal in pipeline code (tests and config excluded)."""

from __future__ import annotations

import re
from pathlib import Path

from pipeline import config

PIPELINE = Path(__file__).resolve().parent.parent


def test_no_language_literals_in_pipeline_code() -> None:
    cfg = config.load()
    needles: set[str] = set()
    for code, lang in cfg.languages.items():
        needles |= {code, lang.bcp47, lang.wikidata_qid}
    pattern = re.compile(r"""["']({})["']""".format("|".join(map(re.escape, sorted(needles)))))
    offenders = []
    for path in PIPELINE.rglob("*.py"):
        if "tests" in path.parts:
            continue
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if pattern.search(line):
                offenders.append(f"{path.relative_to(PIPELINE)}:{n}: {line.strip()}")
    assert not offenders, "language literals in code:\n" + "\n".join(offenders)
