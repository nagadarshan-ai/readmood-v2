"""Load and validate config/*.yaml.

Every rule that keeps languages equal by design lives here, so a bad edit to
languages.yaml fails `make config-check` (and CI) before any stage runs.
"""

from __future__ import annotations

import hashlib
import re
from functools import cached_property
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

ROOT = Path(__file__).resolve().parent.parent
CONFIG_DIR = ROOT / "config"
CONFIG_FILES = ("languages.yaml", "scripts.yaml", "sources.yaml", "scoring.yaml")

Tier = Literal["launch", "bridge", "beta", "hold"]
TIER_ORDER: dict[str, int] = {"hold": 0, "beta": 1, "launch": 2, "bridge": 2}
SERVED_TIERS = ("launch", "bridge")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Script(_Strict):
    name: str
    unicode: str
    direction: Literal["ltr", "rtl"]
    brahmic: bool
    infer_language: bool = True


class Thresholds(_Strict):
    golden_search_min_success: float = Field(ge=0, le=1)
    golden_search_queries: int = Field(gt=0)
    fuzzy_match_min: int = Field(ge=0, le=100)
    review_band_min: int = Field(ge=0, le=100)
    scorecard_lag_pct: float = Field(ge=0)
    quality_share_drop_alert: float = Field(ge=0)


class ThresholdOverrides(_Strict):
    golden_search_min_success: float | None = None
    golden_search_queries: int | None = None
    fuzzy_match_min: int | None = None
    review_band_min: int | None = None
    scorecard_lag_pct: float | None = None
    quality_share_drop_alert: float | None = None


class HoldToBeta(_Strict):
    min_quality_works: int


class BetaToLaunch(_Strict):
    min_quality_works: int
    golden_search_passing: bool
    starter_collection_size: int


class Promotion(_Strict):
    hold_to_beta: HoldToBeta
    beta_to_launch: BetaToLaunch


class Defaults(_Strict):
    thresholds: Thresholds
    promotion: Promotion


class Romanization(_Strict):
    iso15919: str | None
    indicxlit: str | None


class EnglishRule(_Strict):
    id: str
    cap: bool
    awards: list[str] = []
    author_citizenship_qid: str | None = None


class EnglishCap(_Strict):
    target_works: int = Field(gt=0)
    rules: list[EnglishRule]


class Language(_Strict):
    name: str
    native_name: str
    iso639_3: str = Field(pattern=r"^[a-z]{3}$")
    scripts: list[str] = Field(min_length=1)
    bcp47: str
    direction: Literal["ltr", "rtl"]
    tier: Tier
    fonts: dict[str, str]
    source_codes: list[str] = Field(min_length=1)
    wikidata_qid: str = Field(pattern=r"^Q\d+$")
    wikipedia: str | None
    romanization: Romanization
    thresholds: ThresholdOverrides = ThresholdOverrides()
    english_cap: EnglishCap | None = None
    shelf: str | None = None
    distinguishing_chars: str | None = None

    @property
    def primary_script(self) -> str:
        return self.scripts[0]


class LanguagesFile(_Strict):
    version: int
    defaults: Defaults
    languages: dict[str, Language]


class ScriptsFile(_Strict):
    version: int
    scripts: dict[str, Script]


class Config(BaseModel):
    """All configuration, validated together (cross-file rules need both files)."""

    model_config = ConfigDict(frozen=True, arbitrary_types_allowed=True)

    languages_file: LanguagesFile
    scripts_file: ScriptsFile
    sources: dict[str, Any]
    scoring: dict[str, Any]
    config_hash: str

    @property
    def languages(self) -> dict[str, Language]:
        return self.languages_file.languages

    @property
    def scripts(self) -> dict[str, Script]:
        return self.scripts_file.scripts

    @cached_property
    def code_map(self) -> dict[str, str]:
        """Any source language code (lower-cased) -> ISO 639-3."""
        out: dict[str, str] = {}
        for code, lang in self.languages.items():
            for alias in [code, *lang.source_codes]:
                out[alias.lower()] = code
        return out

    def thresholds_for(self, code: str) -> Thresholds:
        base = self.languages_file.defaults.thresholds.model_dump()
        override = self.languages[code].thresholds.model_dump(exclude_none=True)
        return Thresholds(**{**base, **override})

    def by_tier(self, *tiers: str) -> list[str]:
        return [c for c, lang in self.languages.items() if lang.tier in tiers]

    @property
    def served(self) -> list[str]:
        """Launch languages + the bridge language: the set held to the full bar."""
        return self.by_tier(*SERVED_TIERS)

    @model_validator(mode="after")
    def _cross_checks(self) -> Config:
        errors = validate(self)
        if errors:
            raise ValueError("config/ is invalid:\n  - " + "\n  - ".join(errors))
        return self


_BCP47 = re.compile(r"^(?P<lang>[a-z]{2,3})-(?P<script>[A-Z][a-z]{3})$")


def validate(cfg: Config) -> list[str]:
    errs: list[str] = []
    langs, scripts = cfg.languages, cfg.scripts
    seen_alias: dict[str, str] = {}
    bridges = [c for c, lang in langs.items() if lang.tier == "bridge"]

    if len(bridges) != 1:
        errs.append(f"exactly one bridge language required, found {bridges}")

    for code, lang in langs.items():
        where = f"languages.{code}"
        if lang.iso639_3 != code:
            errs.append(f"{where}: key must equal iso639_3 ({lang.iso639_3})")
        for s in lang.scripts:
            if s not in scripts:
                errs.append(f"{where}: script {s} not defined in scripts.yaml")
        if set(lang.fonts) != set(lang.scripts):
            errs.append(f"{where}: fonts must cover exactly its scripts {lang.scripts}")
        m = _BCP47.match(lang.bcp47)
        if not m:
            errs.append(f"{where}: bcp47 {lang.bcp47!r} must look like <lang>-<Script>")
        elif m["script"] != lang.primary_script:
            errs.append(f"{where}: bcp47 script {m['script']} != primary {lang.primary_script}")
        primary = scripts.get(lang.primary_script)
        if primary and primary.direction != lang.direction:
            errs.append(f"{where}: direction {lang.direction} != script {primary.direction}")
        if primary and lang.romanization.iso15919 and not primary.brahmic:
            errs.append(f"{where}: iso15919 romanization set for non-Brahmic script")
        if (lang.english_cap is not None) != (lang.tier == "bridge"):
            errs.append(f"{where}: english_cap is required on, and only on, the bridge language")
        for alias in {code, *(a.lower() for a in lang.source_codes)}:
            if alias in seen_alias and seen_alias[alias] != code:
                errs.append(f"{where}: source code {alias!r} also maps to {seen_alias[alias]}")
            seen_alias[alias] = code
        t = cfg.thresholds_for(code)
        if t.review_band_min >= t.fuzzy_match_min:
            errs.append(f"{where}: review_band_min must be below fuzzy_match_min")

    # Equal by design: no served language may be held to a lower bar.
    base = cfg.languages_file.defaults.thresholds
    for code in [c for c, lang in langs.items() if lang.tier in SERVED_TIERS]:
        t = cfg.thresholds_for(code)
        if (
            t.golden_search_min_success < base.golden_search_min_success
            or t.golden_search_queries < base.golden_search_queries
            or t.fuzzy_match_min < base.fuzzy_match_min
        ):
            errs.append(f"languages.{code}: launch/bridge languages cannot lower the shared bar")

    weights = cfg.scoring.get("quality_score", {}).get("weights", {})
    if sum(weights.values()) != 100:
        errs.append(f"scoring.quality_score.weights must sum to 100 (got {sum(weights.values())})")
    cw = cfg.scoring.get("collection_candidates", {}).get("weights", {})
    if abs(sum(cw.values()) - 1.0) > 1e-9:
        errs.append("scoring.collection_candidates.weights must sum to 1.0")
    prec = cfg.sources.get("precedence", [])
    for name, src in cfg.sources.get("sources", {}).items():
        if src.get("precedence_as") not in prec:
            errs.append(f"sources.{name}: precedence_as must be one of {prec}")
        if not src.get("license"):
            errs.append(f"sources.{name}: license is required")
    return errs


def _read(path: Path) -> Any:
    with path.open(encoding="utf-8") as f:
        return yaml.safe_load(f)


def config_hash(config_dir: Path = CONFIG_DIR) -> str:
    h = hashlib.sha256()
    for name in CONFIG_FILES:
        h.update(name.encode())
        h.update((config_dir / name).read_bytes().replace(b"\r\n", b"\n"))
    return h.hexdigest()[:16]


def load(config_dir: Path = CONFIG_DIR) -> Config:
    return Config(
        languages_file=LanguagesFile(**_read(config_dir / "languages.yaml")),
        scripts_file=ScriptsFile(**_read(config_dir / "scripts.yaml")),
        sources=_read(config_dir / "sources.yaml"),
        scoring=_read(config_dir / "scoring.yaml"),
        config_hash=config_hash(config_dir),
    )
