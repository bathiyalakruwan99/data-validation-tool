"""Apply column rules to CSV and XLSX string values.

Missing required headers are reported once on row 1. Blank cells skip
all checks except required. Integers allow an optional sign and ASCII digits.
Numbers use signed decimal notation, and dates use ISO YYYY-MM-DD.
Bounds apply to parseable numbers after any configured type check passes.
Uniqueness compares exact strings and reports each occurrence after the
first. Email requires one @, a local part, a domain with a dot, and no
whitespace. Ragged rows report a length error and still check present cells.
"""

import re
from collections.abc import Iterator
from datetime import date
from decimal import Decimal
from pathlib import Path

from .readers import read_file
from .report import Report, ValidationError
from .rules import Rules, load_rules


_INTEGER = re.compile(r"[+-]?[0-9]+")
_NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)")
_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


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


def validate(file: str | Path, rules_file: str | Path) -> Report:
    rules = load_rules(rules_file)
    report = Report(str(file), str(rules_file), records=0, errors=[])
    seen: dict[str, dict[str, int]] = {column: {} for column in rules.unique}

    reject_formulas = Path(file).suffix.lower() == ".xlsx"
    rows = read_file(file)
    try:
        header_row, header = next(rows, (1, []))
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
    finally:
        rows.close()

    return report
