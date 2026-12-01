"""Read strict UTF-8 CSV, allowing a BOM and preserving the physical start row."""

import csv
from collections.abc import Iterator
from pathlib import Path


def read_csv(path: str | Path) -> Iterator[tuple[int, list[str]]]:
    with open(path, encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source, strict=True)
        row = 1
        for cells in reader:
            yield row, cells
            row = reader.line_num + 1
