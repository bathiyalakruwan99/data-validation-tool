"""Load and check the JSON rule configuration.

Required and unique rules list column names. Type rules accept integer,
number, and date. Minimum and maximum rules take finite JSON numbers.
Email is the supported format. Uniqueness uses the subsequent policy by
default, so the first occurrence is valid.

date_formats maps columns to strptime patterns using %Y, %m, %d, %H, %M,
%S and the separators - / . : space T. cross_field compares named columns
as number, date, or text using less_or_equal, less_than, equal, or not_equal.
Date comparisons default to %Y-%m-%d and accept a date_format override.
limits sets max_rows (200,000 data rows) and max_file_mb (50 MiB) by default.
"""

import json
import re
from dataclasses import dataclass, field
from decimal import Decimal, DecimalException
from pathlib import Path


DEFAULT_DATE_FORMAT = "%Y-%m-%d"
DEFAULT_MAX_ROWS = 200_000
DEFAULT_MAX_FILE_MB = Decimal(50)


@dataclass(frozen=True)
class CrossFieldRule:
    rule: str
    left: str
    right: str
    value_type: str
    date_format: str


@dataclass(frozen=True)
class Rules:
    required: tuple[str, ...]
    unique: tuple[str, ...]
    types: dict[str, str]
    minimum: dict[str, Decimal]
    maximum: dict[str, Decimal]
    formats: dict[str, str]
    date_formats: dict[str, str] = field(default_factory=dict)
    cross_field: tuple[CrossFieldRule, ...] = ()
    max_rows: int = DEFAULT_MAX_ROWS
    max_file_mb: Decimal = DEFAULT_MAX_FILE_MB


# Remembers that JSON wrote 1 instead of 1.0 while keeping the exact Decimal value.
class _JsonIntegerToken(Decimal):
    """Retain integer token identity while preserving decimal rule bounds."""


def _columns(config: dict, key: str) -> tuple[str, ...]:
    columns = config.get(key, [])
    if not isinstance(columns, list) or any(
        not isinstance(column, str) or not column for column in columns
    ):
        raise ValueError(f"{key} must be an array of column names")
    return tuple(dict.fromkeys(columns))


def _mapping(config: dict, key: str) -> dict:
    mapping = config.get(key, {})
    if not isinstance(mapping, dict) or "" in mapping:
        raise ValueError(f"{key} must be an object keyed by column name")
    return mapping


def _names(config: dict, key: str, supported: tuple[str, ...]) -> dict[str, str]:
    mapping = _mapping(config, key)
    for column, name in mapping.items():
        if name not in supported:
            raise ValueError(f"unknown {key} name for {column!r}: {name!r}")
    return mapping


def _bounds(config: dict, key: str) -> dict[str, Decimal]:
    bounds = {}
    for column, value in _mapping(config, key).items():
        if not isinstance(value, Decimal) or not value.is_finite():
            raise ValueError(f"{key} for {column!r} must be a finite JSON number")
        bounds[column] = value
    return bounds


def _invalid_constant(value: str) -> None:
    raise ValueError(f"invalid JSON number: {value}")


def _date_pattern(pattern: object, label: str) -> str:
    if not isinstance(pattern, str) or not re.fullmatch(r"(?:%[YmdHMS]|[-/.: T])+", pattern):
        raise ValueError(f"invalid date format for {label}: {pattern!r}")
    directives = re.findall(r"%[YmdHMS]", pattern)
    if len(directives) != len(set(directives)):
        raise ValueError(f"repeated date format directive for {label}: {pattern!r}")
    return pattern


def _cross_field(config: dict) -> tuple[CrossFieldRule, ...]:
    entries = config.get("cross_field", [])
    if not isinstance(entries, list):
        raise ValueError("cross_field must be an array of comparison rules")
    rules = []
    for index, entry in enumerate(entries, start=1):
        label = f"cross_field rule {index}"
        if not isinstance(entry, dict) or entry.keys() - {"rule", "left", "right", "as", "date_format"}:
            raise ValueError(f"invalid fields in {label}")
        rule = entry.get("rule")
        if rule not in ("less_or_equal", "less_than", "equal", "not_equal"):
            raise ValueError(f"unknown comparison in {label}: {rule!r}")
        left, right = entry.get("left"), entry.get("right")
        if any(not isinstance(column, str) or not column for column in (left, right)):
            raise ValueError(f"{label} requires left and right column names")
        value_type = entry.get("as")
        if value_type not in ("number", "date", "text"):
            raise ValueError(f"unknown comparison type in {label}: {value_type!r}")
        pattern = _date_pattern(entry.get("date_format", DEFAULT_DATE_FORMAT), label)
        rules.append(CrossFieldRule(rule, left, right, value_type, pattern))
    return tuple(rules)


def _limits(config: dict) -> tuple[int, Decimal]:
    limits = config.get("limits", {})
    if not isinstance(limits, dict) or limits.keys() - {"max_rows", "max_file_mb"}:
        raise ValueError("limits must be an object with max_rows and/or max_file_mb")
    max_rows = limits.get("max_rows", _JsonIntegerToken(DEFAULT_MAX_ROWS))
    # The row limit requires integer syntax even when a value like 1.0 equals 1.
    if not isinstance(max_rows, _JsonIntegerToken) or max_rows < 0:
        raise ValueError("limits.max_rows must be a nonnegative integer")
    max_file_mb = limits.get("max_file_mb", DEFAULT_MAX_FILE_MB)
    if not isinstance(max_file_mb, Decimal) or not max_file_mb.is_finite() or max_file_mb < 0:
        raise ValueError("limits.max_file_mb must be a finite nonnegative number")
    return int(max_rows), max_file_mb


def load_rules(path: str | Path) -> Rules:
    with open(path, encoding="utf-8") as source:
        try:
            # Decimal keeps rule bounds exact, and the integer hook preserves integer syntax.
            config = json.load(
                source,
                parse_float=Decimal,
                parse_int=_JsonIntegerToken,
                parse_constant=_invalid_constant,
            )
        except (DecimalException, RecursionError) as exc:
            raise ValueError("invalid JSON rules file") from exc

    if not isinstance(config, dict):
        raise ValueError("rules must be a JSON object")
    unknown = config.keys() - {
        "required", "unique", "duplicate_policy", "types", "minimum", "maximum", "formats",
        "date_formats", "cross_field", "limits",
    }
    if unknown:
        raise ValueError(f"unknown rule: {min(unknown)!r}")
    if config.get("duplicate_policy", "subsequent") != "subsequent":
        raise ValueError("duplicate_policy must be 'subsequent'")

    max_rows, max_file_mb = _limits(config)
    return Rules(
        required=_columns(config, "required"),
        unique=_columns(config, "unique"),
        types=_names(config, "types", ("integer", "number", "date")),
        minimum=_bounds(config, "minimum"),
        maximum=_bounds(config, "maximum"),
        formats=_names(config, "formats", ("email",)),
        date_formats={
            column: _date_pattern(pattern, repr(column))
            for column, pattern in _mapping(config, "date_formats").items()
        },
        cross_field=_cross_field(config),
        max_rows=max_rows,
        max_file_mb=max_file_mb,
    )
