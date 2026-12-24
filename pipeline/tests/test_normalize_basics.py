from __future__ import annotations

import unicodedata

import pytest

from pipeline import config
from pipeline.normalize import dates, isbn, script, text


@pytest.fixture(scope="module")
def det() -> script.ScriptDetector:
    return script.ScriptDetector(config.load())


# ---------------------------------------------------------------- text


def test_clean_repairs_mojibake_nfc_and_whitespace() -> None:
    assert text.clean("  CafÃ©   au   lait​ ") == "Café au lait"
    decomposed = unicodedata.normalize("NFD", "Karvālō")
    assert text.clean(decomposed) == unicodedata.normalize("NFC", "Karvālō")
    assert text.clean("   ") is None and text.clean(None) is None


def test_clean_keeps_zwj_and_zwnj() -> None:
    malayalam = "ഖസാക്കിന്റെ‍"
    assert "‍" in (text.clean(malayalam) or "")
    assert "‌" in (text.clean("می‌خواهم") or "")


def test_clean_title_strips_marc_punctuation() -> None:
    assert text.clean_title("Godan /") == "Godan"
    assert text.clean_title("Gora :") == "Gora"


# ---------------------------------------------------------------- isbn


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        # Reference examples from the ISBN standard: 0-306-40615-2 <-> 978-0-306-40615-7
        ("0-306-40615-2", ("9780306406157", "0306406152", None)),
        ("978-0-306-40615-7", ("9780306406157", "0306406152", None)),
        ("0-8044-2957-X", ("9780804429573", "080442957X", None)),
        ("९७८०३०६४०६१५७", ("9780306406157", "0306406152", None)),  # Devanagari digits
        ("9780306406158", (None, None, "isbn13_bad_check_digit")),
        ("0306406153", (None, None, "isbn10_bad_check_digit")),
        ("12345", (None, None, "isbn_bad_length_5")),
        ("9791234567896", ("9791234567896", None, None)),  # 979 has no ISBN-10
    ],
)
def test_isbn(raw: str, expected: tuple[str | None, str | None, str | None]) -> None:
    assert isbn.to_isbn13(raw) == expected


# ---------------------------------------------------------------- script


@pytest.mark.parametrize(
    ("value", "code"),
    [
        ("ಕರ್ವಾಲೊ", "Knda"),
        ("गोदान", "Deva"),
        ("আগুনপাখি", "Beng"),
        ("آگ کا دریا", "Arab"),
        ("பொன்னியின் செல்வன்", "Taml"),
        ("Godaan", "Latn"),
        ("ᱥᱟᱱᱛᱟᱲᱤ", "Olck"),
    ],
)
def test_detect_script(det: script.ScriptDetector, value: str, code: str) -> None:
    d = det.detect(value)
    assert d.script == code and d.share == 1.0 and not d.mixed


def test_detect_flags_romanized_and_mixed(det: script.ScriptDetector) -> None:
    assert det.detect("Inshāʼiyah").romanized
    assert not det.detect("The Ocean in My Yard").romanized
    assert det.detect("Godaan गोदान").mixed


def test_infer_language_from_script(det: script.ScriptDetector) -> None:
    assert det.infer_language("ಕರ್ವಾಲೊ", "Knda") == ("kan", "script_unique")
    assert det.infer_language("গোরা", "Beng") == (None, "unresolved")  # ben/asm/mni
    assert det.infer_language("অসমীয়া ৰামায়ণ", "Beng") == ("asm", "distinguishing_chars")
    assert det.infer_language("آگ کا دریا", "Arab") == (None, "unresolved")  # no ٹڈڑںے
    assert det.infer_language("اداس نسلیں", "Arab") == ("urd", "distinguishing_chars")
    assert det.infer_language("गोदान", "Deva")[0] is None
    # Latin is used by many unconfigured languages: never implies English by itself.
    assert det.infer_language("Le Petit Prince", "Latn") == (None, "unresolved")


# ---------------------------------------------------------------- dates


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("1936", ("1936", None)),
        ("June 1936", ("1936-06", None)),
        ("12 June 1936", ("1936-06-12", None)),
        ("June 12, 1936", ("1936-06-12", None)),
        ("1936-06-12", ("1936-06-12", None)),
        ("[c1936]", ("1936", None)),
        ("१९३६", ("1936", None)),
        ("Delhi : Rajkamal, 1985.", ("1985", "date_year_extracted")),
        ("Saṃvat 2010", (None, "date_non_gregorian_era")),
        ("১৩৫০ বঙ্গাব্দ", (None, "date_non_gregorian_era")),
        ("n.d.", (None, "date_unparsed")),
        ("1380ھ", (None, "date_non_gregorian_era")),
        ("بھوپال : مکتبہ، ۱۹۶۵", ("1965", "date_year_extracted")),  # ھ in a city name
    ],
)
def test_dates(raw: str, expected: tuple[str | None, str | None]) -> None:
    assert dates.parse(raw) == expected


def test_pages() -> None:
    assert dates.pages(203) == 203
    assert dates.pages(None, "xii, 345 p.") == 345
    assert dates.pages("৩২০") == 320
    assert dates.pages(0) is None and dates.pages(None, "1 v.") is None
