"""Validate CSV and XLSX inputs and write JSON or CSV reports.

With --expect, stdout shows expected-only and actual-only JSON lists.
The comparison uses record, row, column, and rule, counting duplicates
and ignoring order. --output can still save the full validation report.
"""

import argparse
import csv
import json
import sys
from collections import Counter
from pathlib import Path

from datavalidator.engine import validate
from datavalidator.report import Report


_ERROR_KEYS = ("record", "row", "column", "rule")
ErrorKey = tuple[int | None, int, str | None, str]


class ArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        self.exit(2, " ".join(message.splitlines()) + "\n")


def _expected_errors(path: Path) -> Counter[ErrorKey]:
    with path.open(encoding="utf-8") as source:
        try:
            entries = json.load(source)
        except RecursionError as exc:
            raise ValueError("invalid expected errors JSON") from exc
    if not isinstance(entries, list):
        raise ValueError("expected errors must be a JSON list")

    errors: Counter[ErrorKey] = Counter()
    for index, entry in enumerate(entries, start=1):
        if not isinstance(entry, dict) or not all(key in entry for key in _ERROR_KEYS):
            raise ValueError(f"expected error {index} must contain record, row, column, and rule")
        record, row, column, rule = (entry[key] for key in _ERROR_KEYS)
        if (
            (record is not None and type(record) is not int)
            or type(row) is not int
            or (column is not None and not isinstance(column, str))
            or not isinstance(rule, str)
        ):
            raise ValueError(f"invalid record, row, column, or rule in expected error {index}")
        errors[record, row, column, rule] += 1
    return errors


def _comparison(report: Report, path: Path) -> dict[str, list[dict]]:
    expected = _expected_errors(path)
    actual = Counter((error.record, error.row, error.column, error.rule) for error in report.errors)
    return {
        "expected-only": [dict(zip(_ERROR_KEYS, key)) for key in (expected - actual).elements()],
        "actual-only": [dict(zip(_ERROR_KEYS, key)) for key in (actual - expected).elements()],
    }


def main(argv: list[str] | None = None) -> int:
    parser = ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    command = commands.add_parser("validate")
    command.add_argument("file", help="CSV file or XLSX workbook (first worksheet only)")
    command.add_argument("--rules", required=True)
    command.add_argument("--format", choices=["json", "csv"], default="json")
    command.add_argument("--output", type=Path)
    command.add_argument("--expect", type=Path, help="compare against a JSON list of expected errors")
    args = parser.parse_args(argv)

    try:
        report = validate(args.file, args.rules)
        comparison = _comparison(report, args.expect) if args.expect is not None else None
        if comparison is None or args.output is not None:
            if args.format == "csv":
                result = report.to_csv()
                if args.output is None:
                    sys.stdout.buffer.write(result.encode("utf-8-sig"))
                else:
                    args.output.write_text(result, encoding="utf-8-sig", newline="")
            else:
                result = report.to_json() + "\n"
                if args.output is None:
                    sys.stdout.write(result)
                else:
                    args.output.write_text(result, encoding="utf-8", newline="\n")
        if comparison is not None:
            print(json.dumps(comparison, indent=2))
            return int(any(comparison.values()))
    except (OSError, ValueError, csv.Error) as exc:
        message = " ".join(str(exc).splitlines())
        print(f"error: {message}", file=sys.stderr)
        return 2

    return int(bool(report.errors))


if __name__ == "__main__":
    sys.exit(main())
