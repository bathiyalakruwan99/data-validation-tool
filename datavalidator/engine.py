"""Apply column rules to CSV and XLSX string values.

Missing required headers are reported once on row 1. Blank cells skip
all checks except required. Integers allow an optional sign and ASCII digits.
Numbers use signed decimal notation, and dates use ISO YYYY-MM-DD.
Bounds apply to parseable numbers after any configured type check passes.
Uniqueness compares exact strings and reports each occurrence after the
first. Email requires one @, a local part, a domain with a dot, and no
whitespace. Ragged rows report a length error and still check present cells.
Date format rules use strptime with the configured pattern. Cross-field
rules compare parseable, nonblank values and report failures on the left
column. Numeric comparisons use decimals and text comparisons are lexical.
"""

import operator
import re
from collections.abc import Iterator
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

from .readers import read_file
from .report import Report, ValidationError
from .rules import CrossFieldRule, Rules, load_rules


_INTEGER = re.compile(r"[+-]?[0-9]+")
_NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)")
_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_COMPARISONS = {
    "less_or_equal": (operator.le, "<="),
    "less_than": (operator.lt, "<"),
    "equal": (operator.eq, "=="),
    "not_equal": (operator.ne, "!="),
}


def _is_date(value: str) -> bool:
    if not _DATE.fullmatch(value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def _is_email(value: str) -> bool:
    local, _, domain = value.partition("@")
    return bool(local and "." in domain and value.count("@") == 1) and not any(
        char.isspace() for char in value
    )


def _parse_date(value: str, pattern: str) -> datetime | None:
    if "%d" in pattern and "%Y" not in pattern:
        # Keep strptime's default year explicit for yearless days.
        value, pattern = f"1900 {value}", f"%Y {pattern}"
    try:
        return datetime.strptime(value, pattern)
    except ValueError:
        return None


def _comparison_value(value: str, rule: CrossFieldRule) -> str | Decimal | datetime | None:
    if rule.value_type == "number":
        return Decimal(value) if _NUMBER.fullmatch(value) else None
    if rule.value_type == "date":
        return _parse_date(value, rule.date_format)
    return value


def _cross_field_errors(
    cells: list[str],
    record: int,
    row: int,
    indexed_rules: list[tuple[CrossFieldRule, int, int]],
    reject_formulas: bool,
) -> Iterator[ValidationError]:
    for rule, left_index, right_index in indexed_rules:
        if max(left_index, right_index) >= len(cells):
            continue
        left, right = cells[left_index], cells[right_index]
        if not left.strip() or not right.strip():
            continue
        if reject_formulas and (left.startswith("=") or right.startswith("=")):
            continue
        left_value = _comparison_value(left, rule)
        right_value = _comparison_value(right, rule)
        if left_value is None or right_value is None:
            continue
        compare, symbol = _COMPARISONS[rule.rule]
        if not compare(left_value, right_value):
            yield ValidationError(
                record, row, rule.left, left_index + 1, f"cross_field:{rule.rule}", left,
                f"{rule.left} ({left}) must be {symbol} {rule.right} ({right})",
            )


_TYPE_CHECKS = {
    "integer": _INTEGER.fullmatch,
    "number": _NUMBER.fullmatch,
    "date": _is_date,
}


def _cell_errors(
    column: str,
    value: str,
    record: int,
    rules: Rules,
    seen: dict[str, dict[str, int]],
) -> Iterator[tuple[str, str]]:
    if not value.strip():
        if column in rules.required:
            yield "required", "Value is required."
        return

    type_name = rules.types.get(column)
    type_passed = type_name is None or _TYPE_CHECKS[type_name](value)
    if not type_passed:
        yield f"type:{type_name}", f"Expected a value of type {type_name}."

    minimum = rules.minimum.get(column)
    maximum = rules.maximum.get(column)
    if type_passed and (minimum is not None or maximum is not None) and _NUMBER.fullmatch(value):
        number = Decimal(value)
        if minimum is not None and number < minimum:
            yield "minimum", f"Value must be at least {minimum}."
        if maximum is not None and number > maximum:
            yield "maximum", f"Value must be at most {maximum}."

    if column in seen:
        first = seen[column].setdefault(value, record)
        if first != record:
            yield "unique", f"Value first appeared in record {first}."

    if column in rules.formats and not _is_email(value):
        yield "format:email", "Expected an email address."

    pattern = rules.date_formats.get(column)
    if pattern is not None and _parse_date(value, pattern) is None:
        yield "date_format", f"Expected a date matching {pattern}."


def validate(file: str | Path, rules_file: str | Path) -> Report:
    rules = load_rules(rules_file)
    report = Report(str(file), str(rules_file), records=0, errors=[])
    seen: dict[str, dict[str, int]] = {column: {} for column in rules.unique}

    reject_formulas = Path(file).suffix.lower() == ".xlsx"
    rows = read_file(file, max_rows=rules.max_rows, max_file_mb=rules.max_file_mb)
    try:
        first_row = next(rows, None)
        header_row, header = first_row if first_row is not None else (1, [])
        indexed_rules = []
        if first_row is not None:
            for rule in rules.cross_field:
                for column in (rule.left, rule.right):
                    if column not in header:
                        raise ValueError(f"cross_field references unknown column {column!r}")
                indexed_rules.append((rule, header.index(rule.left), header.index(rule.right)))
        if reject_formulas:
            for index, value in enumerate(header, start=1):
                if value.startswith("="):
                    report.errors.append(
                        ValidationError(
                            None, header_row, None, index, "formula_not_allowed", value,
                            "Formulas are not allowed.",
                        )
                    )
        for column in rules.required:
            if column not in header:
                report.errors.append(
                    ValidationError(
                        None, 1, column, None, "required_column", "",
                        "Required column is missing from the header.",
                    )
                )

        for record, (row, cells) in enumerate(rows, start=1):
            report.records = record
            if len(cells) != len(header):
                report.errors.append(
                    ValidationError(
                        record, row, None, None, "row_length", "",
                        f"Expected {len(header)} cells, found {len(cells)}.",
                    )
                )
            for index, (column, value) in enumerate(zip(header, cells), start=1):
                if reject_formulas and value.startswith("="):
                    report.errors.append(
                        ValidationError(
                            record, row, column, index, "formula_not_allowed", value,
                            "Formulas are not allowed.",
                        )
                    )
                    continue
                for rule, reason in _cell_errors(column, value, record, rules, seen):
                    report.errors.append(
                        ValidationError(record, row, column, index, rule, value, reason)
                    )
            report.errors.extend(_cross_field_errors(cells, record, row, indexed_rules, reject_formulas))
    finally:
        rows.close()

    return report
