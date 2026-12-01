"""Validate CSV and XLSX inputs and write JSON or CSV reports."""

import argparse
import csv
import sys
from pathlib import Path

from datavalidator.engine import validate


class ArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        self.exit(2, " ".join(message.splitlines()) + "\n")


def main(argv: list[str] | None = None) -> int:
    parser = ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    command = commands.add_parser("validate")
    command.add_argument("file", help="CSV file or XLSX workbook (first worksheet only)")
    command.add_argument("--rules", required=True)
    command.add_argument("--format", choices=["json", "csv"], default="json")
    command.add_argument("--output", type=Path)
    args = parser.parse_args(argv)

    try:
        report = validate(args.file, args.rules)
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
    except (OSError, ValueError, csv.Error) as exc:
        message = " ".join(str(exc).splitlines())
        print(f"error: {message}", file=sys.stderr)
        return 2

    return int(bool(report.errors))


if __name__ == "__main__":
    sys.exit(main())
