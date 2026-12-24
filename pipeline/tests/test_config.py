"""Config rules. These run on every PR; a languages.yaml edit that breaks equal
treatment or the 23-language registry fails here."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest
import yaml

from pipeline import config

LAUNCH = {"ben", "guj", "hin", "kan", "mal", "mar", "pan", "tam", "tel", "urd"}
BETA = {"asm", "kok", "nep", "ory", "san", "snd"}
HOLD = {"brx", "doi", "kas", "mai", "mni", "sat"}


@pytest.fixture(scope="module")
def cfg() -> config.Config:
    return config.load()


def test_registry_has_all_22_scheduled_languages_plus_english(cfg: config.Config) -> None:
    assert len(cfg.languages) == 23
    assert set(cfg.by_tier("launch")) == LAUNCH
    assert cfg.by_tier("bridge") == ["eng"]
    assert set(cfg.by_tier("beta")) == BETA
    assert set(cfg.by_tier("hold")) == HOLD


def test_rtl_languages_are_exactly_the_arabic_script_ones(cfg: config.Config) -> None:
    rtl = {c for c, lang in cfg.languages.items() if lang.direction == "rtl"}
    assert rtl == {"urd", "snd", "kas"}
    assert cfg.languages["urd"].fonts["Arab"] == "Noto Nastaliq Urdu"


@pytest.mark.parametrize(
    ("source_code", "iso"),
    [
        ("ori", "ory"),
        ("npi", "nep"),
        ("or", "ory"),
        ("ur", "urd"),
        ("gom", "kok"),
        ("Bengali", "ben"),
        ("en", "eng"),
        ("dgo", "doi"),
    ],
)
def test_source_codes_map_to_iso639_3(cfg: config.Config, source_code: str, iso: str) -> None:
    assert cfg.code_map[source_code.lower()] == iso


def test_every_served_language_gets_the_same_bar(cfg: config.Config) -> None:
    bars = {code: cfg.thresholds_for(code) for code in cfg.served}
    assert len(set(bars.values())) == 1, bars


def test_every_served_language_has_the_same_fields_filled(cfg: config.Config) -> None:
    for code in cfg.served:
        lang = cfg.languages[code]
        assert lang.fonts and lang.source_codes and lang.wikipedia, code
        assert lang.romanization.indicxlit or lang.primary_script == "Latn", code


def test_english_cap_is_in_range(cfg: config.Config) -> None:
    cap = cfg.languages["eng"].english_cap
    assert cap is not None
    assert 25_000 <= cap.target_works <= 30_000
    assert [r.id[0] for r in cap.rules] == ["a", "b", "c", "d"]
    assert cap.rules[0].cap is False  # translations of launch works are never capped


def test_config_hash_is_stable(cfg: config.Config) -> None:
    assert config.config_hash() == cfg.config_hash
    assert len(cfg.config_hash) == 16


# --- the validator rejects bad edits -----------------------------------------------------


def _mutated(tmp_path: Path, edit: object) -> Path:
    shutil.copytree(config.CONFIG_DIR, tmp_path, dirs_exist_ok=True)
    path = tmp_path / "languages.yaml"
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    edit(data)  # type: ignore[operator]
    path.write_text(yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")
    return tmp_path


@pytest.mark.parametrize(
    ("edit", "message"),
    [
        (
            lambda d: d["languages"]["kan"].update(thresholds={"golden_search_min_success": 0.5}),
            "cannot lower the shared bar",
        ),
        (lambda d: d["languages"]["urd"].update(direction="ltr"), "direction"),
        (lambda d: d["languages"]["tam"].update(bcp47="ta-Knda"), "bcp47 script"),
        (lambda d: d["languages"]["tel"].update(scripts=["Xyzz"]), "not defined"),
        (lambda d: d["languages"]["mar"]["source_codes"].append("hi"), "also maps to"),
        (
            lambda d: d["languages"]["hin"].update(english_cap={"target_works": 1, "rules": []}),
            "english_cap",
        ),
    ],
)
def test_validator_rejects(tmp_path: Path, edit: object, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        config.load(_mutated(tmp_path, edit))


def test_adding_a_language_is_config_only(tmp_path: Path) -> None:
    """Promoting a hold language needs no code change."""

    def promote(d: dict) -> None:  # type: ignore[type-arg]
        d["languages"]["sat"]["tier"] = "beta"

    cfg = config.load(_mutated(tmp_path, promote))
    assert "sat" in cfg.by_tier("beta")
