import json

import pytest

from cli import main


@pytest.fixture
def run_limited(tmp_path):
    def run(data, limits):
        source = tmp_path / "input.csv"
        source.write_bytes(data)
        rules = tmp_path / "rules.json"
        rules.write_text(json.dumps({"limits": limits}), encoding="utf-8")
        return main(["validate", str(source), "--rules", str(rules)])

    return run


def test_row_limit_stops_before_later_malformed_row(run_limited, capsys):
    assert run_limited(b'header\nfirst\nsecond\n"unterminated', {"max_rows": 1}) == 2
    output = capsys.readouterr()
    assert output.out == ""
    assert "max_rows (1 data rows)" in output.err


def test_file_size_checked_before_csv_parsing(run_limited, capsys):
    assert run_limited(b'header\n"unterminated', {"max_file_mb": 0.000001}) == 2
    output = capsys.readouterr()
    assert output.out == ""
    assert "max_file_mb" in output.err


def test_exact_limits_pass_and_multiline_record_counts_once(run_limited, capsys):
    data = b'header\n"first\ncontinued"\n'
    assert run_limited(data, {"max_rows": 1, "max_file_mb": len(data) / 1024**2}) == 0
    assert json.loads(capsys.readouterr().out)["records"] == 1


@pytest.mark.parametrize("limits", [{"max_rows": 1.0}, {"max_rows": -1}, {"max_file_mb": True}])
def test_invalid_limits_are_configuration_errors(run_limited, capsys, limits):
    assert run_limited(b"header\n", limits) == 2
    output = capsys.readouterr()
    assert output.out == ""
    assert f"limits.{next(iter(limits))}" in output.err
