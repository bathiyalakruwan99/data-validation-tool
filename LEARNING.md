# Learning guide: data-validation-tool

> **Version note (2026-12-04):** this guide was written for the Python v1, kept at tag `v1-python`. The code is now TypeScript (`src/`, `test/`). The business rules below still hold (the port matches the Python v1 golden files), but the file and function names are those of the Python version. A TypeScript rewrite of this guide is planned.

> How this guide was made: drafted with AI assistance from the code as of 2026-12-01, then checked by script (every `file:line` exists and is in range; every function and test named exists). If code and guide disagree, the code wins. Run the commands yourself while reading.

Spreadsheets sent to data imports often break because of missing headers, blank required cells, duplicate IDs, wrong types, bad dates, or values that contradict another column. This command-line tool reads a CSV or XLSX file against a JSON rules file in one streaming pass and reports every problem with its exact record number, physical row, column, and reason. It outputs machine-readable JSON or CSV reports and returns standard exit codes (`0`, `1`, or `2`) so scripts and CI pipelines can pass or fail automatically.

## How it works

1. **Parse CLI arguments**: `main` (`cli.py:62`) parses `validate <file> --rules <rules> [--format json|csv] [--output <path>] [--expect <path>]` using `ArgumentParser` (`cli.py:23`).
2. **Load and check rules**: `validate` (`datavalidator/engine.py:146`) calls `load_rules` (`datavalidator/rules.py:138`), which parses the JSON rules file with `Decimal` and `_JsonIntegerToken`, rejects unknown keys or bad values, and returns a frozen `Rules` object.
3. **Stream rows with size and row limits**: `validate` calls `read_file` (`datavalidator/readers.py:17`), which checks the `.csv`/`.xlsx` extension, checks `max_file_mb` before opening the file, dispatches to `read_csv` (`datavalidator/readers.py:46`) or `read_xlsx` (`datavalidator/readers.py:69`), and enforces `max_rows` as rows yield.
4. **Validate the header row**: `validate` pulls the first yielded row with `next(rows, None)` (`datavalidator/engine.py:154`), verifies that every `cross_field` column exists in the header (`datavalidator/engine.py:157-162`), flags header formulas on `.xlsx` files (`datavalidator/engine.py:163-171`), and records a `required_column` error on row 1 for each missing required header (`datavalidator/engine.py:172-179`).
5. **Validate each data row**: For each remaining row (`datavalidator/engine.py:181`), `validate` checks `row_length` (`datavalidator/engine.py:183`), rejects `.xlsx` formulas starting with `=` (`datavalidator/engine.py:191`), runs single-cell checks via `_cell_errors` (`datavalidator/engine.py:107`), and runs cross-column checks via `_cross_field_errors` (`datavalidator/engine.py:73`).
6. **Build and sort the report**: Errors are stored as `ValidationError` instances (`datavalidator/report.py:14`) inside a `Report` (`datavalidator/report.py:37`). `Report._sorted_errors` (`datavalidator/report.py:43`) sorts them by `(row, column_index or 0, rule)`.
7. **Serialize or compare output**: Back in `main` (`cli.py:75-97`), `Report.to_json` (`datavalidator/report.py:48`) or `Report.to_csv` (`datavalidator/report.py:62`) writes the report to stdout or `--output`. If `--expect` is passed, `_comparison` (`cli.py:53`) compares actual errors against expected errors and prints `expected-only` and `actual-only` JSON lists.
8. **Exit with status code**: `main` returns `0` (valid or exact `--expect` match), `1` (validation errors or `--expect` mismatch), or `2` (input, file, or rule configuration error, printed as one line to stderr).

### Example command from README

```powershell
python cli.py validate samples/orders-invalid.csv --rules samples/rules.json
```

Exit code: `1`. Printed stdout:

```json
{
  "file": "samples/orders-invalid.csv",
  "rules_file": "samples/rules.json",
  "records": 4,
  "valid": false,
  "error_count": 4,
  "errors": [
    {
      "record": 2,
      "row": 3,
      "column": "customer",
      "column_index": 2,
      "rule": "required",
      "value": "",
      "reason": "Value is required."
    },
    {
      "record": 3,
      "row": 4,
      "column": "quantity",
      "column_index": 3,
      "rule": "minimum",
      "value": "-2",
      "reason": "Value must be at least 1."
    },
    {
      "record": 4,
      "row": 5,
      "column": "order_id",
      "column_index": 1,
      "rule": "unique",
      "value": "ORD-001",
      "reason": "Value first appeared in record 1."
    },
    {
      "record": 4,
      "row": 5,
      "column": "email",
      "column_index": 4,
      "rule": "format:email",
      "value": "invalid-email",
      "reason": "Expected an email address."
    }
  ]
}
```

## Python you need for this repo

- **`dict`, `.get()`, `.setdefault()`**: Key-value map where `.get(k, default)` reads safely and `.setdefault(k, v)` inserts only if missing. TS equivalent: `Record<K, V>` / `Map<K, V>` with `??` or `if (!map.has(k))`. Example: `datavalidator/engine.py:134`.
- **`tuple` (`tuple[str, ...]`, `tuple[int | None, int, str | None, str]`)**: Immutable ordered sequence that can be used as a dict/Counter key. TS equivalent: `readonly string[]` or `readonly [number | null, number, string | null, string]`. Example: `cli.py:20`.
- **`set` and key difference (`keys() - {...}`)**: Unordered unique collection where `-` returns items in the left set but not the right. TS equivalent: filtering a `Set<string>` for keys not in an allow-list. Example: `datavalidator/rules.py:153`.
- **`@dataclass` and `@dataclass(frozen=True)`**: Auto-generates constructor and equality from field annotations; `frozen=True` blocks field reassignment after creation. TS equivalent: a `class` with `readonly` fields in the constructor. Example: `datavalidator/report.py:13`.
- **`__post_init__` with `object.__setattr__`**: Hook that runs right after a dataclass constructor; `object.__setattr__` modifies a field on a `frozen=True` instance during initialization. TS equivalent: normalizing a `readonly` property inside `constructor()`. Example: `datavalidator/report.py:23-25`.
- **`field(default_factory=dict)`**: Gives each dataclass instance its own fresh `{}` instead of sharing one mutable default object. TS equivalent: assigning `= {}` inside the class constructor instead of a shared static object. Example: `datavalidator/rules.py:44`.
- **Union types (`str | Path`, `int | None`)**: Type annotations for values that can be one of several types (Python 3.10+ syntax; checked by tools, not enforced at runtime). TS equivalent: `string | Path` and `number | null`. Example: `datavalidator/engine.py:146`.
- **Generators (`yield`, `Iterator`, `next(..., None)`, `.close()`)**: Functions that produce items one at a time on demand instead of building a full list in memory. TS equivalent: `function*` returning an `IterableIterator<T>`, `.next()`, and `.return()`. Example: `datavalidator/readers.py:41`.
- **`with`-statement (context manager)**: Automatically closes a file, stream, or zip archive when the block exits, even on an exception. TS equivalent: `try { ... } finally { handle.close(); }`. Example: `datavalidator/readers.py:47`.
- **`try / except / finally` and `raise ... from exc`**: Catches specific exception classes and wraps them while preserving the original cause. TS equivalent: `try / catch / finally` and `throw new Error(msg, { cause: exc })`. Example: `datavalidator/readers.py:89-90`.
- **`Decimal` (and `Decimal` subclassing)**: Exact base-10 numbers without floating-point rounding drift. TS equivalent: integer cents or a BigDecimal library like `decimal.js`. Example: `datavalidator/engine.py:127`.
- **`pathlib.Path`**: Object representing a filesystem path with `/` joining, `.suffix`, `.stat()`, `.read_text()`, and `.write_text()`. TS equivalent: Node's `node:path` and `node:fs` combined on one object. Example: `datavalidator/readers.py:24-33`.
- **`collections.Counter`**: Dict subclass that counts occurrences of hashable items; `a - b` subtracts counts and drops non-positive entries. TS equivalent: `Map<K, number>` with manual count subtraction. Example: `cli.py:55-58`.
- **List/dict comprehensions and generator expressions**: Compact inline loops that transform or filter iterables. TS equivalent: `.map()` and `.filter()` chained on arrays. Example: `datavalidator/report.py:57`.
- **`enumerate(..., start=1)` and `zip(a, b)`**: `enumerate` pairs items with a counter; `zip` pairs items from two sequences up to the shorter length. TS equivalent: `.entries()` (offset by 1) and looping `i < Math.min(a.length, b.length)`. Example: `datavalidator/engine.py:190`.
- **Keyword-only parameters (`*, max_rows=...`)**: Parameters after `*` must be passed by name at the call site. TS equivalent: a destructured options parameter `({ maxRows = 200000 })`. Example: `datavalidator/readers.py:19-21`.
- **Truthiness (`not errors`, `column_index or 0`)**: Empty strings, `0`, `None`, `[]`, and `{}` are falsy (unlike JS/TS where `[]` and `{}` are truthy). TS equivalent: `errors.length === 0` and `columnIndex ?? 0`. Example: `datavalidator/report.py:45`.
- **`lambda` and `sorted(..., key=...)`**: Single-expression anonymous function used to compute a sort key; Python sorts tuples left-to-right. TS equivalent: `.toSorted((a, b) => ...)` using an arrow function. Example: `datavalidator/report.py:44-46`.
- **`type(x) is not int` vs `isinstance`**: In Python, `bool` subclasses `int`, so `isinstance(True, int)` is `True`; `type(x) is not int` rejects booleans. TS equivalent: `typeof x !== "number"` (booleans are already excluded in TS). Example: `cli.py:43-44`.
- **Leading underscore `_name` and relative imports (`from .readers import ...`)**: Leading `_` signals a module-private helper by convention; leading `.` imports from the current package folder. TS equivalent: unexported helper function and `import { ... } from "./readers"`. Example: `datavalidator/engine.py:22`.
- **`if __name__ == "__main__":`**: Guard that runs `main()` only when the file is executed directly, not when imported by tests. TS equivalent: checking whether a Node module is the entry script. Example: `cli.py:100-101`.
- **`pytest` fixtures and `@pytest.mark.parametrize`**: Fixtures (`tmp_path`, `capsys`, `capsysbinary`, custom factories) inject test dependencies by parameter name; `parametrize` runs one test function over a table of inputs. TS equivalent: Playwright `test.extend` fixtures and a `for` loop generating `test(...)` cases. Example: `tests/test_engine.py:12` and `tests/test_engine.py:59`.

## File by file

### `cli.py`

Command-line entry point that parses arguments, runs `validate`, writes JSON or CSV output, handles `--expect` comparisons, and maps errors to exit codes.

| Function | What it does | Called by |
| --- | --- | --- |
| `ArgumentParser.error` (`cli.py:24`) | Collapses multi-line argparse error messages onto one line and exits with status `2`. | Python `argparse` inside `parser.parse_args` (`cli.py:71`). |
| `_expected_errors` (`cli.py:28`) | Loads an `--expect` JSON file, validates each entry's keys and types, and returns a `Counter` of `(record, row, column, rule)` tuples. | `_comparison` (`cli.py:54`). |
| `_comparison` (`cli.py:53`) | Subtracts expected and actual error `Counter`s and returns `{"expected-only": [...], "actual-only": [...]}`. | `main` (`cli.py:75`). |
| `main` (`cli.py:62`) | Parses CLI flags, invokes `validate`, writes JSON/CSV report and/or `--expect` diff, prints single-line stderr errors on exceptions, and returns exit code `0`, `1`, or `2`. | `__main__` block (`cli.py:101`), `tests/test_expect.py`, `tests/test_export.py`, `tests/test_limits.py`, `tests/test_rules_s3.py`, `tests/test_xlsx.py`. |

### `datavalidator/__init__.py`

Package marker file with a one-line docstring (`datavalidator/__init__.py:1`). Contains no top-level functions or class methods.

### `datavalidator/rules.py`

Loads and validates the JSON rules configuration into frozen `Rules` and `CrossFieldRule` dataclasses (`datavalidator/rules.py:28,37`), using `_JsonIntegerToken` (`datavalidator/rules.py:51`) to tell JSON integer tokens apart from float tokens.

| Function | What it does | Called by |
| --- | --- | --- |
| `_columns` (`datavalidator/rules.py:55`) | Checks that a rule key is a JSON array of non-empty strings and deduplicates it in original order. | `load_rules` (`datavalidator/rules.py:164-165`). |
| `_mapping` (`datavalidator/rules.py:64`) | Checks that a rule key is a JSON object with no empty-string column keys. | `_names` (`datavalidator/rules.py:72`), `_bounds` (`datavalidator/rules.py:81`), `load_rules` (`datavalidator/rules.py:172`). |
| `_names` (`datavalidator/rules.py:71`) | Validates that every value in a column mapping belongs to a `supported` allow-list (`types` or `formats`). | `load_rules` (`datavalidator/rules.py:166,169`). |
| `_bounds` (`datavalidator/rules.py:79`) | Checks that every `minimum` or `maximum` value is a finite `Decimal`. | `load_rules` (`datavalidator/rules.py:167-168`). |
| `_invalid_constant` (`datavalidator/rules.py:88`) | Raises `ValueError` if JSON contains `NaN`, `Infinity`, or `-Infinity`. | `json.load` via `parse_constant` in `load_rules` (`datavalidator/rules.py:146`). |
| `_date_pattern` (`datavalidator/rules.py:92`) | Validates that a date pattern uses only `%Y %m %d %H %M %S` and separators `- / . : space T`, with no repeated directives. | `_cross_field` (`datavalidator/rules.py:119`), `load_rules` (`datavalidator/rules.py:171`). |
| `_cross_field` (`datavalidator/rules.py:101`) | Validates each entry in `cross_field` and returns a tuple of `CrossFieldRule` objects. | `load_rules` (`datavalidator/rules.py:174`). |
| `_limits` (`datavalidator/rules.py:124`) | Validates `limits.max_rows` (non-negative JSON integer token) and `limits.max_file_mb` (finite non-negative `Decimal`) with defaults. | `load_rules` (`datavalidator/rules.py:162`). |
| `load_rules` (`datavalidator/rules.py:138`) | Opens the rules JSON, rejects unknown top-level keys and unsupported `duplicate_policy`, parses every section, and returns `Rules`. | `validate` (`datavalidator/engine.py:147`). |

### `datavalidator/readers.py`

Streams rows from `.csv` and `.xlsx` files as `(physical_row_number, list_of_strings)` tuples while enforcing file-size and data-row limits.

| Function | What it does | Called by |
| --- | --- | --- |
| `read_file` (`datavalidator/readers.py:17`) | Checks file extension and `max_file_mb` before opening, delegates to `read_csv` or `read_xlsx`, enforces `max_rows` on data rows, and closes the reader in `finally`. | `validate` (`datavalidator/engine.py:152`), `test_xlsx_values_and_physical_rows` (`tests/test_xlsx.py:50`). |
| `read_csv` (`datavalidator/readers.py:46`) | Opens a CSV with `utf-8-sig` and `strict=True`, yielding `(physical_row, cells)` while advancing `row` via `reader.line_num + 1` for multi-line records. | `read_file` (`datavalidator/readers.py:27,36`). |
| `_xlsx_text` (`datavalidator/readers.py:55`) | Converts openpyxl values (`None`, `bool`, integral `float`, midnight `datetime`, `date`, or other) into normalized text strings. | `read_xlsx` (`datavalidator/readers.py:79`), `test_integral_float_conversion` (`tests/test_xlsx.py:60`). |
| `read_xlsx` (`datavalidator/readers.py:69`) | Opens an XLSX workbook (`read_only=True, data_only=False`), reads only the first worksheet, fills interior blank rows while skipping trailing blanks, and wraps corrupt-file errors as `ValueError`. | `read_file` (`datavalidator/readers.py:29,36`). |

### `datavalidator/engine.py`

Core validation logic that checks headers, row lengths, XLSX formulas, cell rules, and cross-field rules in one pass and collects `ValidationError` instances in a `Report`.

| Function | What it does | Called by |
| --- | --- | --- |
| `_is_date` (`datavalidator/engine.py:38`) | Checks `YYYY-MM-DD` pattern and verifies a real calendar date via `date.fromisoformat`. | `_cell_errors` via `_TYPE_CHECKS["date"]` (`datavalidator/engine.py:103,120`). |
| `_is_email` (`datavalidator/engine.py:48`) | Checks for exactly one `@`, non-empty local part, a `.` in the domain, and no whitespace. | `_cell_errors` (`datavalidator/engine.py:138`). |
| `_parse_date` (`datavalidator/engine.py:55`) | Parses a date string with `datetime.strptime` (adding year `1900` if `%d` is used without `%Y`) and returns `None` on failure. | `_comparison_value` (`datavalidator/engine.py:69`), `_cell_errors` (`datavalidator/engine.py:142`). |
| `_comparison_value` (`datavalidator/engine.py:65`) | Converts a cell string into `Decimal`, `datetime`, or `str` based on `rule.value_type` (or `None` if unparseable). | `_cross_field_errors` (`datavalidator/engine.py:88-89`). |
| `_cross_field_errors` (`datavalidator/engine.py:73`) | Runs all `CrossFieldRule` comparisons for a data row, skipping short rows, blanks, formulas, and unparseable values, and yields errors on the `left` column. | `validate` (`datavalidator/engine.py:203`). |
| `_cell_errors` (`datavalidator/engine.py:107`) | Runs blank/`required`, `types`, `minimum`/`maximum`, `unique`, `formats`, and `date_formats` on one cell and yields `(rule, reason)` pairs. | `validate` (`datavalidator/engine.py:199`). |
| `validate` (`datavalidator/engine.py:146`) | Orchestrates rule loading, row streaming, header checks, row-length checks, XLSX formula rejection, cell checks, cross-field checks, and iterator cleanup, returning a `Report`. | `main` (`cli.py:74`), `tests/test_engine.py`, `tests/test_xlsx.py`. |

### `datavalidator/report.py`

Defines `ValidationError` and `Report` dataclasses, enforces value truncation, sorts errors deterministically, and serializes reports to JSON or formula-safe CSV.

| Function | What it does | Called by |
| --- | --- | --- |
| `ValidationError.__post_init__` (`datavalidator/report.py:23`) | Truncates `value` to 100 characters unless `rule == "formula_not_allowed"`. | Python's generated `ValidationError.__init__` on every instantiation. |
| `_csv_field` (`datavalidator/report.py:31`) | Turns `None` into `""` and prepends `'` to values starting with `=`, `+`, `-`, `@`, `\t`, or `\r`. | `Report.to_csv` (`datavalidator/report.py:67`). |
| `Report._sorted_errors` (`datavalidator/report.py:43`) | Returns errors sorted by `(row, column_index or 0, rule)`. | `Report.to_json` (`datavalidator/report.py:49`), `Report.to_csv` (`datavalidator/report.py:66`). |
| `Report.to_json` (`datavalidator/report.py:48`) | Serializes report metadata, `valid`, `error_count`, and sorted `errors` to 2-space indented JSON. | `main` (`cli.py:84`), `tests/test_engine.py`, `tests/test_export.py`. |
| `Report.to_csv` (`datavalidator/report.py:62`) | Formats header `_CSV_COLUMNS` and sorted, formula-escaped error rows as a CSV string via `StringIO`. | `main` (`cli.py:78`), `tests/test_export.py`. |

### `scripts/make_xlsx_samples.py`

Utility script that deterministically regenerates `samples/orders-invalid.xlsx` and `samples/orders-formula.xlsx` with fixed timestamps.

| Function | What it does | Called by |
| --- | --- | --- |
| `write_sample` (`scripts/make_xlsx_samples.py:20`) | Builds an XLSX workbook in memory, normalizes `core.xml` and ZIP entry metadata to `2000-01-01`, and writes it to `samples/<name>`. | `main` (`scripts/make_xlsx_samples.py:49-50`). |
| `main` (`scripts/make_xlsx_samples.py:41`) | Reads `samples/orders-invalid.csv`, converts `quantity` to `int`, and writes both XLSX sample files. | `__main__` block (`scripts/make_xlsx_samples.py:61`). |

## Business rules

- **R1 — Supported extensions**: Only `.csv` and `.xlsx` (case-insensitive) are accepted; any other extension raises `ValueError` (exit `2`). Enforced at `datavalidator/readers.py:25-31`. Proven by `test_input_error` and `test_xlsx_values_and_physical_rows`.
- **R2 — File size limit before opening**: Input file size in MiB (`st_size / (1024 * 1024)`) must be `<= limits.max_file_mb` (default `50` MiB); checked before parsing; violation raises `ValueError` (exit `2`). Enforced at `datavalidator/rules.py:24` and `datavalidator/readers.py:33-34`. Proven by `test_file_size_checked_before_csv_parsing` and `test_exact_limits_pass_and_multiline_record_counts_once`.
- **R3 — Data row limit while streaming**: Data rows after the header must be `<= limits.max_rows` (default `200_000`); a multi-line CSV record counts as one row; violation stops reading early and raises `ValueError` (exit `2`). Enforced at `datavalidator/rules.py:23` and `datavalidator/readers.py:38-41`. Proven by `test_row_limit_stops_before_later_malformed_row` and `test_exact_limits_pass_and_multiline_record_counts_once`.
- **R4 — Strict CSV, BOM stripping, and physical row numbers**: CSV uses `utf-8-sig` and `strict=True` (malformed CSV exits `2`); physical `row` reflects real line numbers across multi-line quoted cells. Enforced at `datavalidator/readers.py:46-52`. Proven by `test_malformed_csv`, `test_zero_records`, and `test_ragged_rows_and_multiline_physical_rows`.
- **R5 — XLSX first sheet, cell normalization, and blank gaps**: Only the first worksheet is read with `read_only=True, data_only=False`; `None` becomes `""`, booleans become `"true"`/`"false"`, integral floats drop `.0`, midnight `datetime` drops time, interior blank rows are emitted as empty strings, trailing blank rows are ignored, and corrupt workbooks exit `2`. Enforced at `datavalidator/readers.py:55-90`. Proven by `test_xlsx_values_and_physical_rows`, `test_integral_float_conversion`, and `test_input_error`.
- **R6 — Strict rules schema and duplicate policy**: Rules JSON must be an object containing only known keys (`required`, `unique`, `duplicate_policy`, `types`, `minimum`, `maximum`, `formats`, `date_formats`, `cross_field`, `limits`), `duplicate_policy` must be `"subsequent"`, `types` allows `integer`/`number`/`date`, `formats` allows `email`, and non-standard JSON constants (`NaN`/`Infinity`) are rejected (exit `2`). Enforced at `datavalidator/rules.py:71-76,88-89,142-160`. Proven by `test_invalid_rules`.
- **R7 — Limits configuration types**: `limits.max_rows` must be a non-negative JSON integer token (rejecting floats like `1.0` and negatives); `limits.max_file_mb` must be a finite non-negative number (rejecting booleans); violations exit `2`. Enforced at `datavalidator/rules.py:51,124-135`. Proven by `test_invalid_limits_are_configuration_errors`.
- **R8 — Allowed date format directives**: `date_formats` and `cross_field[].date_format` (default `%Y-%m-%d`) allow only `%Y %m %d %H %M %S` and separators `- / . : space T`, with no repeated directive; invalid patterns exit `2`. Enforced at `datavalidator/rules.py:22,92-98`. Proven by `test_disallowed_date_directive` and `test_custom_date_pattern_and_optional_blank`.
- **R9 — Cross-field columns must exist when a header exists**: Every `cross_field` `left` and `right` column must appear in the header if the file is non-empty (exit `2` if missing); an empty file with no header skips the check and passes. Enforced at `datavalidator/engine.py:157-162`. Proven by `test_unknown_cross_column_only_when_header_exists`.
- **R10 — Missing required header column**: Each column in `required` missing from the header produces one `required_column` error with `record=None`, `row=1`, `column=<name>`, `column_index=None`. Enforced at `datavalidator/engine.py:172-179`. Proven by `test_missing_email_header`.
- **R11 — Ragged row length**: A data row with `len(cells) != len(header)` produces a `row_length` error (`column=None`, `column_index=None`) and still validates all cells that pair with headers. Enforced at `datavalidator/engine.py:183-190`. Proven by `test_ragged_rows_and_multiline_physical_rows`.
- **R12 — XLSX formulas forbidden and short-circuited**: On `.xlsx` files only, any cell starting with `=` reports `formula_not_allowed` with the raw formula text and skips all other single-cell and cross-field rules for that cell. Enforced at `datavalidator/engine.py:86-87,151,163-171,191-198`. Proven by `test_formula_cell_short_circuits_other_rules` (note: header-row formulas at `datavalidator/engine.py:163-171` have no dedicated test).
- **R13 — Blank cells skip non-required rules**: If `value.strip()` is empty, only `required` runs; `types`, `minimum`, `maximum`, `unique`, `formats`, `date_formats`, and `cross_field` are skipped. Enforced at `datavalidator/engine.py:84-85,114-117`. Proven by `test_integer_and_required_rules`, `test_blanks_run_only_the_required_check`, and `test_custom_date_pattern_and_optional_blank`.
- **R14 — Type checks**: `integer` requires `[+-]?[0-9]+`, `number` requires signed decimal notation, and `date` requires valid calendar `YYYY-MM-DD`; failures report `type:<name>`. Enforced at `datavalidator/engine.py:27-29,38-45,100-104,119-122`. Proven by `test_integer_and_required_rules` and `test_decimal_dates_and_range_ordering`.
- **R15 — Numeric bounds after type check with exact `Decimal`**: `minimum` and `maximum` run only if any configured type check passed and the cell matches `_NUMBER`; values are compared as `Decimal` while keeping original text (such as `"007"`) in the error. Enforced at `datavalidator/engine.py:124-131`. Proven by `test_leading_zeros_are_preserved_in_range_error`, `test_decimal_dates_and_range_ordering`, and `test_invalid_sample`.
- **R16 — Uniqueness (subsequent policy)**: Exact string matching per column; the first occurrence is valid and every later duplicate fails `unique` citing the first record number. Enforced at `datavalidator/engine.py:133-136,149`. Proven by `test_first_duplicate_record_is_reported_for_each_later_occurrence` and `test_invalid_sample`.
- **R17 — Pragmatic email format**: Requires one `@`, a non-empty local part, a `.` in the domain, and no whitespace; failure reports `format:email`. Enforced at `datavalidator/engine.py:48-52,138-139`. Proven by `test_invalid_sample`.
- **R18 — Custom date format check**: Parses nonblank cells with `datetime.strptime` using the configured pattern (defaulting year to `1900` if `%d` appears without `%Y`); failure reports `date_format`. Enforced at `datavalidator/engine.py:55-62,141-143`. Proven by `test_shipments_sample` and `test_custom_date_pattern_and_optional_blank`.
- **R19 — Cross-field comparisons**: Compares `left` and `right` as `number` (`Decimal`), `date`, or `text` using `less_or_equal`, `less_than`, `equal`, or `not_equal`; skips short rows, blanks, formulas, and unparseable values; reports `cross_field:<rule>` on `left`. Enforced at `datavalidator/engine.py:30-35,65-97`. Proven by `test_shipments_sample`, `test_equal_value_boundary`, and `test_custom_date_pattern_and_optional_blank`.
- **R20 — Error value truncation**: `ValidationError.value` is truncated to 100 characters on every rule except `formula_not_allowed`. Enforced at `datavalidator/report.py:23-25`. Proven by `test_value_is_truncated_in_report`.
- **R21 — Deterministic error ordering**: Reports sort errors by `(row, column_index or 0, rule)`, putting missing-header and whole-row errors before column errors on the same row. Enforced at `datavalidator/report.py:43-46`. Proven by `test_decimal_dates_and_range_ordering`.
- **R22 — CSV BOM and formula-injection protection**: CSV output is UTF-8 with BOM (`utf-8-sig`) and prefixes any field starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`; JSON output leaves values unprefixed. Enforced at `datavalidator/report.py:31-33,62-68` and `cli.py:77-82`. Proven by `test_csv_export_round_trips_with_formula_protection`, `test_csv_stdout_matches_file_bytes`, and `test_report_formats_protect_every_field_only_in_csv`.
- **R23 — CLI exit codes and single-line stderr**: Exits `0` on valid input, `1` on validation errors, and `2` on input/config/argument errors with empty stdout and a single-line stderr message. Enforced at `cli.py:24-25,92-97`. Proven by `test_sample_exit_codes`, `test_missing_file`, `test_malformed_csv`, `test_invalid_rules`, and `test_output_file`.
- **R24 — `--expect` multiset comparison**: Compares expected and actual `(record, row, column, rule)` counts ignoring order and extra metadata while counting duplicates; exits `0` on exact match, `1` on mismatch, `2` on invalid expected JSON; still honors `--output`. Enforced at `cli.py:19-20,28-59,75-91`. Proven by `test_expected_errors_match`, `test_mismatch_reports_both_lists`, `test_expect_ignores_order_and_metadata_but_counts_duplicates`, `test_expected_input_errors`, and `test_expect_can_also_save_report`.

## Tests

### `tests/test_cli.py`

- `test_sample_exit_codes` (`tests/test_cli.py:24`) -> proves `orders-valid.csv` exits `0` with 0 errors and `orders-invalid.csv` exits `1` with 4 errors via subprocess CLI.
- `test_missing_file` (`tests/test_cli.py:42`) -> proves a missing input CSV exits `2` with empty stdout and a one-line stderr message.
- `test_malformed_csv` (`tests/test_cli.py:46`) -> proves an unterminated quoted CSV exits `2` with empty stdout and a one-line stderr message.
- `test_invalid_rules` (`tests/test_cli.py:56`) -> proves broken JSON, unknown rule keys, unknown type names, and unknown format names all exit `2`.
- `test_output_file` (`tests/test_cli.py:62`) -> proves `--format json --output <path>` writes the full report to disk, keeps stdout/stderr empty, and still exits `1` on invalid data.

### `tests/test_engine.py`

- `test_invalid_sample` (`tests/test_engine.py:26`) -> proves `samples/orders-invalid.csv` yields 4 records and the exact 4 errors in `samples/expected-errors.json`.
- `test_valid_sample` (`tests/test_engine.py:41`) -> proves `samples/orders-valid.csv` yields 2 records and 0 errors.
- `test_missing_email_header` (`tests/test_engine.py:47`) -> proves a missing required column emits one `required_column` error on row 1 with `record=None`.
- `test_integer_and_required_rules` (`tests/test_engine.py:62`) -> proves `"abc"` triggers `type:integer` while `""` and `"   "` trigger `required` and skip type checking.
- `test_leading_zeros_are_preserved_in_range_error` (`tests/test_engine.py:67`) -> proves `"007"` is checked numerically against `maximum: 6` while preserving `"007"` in the reported `value`.
- `test_first_duplicate_record_is_reported_for_each_later_occurrence` (`tests/test_engine.py:72`) -> proves the 2nd and 3rd occurrences of a duplicate value both fail `unique` and reference `record 1`.
- `test_ragged_rows_and_multiline_physical_rows` (`tests/test_engine.py:80`) -> proves short and long rows emit `row_length` and that a multi-line quoted cell shifts subsequent physical row numbers.
- `test_zero_records` (`tests/test_engine.py:89`) -> proves an empty file and a header-only file (with UTF-8 BOM) are valid with `records == 0`.
- `test_decimal_dates_and_range_ordering` (`tests/test_engine.py:95`) -> proves signed decimals, leap-day dates (`2024-02-29` valid, `2023-02-29` invalid), bounds skipping failed types, and `(row, column_index, rule)` sort order.
- `test_value_is_truncated_in_report` (`tests/test_engine.py:105`) -> proves a 110-character invalid value is truncated to 100 characters in the report.

### `tests/test_expect.py`

- `test_expected_errors_match` (`tests/test_expect.py:18`) -> proves `--expect` exits `0` with empty `expected-only` and `actual-only` lists on an exact match.
- `test_mismatch_reports_both_lists` (`tests/test_expect.py:25`) -> proves `--expect` exits `1` and reports both missing and unexpected errors when they differ.
- `test_expect_ignores_order_and_metadata_but_counts_duplicates` (`tests/test_expect.py:37`) -> proves `--expect` ignores entry order and extra keys like `reason`, but fails when an expected entry is duplicated.
- `test_expected_input_errors` (`tests/test_expect.py:51`) -> proves missing file, broken JSON, non-list JSON, and entries missing required keys exit `2` with `error:` on stderr.
- `test_expect_can_also_save_report` (`tests/test_expect.py:61`) -> proves `--expect` combined with `--output` prints the diff to stdout and still saves the full validation report to disk.

### `tests/test_export.py`

- `test_csv_export_round_trips_with_formula_protection` (`tests/test_export.py:14`) -> proves `--format csv --output` writes a UTF-8 BOM, prefixes cells starting with `=`, `+`, `-`, `@`, `\t`, `\r` (including column headers) with `'`, and leaves interior `\r` and normal text unprefixed.
- `test_csv_stdout_matches_file_bytes` (`tests/test_export.py:39`) -> proves `--format csv` to stdout emits the exact same bytes (including BOM) as `--format csv --output`.
- `test_report_formats_protect_every_field_only_in_csv` (`tests/test_export.py:50`) -> proves CSV escapes every dangerous field (`column`, `rule`, `value`, `reason`) while JSON keeps the raw values untouched.

### `tests/test_limits.py`

- `test_row_limit_stops_before_later_malformed_row` (`tests/test_limits.py:20`) -> proves exceeding `max_rows` exits `2` before the reader ever reaches a later malformed CSV line.
- `test_file_size_checked_before_csv_parsing` (`tests/test_limits.py:27`) -> proves exceeding `max_file_mb` exits `2` before the file is opened or parsed.
- `test_exact_limits_pass_and_multiline_record_counts_once` (`tests/test_limits.py:34`) -> proves exact boundary values for `max_rows` and `max_file_mb` pass and a multi-line CSV record counts as 1 row.
- `test_invalid_limits_are_configuration_errors` (`tests/test_limits.py:41`) -> proves `max_rows: 1.0`, `max_rows: -1`, and `max_file_mb: true` exit `2` naming the bad `limits.*` key.

### `tests/test_rules_s3.py`

- `test_shipments_sample` (`tests/test_rules_s3.py:12`) -> proves `samples/shipments.csv` with `samples/shipments-rules.json` produces the 3 expected `cross_field:less_or_equal` and `date_format` errors and exact reason text.
- `test_equal_value_boundary` (`tests/test_rules_s3.py:51`) -> proves equal left/right values pass `less_or_equal` and `equal`, and fail `less_than` and `not_equal`.
- `test_custom_date_pattern_and_optional_blank` (`tests/test_rules_s3.py:59`) -> proves `%d/%m/%Y %H:%M:%S` works in both `date_formats` and `cross_field` and that blank optional rows pass.
- `test_disallowed_date_directive` (`tests/test_rules_s3.py:76`) -> proves disallowed directive `%j` exits `2` in both `date_formats` and `cross_field[].date_format`.
- `test_unknown_cross_column_only_when_header_exists` (`tests/test_rules_s3.py:84`) -> proves referencing a missing column in `cross_field` exits `2` when a header exists, but exits `0` on a completely empty file.

### `tests/test_xlsx.py`

- `test_xlsx_invalid_sample_matches_csv` (`tests/test_xlsx.py:17`) -> proves `samples/orders-invalid.xlsx` produces the exact same 4 errors as `samples/orders-invalid.csv`.
- `test_formula_cell_short_circuits_other_rules` (`tests/test_xlsx.py:28`) -> proves `=1+1` in `samples/orders-formula.xlsx` reports only `formula_not_allowed` and skips `type:integer` and `minimum`.
- `test_xlsx_values_and_physical_rows` (`tests/test_xlsx.py:37`) -> proves `.XLSX` extension, leading zeros, float/bool/date/datetime normalization, interior blank row preservation, trailing styled blank row skipping, and ignoring second worksheets.
- `test_integral_float_conversion` (`tests/test_xlsx.py:58`) -> proves `_xlsx_text(10.0)` returns `"10"`.
- `test_blanks_run_only_the_required_check` (`tests/test_xlsx.py:64`) -> proves empty and whitespace-only cells run only `required` identically in both `.csv` and `.xlsx`.
- `test_input_error` (`tests/test_xlsx.py:101`) -> proves unsupported `.txt` files and corrupt `.xlsx` files exit `2` with one-line stderr messages.

## Run and debug

### Create and activate the virtual environment (Windows PowerShell)

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### Run all tests

```powershell
.venv\Scripts\python -m pytest -q --basetemp .pytest-tmp
```

`pyproject.toml:6-8` sets `pythonpath = ["."]` and `testpaths = ["tests"]`, so `pytest` finds `cli.py` and `datavalidator/` automatically.

### Run one test (`-k`)

```powershell
.venv\Scripts\python -m pytest -q --basetemp .pytest-tmp -k test_formula_cell_short_circuits_other_rules
```

You can also match a substring, such as `-k cross_field` or `-k xlsx`.

### Stop at the first failure (`-x`)

```powershell
.venv\Scripts\python -m pytest -q -x --basetemp .pytest-tmp
```

### Debug with `breakpoint()`

1. Add `breakpoint()` temporarily on any line (for example, inside `_cell_errors` at `datavalidator/engine.py:114`).
2. Run pytest with `-s` so stdin/stdout is not captured:

```powershell
.venv\Scripts\python -m pytest -s --basetemp .pytest-tmp -k test_invalid_sample
```

3. At the `(Pdb)` prompt, inspect variables (`p column, value`), step to the next line (`n`), step into a function (`s`), continue (`c`), or quit (`q`). Remove `breakpoint()` before committing.

### Reading a Python traceback

Read a traceback from the **bottom up** (the opposite of how you skim a document, same mental model as reading the top frame of a Node stack trace):

1. **Last line**: the exception type and message, e.g. `ValueError: unknown rule: 'bad_key'`.
2. **Last `File ...` block**: the exact file, line number, and function where the error was raised.
3. **Frames above it**: the call chain that led there (from `tests/...` or `cli.py` down into `datavalidator/...`).
4. If you see `The above exception was the direct cause of the following exception:`, Python is showing a chained `raise ... from exc` (as in `datavalidator/readers.py:90`).

### Run the CLI on sample files

```powershell
.venv\Scripts\python cli.py validate samples/orders-invalid.csv --rules samples/rules.json
.venv\Scripts\python cli.py validate samples/orders-invalid.csv --rules samples/rules.json --expect samples/expected-errors.json
.venv\Scripts\python cli.py validate samples/shipments.csv --rules samples/shipments-rules.json --format csv
```

Check the exit code right after running in PowerShell with `$LASTEXITCODE`.

## Change a small feature (exercise)

**Feature**: Add a `max_length` per-column rule (for example, `{"max_length": {"customer": 50}}`) that flags nonblank cells where `len(value) > limit` with rule `"max_length"`.

**Exact files to touch**:

1. `tests/test_engine.py`
2. `tests/test_cli.py`
3. `datavalidator/rules.py`
4. `datavalidator/engine.py`
5. `README.md`

**Steps (test-first)**:

1. **Write failing engine tests first** in `tests/test_engine.py`: add tests using the `validate_csv` fixture (`tests/test_engine.py:13`) proving that (a) a value at exact length passes, (b) a value longer than the limit fails with rule `"max_length"`, and (c) a blank optional cell skips `max_length`.
2. **Write failing config tests** in `tests/test_cli.py`: add bad `max_length` cases to `test_invalid_rules` (`tests/test_cli.py:52`) such as a negative number, a float `5.0`, and a string `"5"` to prove they exit `2`.
3. **Run the targeted tests and confirm they fail**: `.venv\Scripts\python -m pytest -q --basetemp .pytest-tmp -k "max_length or test_invalid_rules"`.
4. **Update rule parsing** in `datavalidator/rules.py`:
   - Add a `max_length: dict[str, int] = field(default_factory=dict)` field to `Rules` (`datavalidator/rules.py:37`).
   - Add `"max_length"` to the allowed top-level key set in `load_rules` (`datavalidator/rules.py:153-156`).
   - Write a small helper using `_mapping` (`datavalidator/rules.py:64`) and `_JsonIntegerToken` (`datavalidator/rules.py:51`) to ensure every limit is a non-negative integer token, and pass it into `Rules(...)` (`datavalidator/rules.py:163`).
5. **Enforce the rule** in `datavalidator/engine.py`: inside `_cell_errors` (`datavalidator/engine.py:107`), after the blank short-circuit (`datavalidator/engine.py:114-117`), look up `rules.max_length.get(column)` and yield `("max_length", ...)` when `len(value) > limit`.
6. **Re-run the full test suite**: `.venv\Scripts\python -m pytest -q --basetemp .pytest-tmp` and verify all existing and new tests pass.
7. **Document the key** in the rules table in `README.md:51-60`.

## Interview questions

1. **How does the tool handle large files without loading the whole file into memory?**
   `read_file` (`datavalidator/readers.py:17`), `read_csv` (`datavalidator/readers.py:46`), and `read_xlsx` (`datavalidator/readers.py:69`) are generators that yield one row at a time (`read_only=True` for openpyxl at `datavalidator/readers.py:73`). File size is checked before opening (`datavalidator/readers.py:33`) and `max_rows` stops streaming as soon as the limit is exceeded (`datavalidator/readers.py:39-40`).

2. **Why does the codebase use `Decimal` and `_JsonIntegerToken` instead of Python `float` and `int` for rules?**
   `Decimal` avoids floating-point rounding bugs when comparing numeric bounds (`datavalidator/engine.py:127`) and cross-field numbers (`datavalidator/engine.py:67`). Because `json.load` parses both ints and floats as `Decimal` subclasses via `parse_int=_JsonIntegerToken` and `parse_float=Decimal` (`datavalidator/rules.py:142-147`), `_limits` can reject float syntax like `1.0` for `max_rows` (`datavalidator/rules.py:130`).

3. **What is the difference between `record` and `row` in a `ValidationError`?**
   `record` is the 1-based data row count (or `None` for header-level errors), while `row` is the 1-based physical line/row number in the file where the header is row `1` (`datavalidator/engine.py:155,181`). They diverge when a CSV cell spans multiple lines (`datavalidator/readers.py:52`) or an XLSX sheet has interior blank rows (`datavalidator/readers.py:83-85`).

4. **How does the tool prevent spreadsheet formula execution on input and formula injection on output?**
   On input, `read_xlsx` opens workbooks with `data_only=False` (`datavalidator/readers.py:73`) so formulas are read as raw text, and `validate` flags any XLSX cell starting with `=` as `formula_not_allowed` and skips other rules (`datavalidator/engine.py:165,191-198`). On CSV output, `_csv_field` (`datavalidator/report.py:31-33`) prefixes any field starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`.

5. **What happens when a cell is blank or whitespace-only?**
   `_cell_errors` checks `if not value.strip():` first (`datavalidator/engine.py:114-117`), yields `required` only if the column is required, and returns immediately so type, range, unique, format, and date checks never run. `_cross_field_errors` also skips any comparison where either cell is blank (`datavalidator/engine.py:84-85`).

6. **How are errors ordered in reports, and why does `column_index or 0` matter?**
   `Report._sorted_errors` (`datavalidator/report.py:43-46`) sorts by `(error.row, error.column_index or 0, error.rule)`. Header-level `required_column` and whole-row `row_length` errors have `column_index=None`, which becomes `0` so they sort cleanly before 1-based column errors without raising a `TypeError` comparing `None` to `int`.

7. **How does `--expect` work and why does it use `collections.Counter` instead of a `set`?**
   `_comparison` (`cli.py:53-59`) converts both expected and actual errors to `Counter` multisets keyed on `(record, row, column, rule)`. A `Counter` ignores order and extra fields like `reason`, while still catching duplicate entries (which a `set` would silently collapse).

8. **Why does `_expected_errors` check `type(row) is not int` instead of `not isinstance(row, int)`?**
   In Python, `bool` is a subclass of `int`, so `isinstance(True, int)` returns `True`. Checking `type(row) is not int` (`cli.py:43-44`) ensures JSON `true`/`false` values are rejected as invalid record or row numbers.

9. **What happens if a CSV row has too few or too many cells compared to the header?**
   `validate` appends a `row_length` error with `column=None` and `column_index=None` (`datavalidator/engine.py:183-189`), and then still validates all paired cells using `zip(header, cells)` (`datavalidator/engine.py:190`). Cross-field rules skip if either column index is past `len(cells)` (`datavalidator/engine.py:81-82`).

10. **What are the three CLI exit codes and where is each decided?**
    `cli.py` exits `0` when valid or `--expect` matches exactly (`cli.py:91,97`), `1` when validation errors exist or `--expect` mismatches (`cli.py:91,97`), and `2` when CLI arguments fail (`cli.py:25`) or `OSError`, `ValueError`, or `csv.Error` is raised (`cli.py:92-95`).

## Self-check

1. Trace the exact chain of functions called when you run `python cli.py validate samples/orders-invalid.xlsx --rules samples/rules.json --format csv`.
2. Explain why `minimum` does not fire when a cell fails `type:integer`, and where in `engine.py` that guard lives.
3. Explain what happens to the value `"007"` in a CSV file versus an XLSX text cell versus an XLSX numeric cell with display format `000`.
4. Explain why `ValidationError.__post_init__` has to call `object.__setattr__` instead of `self.value = ...`, and which one rule skips truncation.
5. Without opening `tests/test_limits.py`, name the three failure modes of `limits` that exit with status `2` instead of `1`.
