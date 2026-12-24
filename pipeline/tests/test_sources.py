from __future__ import annotations

from pathlib import Path

from pipeline.sources import bookcrossing, publisher
from pipeline.stages.normalize import _unbalanced_quote

FIX = Path(__file__).parent / "fixtures"


def test_onix_import() -> None:
    [row] = publisher.parse_onix(FIX / "onix_sample.xml", "sample")
    assert row["isbn"] == "9780306406157"
    assert row["title"] == "ಕರ್ವಾಲೊ" and row["language"] == "kan"
    assert row["pages"] == "188" and row["format"] == "paperback" and row["published"] == "1980"
    assert [c["role"] for c in row["contributors"]] == ["author", "translator"]
    assert row["contributors"][1]["name"] == "A. Translator"


def test_csv_import(tmp_path: Path) -> None:
    f = tmp_path / "feed.csv"
    f.write_text(
        "ISBN,Title,Author,Language,Pages\n"
        "9780306406157,गोदान,प्रेमचंद; Jai Ratan (translator),hin,312\n",
        encoding="utf-8",
    )
    [row] = publisher.parse_csv(f, "feed")
    assert row["title"] == "गोदान" and row["language"] == "hin" and row["pages"] == "312"
    assert row["contributors"] == [
        {"name": "प्रेमचंद", "role": "author", "position": 1},
        {"name": "Jai Ratan", "role": "translator", "position": 2},
    ]


def test_bookcrossing_escaped_quote_row_keeps_columns() -> None:
    raw = (
        '"ISBN";"Book-Title";"Book-Author";"Year-Of-Publication";"Publisher"\n'
        '"078946697X";"DK Readers: Creating the X-Men (Level 4)\\"";"Michael Teitelbaum";'
        '"2000";"DK Publishing Inc"\n'
    ).encode("latin-1")
    header, rows = bookcrossing._rows(raw)
    assert len(header) == 5 and rows[0][2] == "Michael Teitelbaum" and rows[0][3] == "2000"
    assert _unbalanced_quote(rows[0][1]) == "DK Readers: Creating the X-Men (Level 4)"
