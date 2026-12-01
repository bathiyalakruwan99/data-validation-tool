import json
from pathlib import Path

import pytest

from datavalidator.engine import validate


SAMPLES = Path(__file__).resolve().parents[1] / "samples"


@pytest.fixture
def validate_csv(tmp_path):
    def run(csv_text, rules=None):
        data = tmp_path / "orders.csv"
        data.write_text(csv_text, encoding="utf-8", newline="\n")
        rules_file = SAMPLES / "rules.json"
        if rules is not None:
            rules_file = tmp_path / "rules.json"
            rules_file.write_text(json.dumps(rules), encoding="utf-8")
        return json.loads(validate(data, rules_file).to_json())

    return run


def test_invalid_sample():
    expected = json.loads((SAMPLES / "expected-errors.json").read_text(encoding="utf-8"))
    report = json.loads(
        validate(SAMPLES / "orders-invalid.csv", SAMPLES / "rules.json").to_json()
    )
    assert report["records"] == 4
    assert report["valid"] is False
    assert report["error_count"] == 4
    actual = [
        {key: error[key] for key in ("record", "row", "column", "rule")}
        for error in report["errors"]
    ]
    assert actual == expected


def test_valid_sample():
    report = validate(SAMPLES / "orders-valid.csv", SAMPLES / "rules.json")
    assert report.records == 2
    assert report.errors == []


def test_missing_email_header(validate_csv):
    report = validate_csv(
        "order_id,customer,quantity\nORD-001,Customer A,10\nORD-002,Customer B,5\n"
    )
    assert report["records"] == 2
    assert len(report["errors"]) == 1
    error = report["errors"][0]
    assert (error["record"], error["row"], error["column"], error["rule"]) == (
        None, 1, "email", "required_column"
    )


@pytest.mark.parametrize(
    ("value", "rule"), [("abc", "type:integer"), ("", "required"), ("   ", "required")]
)
def test_integer_and_required_rules(validate_csv, value, rule):
    report = validate_csv(f"order_id,customer,quantity,email\nA,Customer,{value},a@example.com\n")
    assert [(error["rule"], error["value"]) for error in report["errors"]] == [(rule, value)]


def test_leading_zeros_are_preserved_in_range_error(validate_csv):
    report = validate_csv("quantity\n007\n", {"types": {"quantity": "integer"}, "maximum": {"quantity": 6}})
    assert [(error["rule"], error["value"]) for error in report["errors"]] == [("maximum", "007")]


def test_first_duplicate_record_is_reported_for_each_later_occurrence(validate_csv):
    report = validate_csv("order_id\n007\n007\n007\n", {"unique": ["order_id"]})
    assert [(error["record"], error["rule"]) for error in report["errors"]] == [
        (2, "unique"), (3, "unique")
    ]
    assert all("record 1" in error["reason"] for error in report["errors"])


def test_ragged_rows_and_multiline_physical_rows(validate_csv):
    report = validate_csv('a,b\n"two\nlines",ok\nshort\nextra,cell,here\n', {})
    assert report["records"] == 3
    assert [(error["record"], error["row"], error["rule"]) for error in report["errors"]] == [
        (2, 4, "row_length"), (3, 5, "row_length")
    ]


@pytest.mark.parametrize("csv_text", ["", "\ufefforder_id,customer,quantity,email\n"])
def test_zero_records(validate_csv, csv_text):
    report = validate_csv(csv_text, {})
    assert report["valid"] is True
    assert report["records"] == 0


def test_decimal_dates_and_range_ordering(validate_csv):
    report = validate_csv(
        "total,day,other\n+.5,2024-02-29,-1\ninvalid,2023-02-29,2\n",
        {"types": {"total": "number", "day": "date"}, "minimum": {"total": 1, "other": 0}},
    )
    assert [(error["row"], error["column_index"], error["rule"]) for error in report["errors"]] == [
        (2, 1, "minimum"), (2, 3, "minimum"), (3, 1, "type:number"), (3, 2, "type:date")
    ]


def test_value_is_truncated_in_report(validate_csv):
    report = validate_csv(f"quantity\n{'x' * 110}\n", {"types": {"quantity": "integer"}})
    assert report["errors"][0]["value"] == "x" * 100
