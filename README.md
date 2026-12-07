# data-validation-tool

A command-line tool that validates CSV and XLSX files against a JSON rules file and reports where each problem occurs.
A missing column is reported on the header row. A row with the wrong number of cells is reported without a column.

## Why

Spreadsheets that feed imports or reports can have missing columns, blank required cells, duplicate keys, wrong types,
dates in the wrong format, and fields that contradict each other. This tool checks those rules in one pass, writes a
machine-readable report, and returns an exit code that scripts and build pipelines can act on. The error fields include
the record (1-based data row), physical row (header is row 1), column, column index, rule, value, and reason.

## Quick start

Requires Node.js 22.13 or newer. `fflate` 0.8.3 unzips XLSX files for the XML reader in `src/xml.ts`.
`decimal.js` 10.6.0 handles exact money arithmetic.

```text
npm ci
npm test          # build + unit tests
npm run parity    # compare with the Python v1 golden files
```

## Status

| Part | Status | Proof |
|---|---|---|
| CSV/XLSX validation and JSON/CSV reports | Implemented | 57 ported tests and [18 parity cases](parity/cases.json) |
| Invoice money rules M1-M7 | Implemented | [Rule spec](docs/money-rules.md) and [money tests](test/money.test.ts) |
| Reconcile | Implemented | [Expected report](samples/reconcile/expected.json) and [tests](test/reconcile.test.ts) |

Version 1 was Python (tag `v1-python`). Before the port, `parity/generate_golden.py` recorded the Python CLI's exit
code, stdout, stderr, and output files for 18 cases. The TypeScript CLI passes all 18 under the comparison rules in
`parity/cases.json`.

## Screenshots

![Invoice validation CSV report showing money rule errors](docs/screenshots/invoice-validation.png)

`node dist/src/cli.js validate samples/invoices/invalid.csv --rules samples/invoices/rules.json --format csv`
shows money rule errors with actual cell values and expected values in the reasons.

![Reconciliation report showing duplicate and missing order IDs](docs/screenshots/reconcile.png)

`node dist/src/cli.js reconcile samples/reconcile/orders.csv samples/reconcile/invoices.csv --key order_id`
shows two duplicate keys and one key missing from each side.

## Example

```text
node dist/src/cli.js validate samples/orders-invalid.csv --rules samples/rules.json
```

Money rules and reconciliation (run `npm run build` first):

```text
node dist/src/cli.js validate samples/invoices/invalid.csv --rules samples/invoices/rules.json
node dist/src/cli.js reconcile samples/reconcile/orders.csv samples/reconcile/invoices.csv --key order_id
```

Add `--expect samples/invoices/expected-errors.json` to the invoice command to check the reported errors.
Money uses `decimal.js` for exact arithmetic. Tests cover `0.1 + 0.2` and rounding `1.005`.

The orders validation example exits with status 1 and reports four errors:

- row 3, `customer`: `required` (blank cell)
- row 4, `quantity`: `minimum` (value -2 must be at least 1)
- row 5, `order_id`: `unique` (first appeared in record 1)
- row 5, `email`: `format:email` (invalid-email)

The XLSX version, `samples/orders-invalid.xlsx`, gives the same four errors. Running `samples/shipments.csv` with
`samples/shipments-rules.json` reports:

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
| `required` | Column names. A missing header gives `required_column` on row 1. A blank cell gives `required`. |
| `unique` | Column names. Each later duplicate is flagged with the record where the value first appeared. |
| `types` | Per-column `integer`, `number`, or `date`; failure is reported as `type:<name>`. |
| `minimum`, `maximum` | Numeric bounds, checked only after the type check passes. |
| `formats` | Per-column `email`; failure is reported as `format:email`. |
| `date_formats` | Per-column strptime patterns built from `%Y %m %d %H %M %S`; failure is reported as `date_format`. |
| `cross_field` | Compares two named columns. Errors use `cross_field:<rule>` on the left column. |
| `limits` | `max_rows` (default 200000 data rows) and `max_file_mb` (default 50 MiB on disk, checked before opening). |

Cross-field comparisons use `number`, `date`, or `text` with `less_or_equal`, `less_than`, `equal`, or `not_equal`.
Unknown rule keys are a configuration error and exit with status 2. Blank optional cells skip the per-column checks.

## Reports and exit codes

The default report is JSON with `file`, `rules_file`, `records` (data rows read), `valid`, `error_count`, and `errors`.
Each error carries `record`, `row`, `column`, `column_index`, `rule`, `value`, and `reason`. `--format csv` writes those
error fields as CSV rows in UTF-8 with a BOM. `--output report.csv` saves the report to a file. Reports go to stdout by
default.

The CLI exits 0 for a valid file, 1 for invalid records, and 2 for input or configuration errors such as a missing file,
malformed CSV, or invalid rules. With `--expect samples/expected-errors.json`, the tool compares the actual and expected
errors on `(record, row, column, rule)`, prints `expected-only` and `actual-only` lists, and exits 0 only on an exact
match. The tool checks its own samples this way.

## Safety

CSV values and XLSX text cells keep leading zeros ("007"). Numeric XLSX cells use their stored value, so padding that
comes only from a number format (a cell showing "007" that stores 7) is lost. The reader uses the first XLSX worksheet.
A formula cell is reported as `formula_not_allowed` with the formula text and skips the other checks for that cell.

CSV report export protects against spreadsheet formula injection by adding a leading `'` to fields starting with `=`,
`+`, `-`, `@`, a tab, or a carriage return. This also means a plain negative number is written as `'-2`.

## Tests

```text
npm test
npm run parity
```

All 69 tests (57 ported one to one from the Python v1 and 12 for money rules and reconciliation) and 18 parity cases
passed locally on 2026-12-04. The checked-in XLSX samples were generated by `scripts/make_xlsx_samples.py` in the Python
v1 (tag `v1-python`).

[CI](.github/workflows/tests.yml) uses Node 22 to run the type check, unit tests, parity check, and `--expect` checks
for the orders and invoice samples.

## Limitations

- XLSX input reads the first worksheet only.
- No database or cloud sources; input is CSV or XLSX files.
- The email check is pragmatic (one `@`, a local part, a domain with a dot, no whitespace), not RFC-complete.
- No GUI; this is a command-line tool.
- Date patterns are limited to the `%Y %m %d %H %M %S` allow-list.

## Licence

MIT — see [LICENSE](LICENSE).

## My role and AI assistance

I defined what the tool needed to check, including the invoice rules and reconciliation edge cases.
I specified the expected outputs and tests, including what the TypeScript port had to match from Python v1.
Claude Code and Codex CLI wrote much of the code, tests, and documentation with me.
I reviewed every change and re-ran its tests before accepting it.

## Learning guide

[LEARNING.md](LEARNING.md) explains the Python v1 source files, functions, business rules, and tests.

[INTERVIEW_GUIDE.md](INTERVIEW_GUIDE.md) covers the TypeScript tool's design, edge cases, and tests.
