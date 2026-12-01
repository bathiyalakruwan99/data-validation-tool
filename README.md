# data-validation-tool

A command-line tool that validates CSV and XLSX files against a JSON rules file and reports every problem with the row and column it came from (a missing column is reported on the header row; a row with the wrong number of cells is reported for the row, with no column).

## Why

Spreadsheets that feed imports or reports fail in predictable ways: missing columns, blank required cells, duplicate keys, values of the wrong type, dates that do not match the agreed pattern, and fields that contradict each other. This tool checks such rules in one pass, writes a machine-readable report, and exits with a status code that scripts and build pipelines can act on. Every error names the record (1-based data row), the physical row (header is row 1), the column, the column index, the rule, the value, and a reason, so a reviewer can find the cell without opening the file.

## Quick start

Requires Python 3.11 or newer. The only runtime dependency is openpyxl 3.1.5, which is used for XLSX reading.

```text
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
pytest
```

On Windows, if the shared pytest temp folder is locked, run `pytest --basetemp .pytest-tmp`.

## Example

```text
python cli.py validate samples/orders-invalid.csv --rules samples/rules.json
```

This exits with status 1 and reports four errors:

- row 3, `customer`: `required` (blank cell)
- row 4, `quantity`: `minimum` (value -2 must be at least 1)
- row 5, `order_id`: `unique` (first appeared in record 1)
- row 5, `email`: `format:email` (invalid-email)

The XLSX version of the same data, `samples/orders-invalid.xlsx`, gives the same four errors. Running `samples/shipments.csv` with `samples/shipments-rules.json` reports:

- row 3, `ship_date`: `cross_field:less_or_equal` — "ship_date (2026-01-05) must be <= delivery_date (2026-01-03)"
- row 4, `ship_date`: `date_format` (value "2026-13-01")
- row 5, `weight_kg`: `cross_field:less_or_equal` — "weight_kg (12) must be <= declared_kg (10)"

## Rules file

The rules file is a JSON object. `samples/rules.json`:

```json
{"required": ["order_id","customer","quantity","email"], "unique": ["order_id"],
 "duplicate_policy": "subsequent", "types": {"quantity": "integer"}, "minimum": {"quantity": 1},
 "formats": {"email": "email"}}
```

| Key | Behaviour |
| --- | --- |
| `required` | Column names. A missing header gives one `required_column` error on row 1; a blank cell gives `required`. |
| `unique` | Column names. The first occurrence is valid; each later duplicate is flagged with the record where the value first appeared. |
| `types` | Per-column `integer`, `number`, or `date`; failure is reported as `type:<name>`. |
| `minimum`, `maximum` | Numeric bounds, checked only after the type check passes. |
| `formats` | Per-column `email`; failure is reported as `format:email`. |
| `date_formats` | Per-column strptime patterns built from `%Y %m %d %H %M %S`; failure is reported as `date_format`. |
| `cross_field` | Compares two named columns as `number`, `date`, or `text`, using `less_or_equal`, `less_than`, `equal`, or `not_equal`; failure is reported as `cross_field:<rule>` on the left column. |
| `limits` | `max_rows` (default 200000 data rows) and `max_file_mb` (default 50 MiB; file size is checked before opening, XLSX measured on disk). |

Unknown rule keys are a configuration error and exit with status 2. Blank optional cells skip all checks except `required`.

## Reports and exit codes

The default report is JSON with `file`, `rules_file`, `records` (data rows read), `valid`, `error_count`, and `errors`. Each error carries `record`, `row`, `column`, `column_index`, `rule`, `value`, and `reason`. `--format csv` writes the same fields as CSV rows (written as UTF-8 with a BOM); with `--output report.csv` the report goes to a file, without it the CSV goes to stdout.

Exit codes: 0 when the file is valid, 1 when there are invalid records, 2 for an input or configuration error (missing file, malformed CSV, invalid rules). With `--expect samples/expected-errors.json`, the tool compares the actual errors with the expected list on `(record, row, column, rule)`, prints `expected-only` and `actual-only` lists, and exits 0 only on an exact match. The tool checks its own samples this way.

## Safety

CSV values and XLSX text cells are read as text, so leading zeros are kept ("007"). Numeric XLSX cells are converted from their stored value, so padding that comes only from a number format (a cell showing "007" that stores 7) is lost. XLSX files use the first worksheet only, and formulas are never evaluated: a cell starting with `=` is reported as `formula_not_allowed` with the formula text, and the other checks are skipped for that cell.

CSV report export protects against spreadsheet formula injection: any field starting with `=`, `+`, `-`, `@`, a tab, or a carriage return gets a leading `'`. The trade-off is that a plain negative number is written as `'-2`.

## Tests

```text
pytest
```

57 tests (last run 2026-12-01: 57 passed) with pytest 9.2.0. The XLSX samples used by the tests are checked in; `python scripts/make_xlsx_samples.py` regenerates `samples/orders-invalid.xlsx` and `samples/orders-formula.xlsx` deterministically.

CI: `.github/workflows/tests.yml` runs the tests and the `--expect` self-check on Python 3.11 and 3.14 First run 2026-12-01: passed on both versions (57 tests each).

## Limitations

- XLSX input reads the first worksheet only.
- No database or cloud sources; input is CSV or XLSX files.
- The email check is pragmatic (one `@`, a local part, a domain with a dot, no whitespace), not RFC-complete.
- No GUI; this is a command-line tool.
- Date patterns are limited to the `%Y %m %d %H %M %S` allow-list.

## Licence

MIT — see LICENSE.

## Learning guide

[LEARNING.md](LEARNING.md) explains every source file, function, business rule and test for a reader new to Python.
