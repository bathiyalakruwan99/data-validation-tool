import json
from pathlib import Path
import subprocess
import sys

import pytest


ROOT = Path(__file__).resolve().parents[1]
RULES = "samples/rules.json"


def run_cli(file, rules=RULES, *options):
    return subprocess.run(
        [sys.executable, "cli.py", "validate", file, "--rules", rules, *options],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.mark.parametrize(("name", "status", "count"), [("valid", 0, 0), ("invalid", 1, 4)])
def test_sample_exit_codes(name, status, count):
    file = f"samples/orders-{name}.csv"
    result = run_cli(file)
    assert result.returncode == status
    assert result.stderr == ""
    report = json.loads(result.stdout)
    assert report["file"] == file
    assert report["rules_file"] == RULES
    assert report["valid"] == (status == 0)
    assert report["error_count"] == count


def assert_input_error(result):
    assert result.returncode == 2
    assert result.stdout == ""
    assert len(result.stderr.splitlines()) == 1


def test_missing_file(tmp_path):
    assert_input_error(run_cli(tmp_path / "missing.csv"))


def test_malformed_csv(tmp_path):
    data = tmp_path / "malformed.csv"
    data.write_text('order_id\n"unfinished', encoding="utf-8")
    assert_input_error(run_cli(data))


@pytest.mark.parametrize(
    "rules_text", ["{", '{"unknown": []}', '{"types": {"quantity": "float"}}',
                   '{"formats": {"email": "website"}}']
)
def test_invalid_rules(tmp_path, rules_text):
    rules = tmp_path / "rules.json"
    rules.write_text(rules_text, encoding="utf-8")
    assert_input_error(run_cli("samples/orders-valid.csv", rules))


def test_output_file(tmp_path):
    output = tmp_path / "report.json"
    result = run_cli("samples/orders-invalid.csv", RULES, "--format", "json", "--output", output)
    assert result.returncode == 1
    assert result.stdout == result.stderr == ""
    assert json.loads(output.read_text(encoding="utf-8"))["error_count"] == 4
