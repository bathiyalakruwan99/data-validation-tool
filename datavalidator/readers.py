"""Stream CSV or the first XLSX worksheet with physical row numbers and size limits."""

import csv
from collections.abc import Iterator
from datetime import date, datetime, time
from decimal import Decimal
from pathlib import Path
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from .rules import DEFAULT_MAX_FILE_MB, DEFAULT_MAX_ROWS


def read_file(
    path: str | Path,
    *,
    max_rows: int = DEFAULT_MAX_ROWS,
    max_file_mb: Decimal = DEFAULT_MAX_FILE_MB,
) -> Iterator[tuple[int, list[str]]]:
    """Check file size in MiB before opening and count data rows after the header."""
    path = Path(path)
    suffix = path.suffix.lower()
    if suffix == ".csv":
        reader = read_csv
    elif suffix == ".xlsx":
        reader = read_xlsx
    else:
        raise ValueError(f"Unsupported input extension: {suffix or '(none)'}. Expected .csv or .xlsx.")

    if Decimal(path.stat().st_size) / (1024 * 1024) > max_file_mb:
        raise ValueError(f"Input file exceeds max_file_mb ({max_file_mb} MiB).")

    rows = reader(path)
    try:
        for index_after_header, row in enumerate(rows):
            if index_after_header > max_rows:
                raise ValueError(f"Input exceeds max_rows ({max_rows} data rows).")
            yield row
    finally:
        rows.close()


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
                last_nonblank_row = 0
                for row, values in enumerate(workbook.worksheets[0].values, start=1):
                    cells = [_xlsx_text(value) for value in values]
                    # Wait for a nonblank row before filling gaps so trailing blanks are skipped.
                    if not any(cells):
                        continue
                    for empty_row in range(last_nonblank_row + 1, row):
                        yield empty_row, [""] * len(cells)
                    yield row, cells
                    last_nonblank_row = row
            finally:
                workbook.close()
    except (BadZipFile, InvalidFileException, KeyError, ParseError) as exc:
        raise ValueError(f"Invalid XLSX file: {exc}") from exc
