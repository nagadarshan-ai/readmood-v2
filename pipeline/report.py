"""reports/<stage>.md — rows in/out, rejects with reasons, per-language counts.
Every configured language gets a row in every per-language table, including
zeros, so gaps are visible rather than absent."""

from __future__ import annotations

import datetime as dt
import json
from collections.abc import Mapping, Sequence
from typing import Any

from pipeline import PIPELINE_VERSION, config, paths


class Report:
    def __init__(self, stage: str, cfg: config.Config) -> None:
        self.stage = stage
        self.cfg = cfg
        self.started = dt.datetime.now(dt.UTC)
        self.sections: list[str] = []
        self.data: dict[str, Any] = {}

    def para(self, text: str) -> None:
        self.sections.append(text.strip())

    def kv(self, title: str, values: Mapping[str, Any]) -> None:
        self.data[title] = dict(values)
        rows = "\n".join(f"| {k} | {_fmt(v)} |" for k, v in values.items())
        self.sections.append(f"### {title}\n\n| | |\n|---|---:|\n{rows}")

    def table(self, title: str, header: Sequence[str], rows: Sequence[Sequence[Any]]) -> None:
        self.data[title] = [dict(zip(header, r, strict=False)) for r in rows]
        head = (
            "| "
            + " | ".join(header)
            + " |\n|"
            + "|".join("---" if i == 0 else "---:" for i in range(len(header)))
            + "|"
        )
        body = "\n".join("| " + " | ".join(_fmt(v) for v in r) + " |" for r in rows)
        self.sections.append(f"### {title}\n\n{head}\n{body}")

    def per_language(self, title: str, columns: Mapping[str, Mapping[str, Any]]) -> None:
        """columns: {column name: {iso639_3: value}}; every configured language is listed."""
        header = ["language", "tier", *columns]
        rows = [
            [f"{lang.name} ({code})", lang.tier, *(col.get(code, 0) for col in columns.values())]
            for code, lang in self.cfg.languages.items()
        ]
        self.table(title, header, rows)

    def write(self) -> str:
        took = dt.datetime.now(dt.UTC) - self.started
        head = (
            f"# Stage report: {self.stage}\n\n"
            f"Run {self.started:%Y-%m-%d %H:%M} UTC · took {took.total_seconds() / 60:.1f} min · "
            f"pipeline {PIPELINE_VERSION} · config {self.cfg.config_hash}\n"
        )
        text = head + "\n\n" + "\n\n".join(self.sections) + "\n"
        paths.ensure(paths.REPORTS)
        (paths.REPORTS / f"{self.stage}.md").write_text(text, encoding="utf-8")
        (paths.REPORTS / f"{self.stage}.json").write_text(
            json.dumps(
                {
                    "stage": self.stage,
                    "started": self.started.isoformat(),
                    "seconds": round(took.total_seconds()),
                    **self.data,
                },
                indent=1,
                ensure_ascii=False,
                default=str,
            ),
            encoding="utf-8",
        )
        return text


def _fmt(v: Any) -> str:
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, int):
        return f"{v:,}"
    if isinstance(v, float):
        return f"{v:.1%}" if 0 <= v <= 1 else f"{v:,.1f}"
    return str(v).replace("|", "\\|").replace("\n", " ")
