"""Load and check the JSON rule configuration.

Required and unique rules list column names. Type rules accept integer,
number, and date. Minimum and maximum rules take finite JSON numbers.
Email is the supported format. Uniqueness uses the subsequent policy by
default, so the first occurrence is valid.
"""

import json
from dataclasses import dataclass
from decimal import Decimal, DecimalException
from pathlib import Path


@dataclass(frozen=True)
class Rules:
    required: tuple[str, ...]
    unique: tuple[str, ...]
    types: dict[str, str]
    minimum: dict[str, Decimal]
    maximum: dict[str, Decimal]
    formats: dict[str, str]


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


def load_rules(path: str | Path) -> Rules:
    with open(path, encoding="utf-8") as source:
        try:
            config = json.load(
                source,
                parse_float=Decimal,
                parse_int=Decimal,
                parse_constant=_invalid_constant,
            )
        except (DecimalException, RecursionError) as exc:
            raise ValueError("invalid JSON rules file") from exc

    if not isinstance(config, dict):
        raise ValueError("rules must be a JSON object")
    unknown = config.keys() - {
        "required", "unique", "duplicate_policy", "types", "minimum", "maximum", "formats"
    }
    if unknown:
        raise ValueError(f"unknown rule: {min(unknown)!r}")
    if config.get("duplicate_policy", "subsequent") != "subsequent":
        raise ValueError("duplicate_policy must be 'subsequent'")

    return Rules(
        required=_columns(config, "required"),
        unique=_columns(config, "unique"),
        types=_names(config, "types", ("integer", "number", "date")),
        minimum=_bounds(config, "minimum"),
        maximum=_bounds(config, "maximum"),
        formats=_names(config, "formats", ("email",)),
    )
