import json
from pathlib import Path

import pytest

from cli import main


SAMPLES = Path(__file__).resolve().parents[1] / "samples"


def test_shipments_sample(capsys):
    assert main(["validate", str(SAMPLES / "shipments.csv"),
                 "--rules", str(SAMPLES / "shipments-rules.json")]) == 1
    output = capsys.readouterr()
    assert output.err == ""
    report = json.loads(output.out)
    assert report["records"] == 4
    assert report["error_count"] == 3
    assert [
        (error["record"], error["row"], error["column"], error["column_index"], error["rule"])
        for error in report["errors"]
    ] == [
        (2, 3, "ship_date", 2, "cross_field:less_or_equal"),
        (3, 4, "ship_date", 2, "date_format"),
        (4, 5, "weight_kg", 4, "cross_field:less_or_equal"),
    ]
    assert report["errors"][0]["reason"] == (
        "ship_date (2026-01-05) must be <= delivery_date (2026-01-03)"
    )


@pytest.fixture
def run_csv(tmp_path):
    def run(data, config):
        source = tmp_path / "input.csv"
        source.write_text(data, encoding="utf-8")
        rules = tmp_path / "rules.json"
        rules.write_text(json.dumps(config), encoding="utf-8")
        return main(["validate", str(source), "--rules", str(rules)])

    return run


@pytest.mark.parametrize(("rule", "kind", "value", "exit_code"), [
    ("less_or_equal", "number", "10", 0),
    ("less_than", "number", "10", 1),
    ("equal", "text", "same", 0),
    ("not_equal", "text", "same", 1),
])
def test_equal_value_boundary(run_csv, capsys, rule, kind, value, exit_code):
    assert run_csv(f"left,right\n{value},{value}\n", {
        "cross_field": [{"rule": rule, "left": "left", "right": "right", "as": kind}],
    }) == exit_code
    errors = json.loads(capsys.readouterr().out)["errors"]
    assert [error["rule"] for error in errors] == ([f"cross_field:{rule}"] if exit_code else [])


def test_custom_date_pattern_and_optional_blank(run_csv, capsys):
    pattern = "%d/%m/%Y %H:%M:%S"
    assert run_csv("start,end\n31/01/2026 12:00:00,01/02/2026 11:00:00\n, \n", {
        "date_formats": {"start": pattern, "end": pattern},
        "cross_field": [{"rule": "less_than", "left": "start", "right": "end",
                         "as": "date", "date_format": pattern}],
    }) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["records"] == 2
    assert report["errors"] == []


@pytest.mark.parametrize("config", [
    {"date_formats": {"day": "%Y-%j"}},
    {"cross_field": [{"rule": "equal", "left": "day", "right": "day",
                      "as": "date", "date_format": "%Y-%j"}]},
])
def test_disallowed_date_directive(run_csv, capsys, config):
    assert run_csv("day\n2026-001\n", config) == 2
    output = capsys.readouterr()
    assert output.out == ""
    assert "%j" in output.err


@pytest.mark.parametrize(("source", "exit_code"), [("known\n", 2), ("", 0)])
def test_unknown_cross_column_only_when_header_exists(run_csv, capsys, source, exit_code):
    assert run_csv(source, {"cross_field": [
        {"rule": "equal", "left": "known", "right": "missing", "as": "text"},
    ]}) == exit_code
    output = capsys.readouterr()
    if exit_code == 2:
        assert output.out == ""
        assert "unknown column 'missing'" in output.err
    else:
        assert output.err == ""
        assert json.loads(output.out)["errors"] == []
