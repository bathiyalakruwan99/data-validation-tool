import codecs
import csv
import json
from pathlib import Path

from cli import main
from datavalidator.report import Report, ValidationError


SAMPLES = Path(__file__).resolve().parents[1] / "samples"
COLUMNS = ["record", "row", "column", "column_index", "rule", "value", "reason"]


def test_csv_export_round_trips_with_formula_protection(tmp_path, capsys):
    values = ['=HYPERLINK("https://example.com","link")', "+1", "-2", "@x",
              "\ttab", "\rcarriage", "line\rbreak", "ordinary"]
    data = tmp_path / "input.csv"
    with data.open("w", encoding="utf-8", newline="") as source:
        writer = csv.writer(source)
        writer.writerow(["@amount"])
        writer.writerows([value] for value in values)
    rules = tmp_path / "rules.json"
    rules.write_text('{"types": {"@amount": "integer"}, "minimum": {"@amount": 2}}',
                     encoding="utf-8")
    report = tmp_path / "report.csv"

    assert main(["validate", str(data), "--rules", str(rules),
                 "--format", "csv", "--output", str(report)]) == 1
    assert capsys.readouterr() == ("", "")
    assert report.read_bytes().startswith(codecs.BOM_UTF8)
    with report.open(encoding="utf-8-sig", newline="") as source:
        header, *rows = csv.reader(source)
    assert header == COLUMNS
    assert [row[0] for row in rows] == [str(record) for record in range(1, 9)]
    assert [row[2] for row in rows] == ["'@amount"] * 8
    assert [row[5] for row in rows] == ["'" + value for value in values[:6]] + values[6:]


def test_csv_stdout_matches_file_bytes(tmp_path, capsysbinary):
    args = ["validate", str(SAMPLES / "orders-invalid.csv"),
            "--rules", str(SAMPLES / "rules.json"), "--format", "csv"]
    report = tmp_path / "report.csv"
    assert main([*args, "--output", str(report)]) == 1
    assert main(args) == 1
    output = capsysbinary.readouterr()
    assert output.err == b""
    assert output.out == report.read_bytes()


def test_report_formats_protect_every_field_only_in_csv():
    error = ValidationError(None, 1, "@column", None, "+rule", "=value", "-reason")
    report = Report("input.csv", "rules.json", 1, [error])
    assert list(csv.reader(report.to_csv().splitlines())) == [
        COLUMNS, ["", "1", "'@column", "", "'+rule", "'=value", "'-reason"]
    ]
    assert json.loads(report.to_json()) == {
        "file": "input.csv",
        "rules_file": "rules.json",
        "records": 1,
        "valid": False,
        "error_count": 1,
        "errors": [{
            "record": None, "row": 1, "column": "@column", "column_index": None,
            "rule": "+rule", "value": "=value", "reason": "-reason",
        }],
    }
