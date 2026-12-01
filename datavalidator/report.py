"""Represent errors and serialize sorted JSON and CSV validation reports.

Column indices are one-based. A missing header or whole-row error has no
physical column index and sorts before errors with an index on the same row.
"""

import csv
import json
from dataclasses import asdict, dataclass, fields
from io import StringIO


@dataclass(frozen=True)
class ValidationError:
    record: int | None
    row: int
    column: str | None
    column_index: int | None
    rule: str
    value: str
    reason: str

    def __post_init__(self) -> None:
        if self.rule != "formula_not_allowed":
            object.__setattr__(self, "value", self.value[:100])


_CSV_COLUMNS = [field.name for field in fields(ValidationError)]


def _csv_field(value: str | int | None) -> str:
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(("=", "+", "-", "@", "\t", "\r")) else text


@dataclass
class Report:
    file: str
    rules_file: str
    records: int
    errors: list[ValidationError]

    def _sorted_errors(self) -> list[ValidationError]:
        return sorted(
            self.errors, key=lambda error: (error.row, error.column_index or 0, error.rule)
        )

    def to_json(self) -> str:
        errors = self._sorted_errors()
        return json.dumps(
            {
                "file": self.file,
                "rules_file": self.rules_file,
                "records": self.records,
                "valid": not errors,
                "error_count": len(errors),
                "errors": [asdict(error) for error in errors],
            },
            indent=2,
        )

    def to_csv(self) -> str:
        with StringIO(newline="") as output:
            writer = csv.writer(output)
            writer.writerow(_CSV_COLUMNS)
            for error in self._sorted_errors():
                writer.writerow(_csv_field(value) for value in asdict(error).values())
            return output.getvalue()
