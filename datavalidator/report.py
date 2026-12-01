"""Represent errors and serialize a sorted JSON validation report.

Column indices are one-based. A missing header or whole-row error has no
physical column index and sorts before errors with an index on the same row.
"""

import json
from dataclasses import asdict, dataclass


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
        object.__setattr__(self, "value", self.value[:100])


@dataclass
class Report:
    file: str
    rules_file: str
    records: int
    errors: list[ValidationError]

    def to_json(self) -> str:
        errors = sorted(
            self.errors, key=lambda error: (error.row, error.column_index or 0, error.rule)
        )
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
