"""Generate samples/orders-invalid.xlsx and samples/orders-formula.xlsx.

Run python scripts/make_xlsx_samples.py to regenerate both workbooks.
"""

import csv
from datetime import datetime
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from openpyxl import Workbook
from openpyxl.xml.functions import tostring


SAMPLES = Path(__file__).resolve().parents[1] / "samples"
SAMPLE_TIMESTAMP = datetime(2000, 1, 1)


def write_sample(name: str, rows: list[list[str | int]]) -> None:
    workbook = Workbook()
    workbook.properties.created = SAMPLE_TIMESTAMP
    for row in rows:
        workbook.active.append(row)

    with BytesIO() as generated:
        workbook.save(generated)
        # Saving sets the modification time and the ZIP entry timestamps.
        workbook.properties.modified = SAMPLE_TIMESTAMP
        with ZipFile(generated) as source, ZipFile(SAMPLES / name, "w") as output:
            for member in source.infolist():
                if member.filename == "docProps/core.xml":
                    data = tostring(workbook.properties.to_tree())
                else:
                    data = source.read(member)
                entry = ZipInfo(member.filename)
                entry.create_system = 0
                output.writestr(entry, data, compress_type=ZIP_DEFLATED)


def main() -> None:
    with (SAMPLES / "orders-invalid.csv").open(encoding="utf-8-sig", newline="") as source:
        csv_rows = csv.reader(source)
        header = next(csv_rows)
        invalid_rows = [
            [order_id, customer, int(quantity), email]
            for order_id, customer, quantity, email in csv_rows
        ]
    write_sample("orders-invalid.xlsx", [header, *invalid_rows])
    write_sample(
        "orders-formula.xlsx",
        [
            header,
            ["ORD-001", "Customer A", 10, "a@example.com"],
            ["ORD-002", "Customer B", "=1+1", "b@example.com"],
        ],
    )


if __name__ == "__main__":
    main()
