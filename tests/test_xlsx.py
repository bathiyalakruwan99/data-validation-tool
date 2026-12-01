import json
from datetime import date, datetime
from pathlib import Path

import pytest
from openpyxl import Workbook

from cli import main
from datavalidator.engine import validate
from datavalidator.readers import _xlsx_text, read_file


SAMPLES = Path(__file__).resolve().parents[1] / "samples"
RULES = SAMPLES / "rules.json"


def test_xlsx_invalid_sample_matches_csv():
    csv_report = validate(SAMPLES / "orders-invalid.csv", RULES)
    xlsx_report = validate(SAMPLES / "orders-invalid.xlsx", RULES)
    assert xlsx_report.records == csv_report.records == 4
    assert {
        (error.record, error.row, error.column, error.rule) for error in xlsx_report.errors
    } == {
        (error.record, error.row, error.column, error.rule) for error in csv_report.errors
    }


def test_formula_cell_short_circuits_other_rules():
    report = validate(SAMPLES / "orders-formula.xlsx", RULES)
    assert report.records == 2
    assert [
        (error.record, error.row, error.column, error.rule, error.value)
        for error in report.errors
    ] == [(2, 3, "quantity", "formula_not_allowed", "=1+1")]


def test_xlsx_values_and_physical_rows(tmp_path):
    path = tmp_path / "cells.XLSX"
    workbook = Workbook(iso_dates=True)
    workbook.active.append(["text", "int", "float", "true", "false", "date", "midnight", "datetime"])
    workbook.active.append([])
    workbook.active.append(
        ["007", 10.0, 4.5, True, False, date(2024, 2, 29),
         datetime(2024, 2, 29), datetime(2024, 2, 29, 15, 4, 5)]
    )
    workbook.active["A5"].number_format = "@"
    workbook.create_sheet().append(["Ignored"])
    workbook.save(path)

    assert list(read_file(path)) == [
        (1, ["text", "int", "float", "true", "false", "date", "midnight", "datetime"]),
        (2, [""] * 8),
        (3, ["007", "10", "4.5", "true", "false", "2024-02-29",
             "2024-02-29", "2024-02-29T15:04:05"]),
    ]


def test_integral_float_conversion():
    # openpyxl can serialize 10.0 as an integer when creating a workbook.
    assert _xlsx_text(10.0) == "10"


@pytest.mark.parametrize("suffix", [".csv", ".xlsx"])
def test_blanks_run_only_the_required_check(tmp_path, suffix):
    data = tmp_path / f"blanks{suffix}"
    rules = tmp_path / "rules.json"
    rules.write_text(
        json.dumps({
            "required": ["required"],
            "types": {"optional": "integer", "required": "integer"},
            "minimum": {"optional": 1},
            "formats": {"email": "email"},
            "unique": ["optional", "email"],
        }),
        encoding="utf-8",
    )
    rows = [
        ["id", "optional", "required", "email"],
        ["first", "", "", ""],
        ["second", "", "1", ""],
        ["third", "  ", "   ", "  "],
    ]
    if suffix == ".xlsx":
        workbook = Workbook()
        for row in rows:
            workbook.active.append(row)
        workbook.save(data)
    else:
        data.write_text("\n".join(",".join(row) for row in rows), encoding="utf-8")

    report = validate(data, rules)
    assert [
        (error.row, error.column, error.rule, error.value) for error in report.errors
    ] == [(2, "required", "required", ""), (4, "required", "required", "   ")]


@pytest.mark.parametrize(
    ("name", "message"),
    [("orders.txt", "Unsupported input extension"), ("broken.xlsx", "Invalid XLSX file")],
)
def test_input_error(tmp_path, capsys, name, message):
    path = tmp_path / name
    path.write_text("not a workbook", encoding="utf-8")
    assert main(["validate", str(path), "--rules", str(RULES)]) == 2
    output = capsys.readouterr()
    assert output.out == ""
    assert message in output.err
    assert len(output.err.splitlines()) == 1
