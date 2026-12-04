import { deepStrictEqual, equal } from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseCsv } from "../src/csv";
import { Report, ValidationError } from "../src/report";
import { rules, runCli, samples, tempDirectory } from "./helpers";

const columns = ["record", "row", "column", "column_index", "rule", "value", "reason"];

test("CSV export round trips with formula protection", t => {
  const values = ['=HYPERLINK("https://example.com","link")', "+1", "-2", "@x",
    "\ttab", "\rcarriage", "line\rbreak", "ordinary"];
  const directory = tempDirectory(t);
  const data = join(directory, "input.csv");
  const rulesFile = join(directory, "rules.json");
  const target = join(directory, "report.csv");
  // Quote each source value independently so the round trip exercises the report writer.
  writeFileSync(data, "@amount\r\n" + values.map(value => '"' + value.replace(/"/g, '""') + '"\r\n').join(""));
  writeFileSync(rulesFile, '{"types": {"@amount": "integer"}, "minimum": {"@amount": 2}}');

  const result = runCli(data, rulesFile, "--format", "csv", "--output", target);
  equal(result.code, 1);
  deepStrictEqual([result.stdout, result.stderr], ["", ""]);
  const bytes = readFileSync(target);
  deepStrictEqual(bytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
  const [header, ...rows] = [...parseCsv(bytes.subarray(3).toString("utf8"))].map(([, cells]) => cells);
  deepStrictEqual(header, columns);
  deepStrictEqual(rows.map(row => row[0]), Array.from({ length: 8 }, (_, index) => String(index + 1)));
  deepStrictEqual(rows.map(row => row[2]), Array<string>(8).fill("'@amount"));
  deepStrictEqual(rows.map(row => row[5]), [...values.slice(0, 6).map(value => "'" + value), ...values.slice(6)]);
});

test("CSV stdout matches file bytes", t => {
  const target = join(tempDirectory(t), "report.csv");
  const file = join(samples, "orders-invalid.csv");
  equal(runCli(file, rules, "--format", "csv", "--output", target).code, 1);
  const result = runCli(file, rules, "--format", "csv");
  equal(result.code, 1);
  deepStrictEqual(result.stderrBytes, Buffer.alloc(0));
  deepStrictEqual(result.stdoutBytes, readFileSync(target));
});

test("report formats protect every field only in CSV", () => {
  const error = new ValidationError(null, 1, "@column", null, "+rule", "=value", "-reason");
  const report = new Report("input.csv", "rules.json", 1, [error]);
  deepStrictEqual([...parseCsv(report.toCsv())].map(([, cells]) => cells), [
    columns, ["", "1", "'@column", "", "'+rule", "'=value", "'-reason"],
  ]);
  deepStrictEqual(JSON.parse(report.toJson()), {
    file: "input.csv",
    rules_file: "rules.json",
    records: 1,
    valid: false,
    error_count: 1,
    errors: [{
      record: null, row: 1, column: "@column", column_index: null,
      rule: "+rule", value: "=value", reason: "-reason",
    }],
  });
});
