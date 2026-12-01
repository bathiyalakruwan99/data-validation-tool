"""Read CSV or the first worksheet of an XLSX file, preserving physical row numbers."""

import csv
from collections.abc import Iterator
from datetime import date, datetime, time
from pathlib import Path
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException


def read_file(path: str | Path) -> Iterator[tuple[int, list[str]]]:
    suffix = Path(path).suffix.lower()
    if suffix == ".csv":
        yield from read_csv(path)
    elif suffix == ".xlsx":
        yield from read_xlsx(path)
    else:
        raise ValueError(f"Unsupported input extension: {suffix or '(none)'}. Expected .csv or .xlsx.")


def read_csv(path: str | Path) -> Iterator[tuple[int, list[str]]]:
    with open(path, encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source, strict=True)
        row = 1
        for cells in reader:
            yield row, cells
            row = reader.line_num + 1


def _xlsx_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, datetime) and value.time() == time():
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


def read_xlsx(path: str | Path) -> Iterator[tuple[int, list[str]]]:
    """Read only the first worksheet and retain formulas as text."""
    try:
        with open(path, "rb") as source:
            workbook = load_workbook(source, read_only=True, data_only=False)
            try:
                if not workbook.worksheets:
                    raise ValueError("XLSX file has no worksheets.")
                last_row = 0
                for row, values in enumerate(workbook.worksheets[0].values, start=1):
                    cells = [_xlsx_text(value) for value in values]
                    if any(cells):
                        for empty_row in range(last_row + 1, row):
                            yield empty_row, [""] * len(cells)
                        yield row, cells
                        last_row = row
            finally:
                workbook.close()
    except (BadZipFile, InvalidFileException, KeyError, ParseError) as exc:
        raise ValueError(f"Invalid XLSX file: {exc}") from exc
