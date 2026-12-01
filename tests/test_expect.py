import json
from pathlib import Path

import pytest

from cli import main


SAMPLES = Path(__file__).resolve().parents[1] / "samples"
EXPECTED = SAMPLES / "expected-errors.json"


def run_expect(path, *options):
    return main(["validate", str(SAMPLES / "orders-invalid.csv"),
                 "--rules", str(SAMPLES / "rules.json"), "--expect", str(path), *options])


def test_expected_errors_match(capsys):
    assert run_expect(EXPECTED) == 0
    output = capsys.readouterr()
    assert output.err == ""
    assert json.loads(output.out) == {"expected-only": [], "actual-only": []}


def test_mismatch_reports_both_lists(tmp_path, capsys):
    expected = json.loads(EXPECTED.read_text(encoding="utf-8"))
    actual_only = expected.pop()
    expected_only = {**actual_only, "rule": "required"}
    path = tmp_path / "expected.json"
    path.write_text(json.dumps([*expected, expected_only]), encoding="utf-8")
    assert run_expect(path) == 1
    output = capsys.readouterr()
    assert output.err == ""
    assert json.loads(output.out) == {"expected-only": [expected_only], "actual-only": [actual_only]}


def test_expect_ignores_order_and_metadata_but_counts_duplicates(tmp_path, capsys):
    expected = json.loads(EXPECTED.read_text(encoding="utf-8"))
    path = tmp_path / "expected.json"
    reordered = [{**error, "reason": "ignored"} for error in reversed(expected)]
    path.write_text(json.dumps(reordered), encoding="utf-8")
    assert run_expect(path) == 0
    assert json.loads(capsys.readouterr().out) == {"expected-only": [], "actual-only": []}

    path.write_text(json.dumps([*reordered, expected[0]]), encoding="utf-8")
    assert run_expect(path) == 1
    assert json.loads(capsys.readouterr().out) == {"expected-only": [expected[0]], "actual-only": []}


@pytest.mark.parametrize("content", [None, "[", "{}", '[{"record": 1}]'])
def test_expected_input_errors(tmp_path, capsys, content):
    path = tmp_path / "expected.json"
    if content is not None:
        path.write_text(content, encoding="utf-8")
    assert run_expect(path) == 2
    output = capsys.readouterr()
    assert output.out == ""
    assert output.err.startswith("error:")


def test_expect_can_also_save_report(tmp_path, capsys):
    report = tmp_path / "report.json"
    assert run_expect(EXPECTED, "--output", str(report)) == 0
    assert json.loads(capsys.readouterr().out) == {"expected-only": [], "actual-only": []}
    assert json.loads(report.read_text(encoding="utf-8"))["error_count"] == 4
