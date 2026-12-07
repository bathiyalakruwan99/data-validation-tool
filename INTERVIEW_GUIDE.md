# Interview guide

1. **What problem does the tool solve?**

   It checks CSV and XLSX files against JSON rules before the data feeds an import or report. A validation error gives
   the physical row, column when applicable, failed rule, value, and reason. The CLI writes JSON or CSV and returns an
   exit code that automation can use.

   [Sample rules](samples/rules.json) &Acirc;&middot; [Validation engine](src/engine.ts#L145)
   &Acirc;&middot; [Report fields](src/report.ts#L4) &Acirc;&middot; [CLI exit handling](src/cli.ts#L136)

2. **How did you structure the validation code?**

   The readers yield rows and their physical row numbers through a shared interface. The engine loads the JSON rules
   and applies them to those rows, and the report code serializes the resulting errors. Both readers feed the same
   validation logic, and a test checks that equivalent CSV and XLSX samples produce the same errors.

   [Readers](src/readers.ts#L33) &Acirc;&middot; [Rule loader](src/rules.ts#L113)
   &Acirc;&middot; [Report serialization](src/report.ts#L45) &Acirc;&middot; [CSV/XLSX test](test/xlsx.test.ts#L75)

3. **What makes the invoice-total rule tricky?**

   Rows for the same invoice can be nonadjacent, so the rule groups them by exact invoice ID. It sums calculated
   taxable amounts and per-line taxes using decimal arithmetic and half-up rounding at the steps specified by the
   rules. Wrong declared totals or taxes leave the calculation intact, while an uncalculable line suppresses the
   invoice-total comparison for its group.

   [Money rule specification](docs/money-rules.md) &Acirc;&middot; [Calculation and grouping](src/money.ts#L158)
   &Acirc;&middot; [Rounding tests](test/money.test.ts#L19) &Acirc;&middot; [Incomplete groups](test/money.test.ts#L69)

4. **How does reconciliation handle duplicate keys and value differences?**

   It indexes both files by exact key text, reports later occurrences as duplicates, and reports keys missing from
   either side. With `--compare`, it checks values only for unique matches. When both values are decimal numbers, the
   comparison uses an inclusive absolute tolerance. Otherwise it compares the exact text.

   [Key indexing](src/reconcile.ts#L43) &Acirc;&middot; [Comparison](src/reconcile.ts#L84)
   &Acirc;&middot; [Reconciliation sample test](test/reconcile.test.ts#L12)

5. **How do you check correctness after a change?**

   The 69-test suite covers behavior such as row and column reporting, invoice rounding, and reconciliation against
   an expected report. The CLI's `--expect` check matches error identities by record, row, column, and rule, including
   repeated identities. CI also runs those sample checks for orders and invoices.

   [Row reporting tests](test/engine.test.ts#L60) &Acirc;&middot; [Expected report](samples/reconcile/expected.json)
   &Acirc;&middot; [Expectation tests](test/expect.test.ts#L29)
   &Acirc;&middot; [CI workflow](.github/workflows/tests.yml)

6. **How did you verify the TypeScript port against Python v1?**

   The golden files capture exit codes, stdout, stderr, and output files from the Python CLI for 18 cases. The parity
   script runs each case against the TypeScript CLI, compares output files byte for byte, and applies the configured
   stdout and stderr comparison rules. All 18 cases passed on 2026-12-04.

   [Golden generator](parity/generate_golden.py) &Acirc;&middot; [Case definitions](parity/cases.json)
   &Acirc;&middot; [Parity checker](parity/check.mjs)
   &Acirc;&middot; [Example golden report](parity/golden/output-csv/output/report)

7. **What are the current limits?**

   The CLI takes local CSV and XLSX files, and the XLSX reader uses only the first worksheet. Formula cells are flagged
   during validation, and displayed zero padding is lost when the spreadsheet stores the cell as a number. Email and
   date checks use the limited formats described in the README.

   [Reader dispatch](src/readers.ts#L35) &Acirc;&middot; [XLSX tests](test/xlsx.test.ts#L84)
   &Acirc;&middot; [README limitations](README.md#limitations)

8. **How do I run it locally?**

   Use Node.js 22.13 or newer, run `npm ci`, and build with `npm run build`. Run
   `node dist/src/cli.js validate samples/orders-invalid.csv --rules samples/rules.json` to see four errors and exit
   status 1. The README also has sample commands for invoice validation and reconciliation.

   [Node requirement and scripts](package.json) &Acirc;&middot; [README commands](README.md#example)
   &Acirc;&middot; [Invalid orders test](test/engine.test.ts#L20)

9. **What would you work on next?**

   I would add worksheet selection for XLSX inputs, keeping the first worksheet as the default. I would extend the
   existing multi-sheet test to check that selecting another sheet changes which rows and errors appear in the report.

   [XLSX reader](src/xlsx.ts#L104) &Acirc;&middot; [Existing multi-sheet test](test/xlsx.test.ts#L92)
