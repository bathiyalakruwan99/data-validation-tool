import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, TestContext } from "node:test";
import { assertErrorMessage, report, runCli, samples, tempDirectory, writeJson } from "./helpers";

function runCsv(t: TestContext, data: string, config: object) {
  const directory = tempDirectory(t);
  const source = join(directory, "input.csv");
  const rules = join(directory, "rules.json");
  writeFileSync(source, data);
  writeJson(rules, config);
  return runCli(source, rules);
}

test("shipments sample", () => {
  const result = runCli(join(samples, "shipments.csv"), join(samples, "shipments-rules.json"));
  equal(result.code, 1);
  equal(result.stderr, "");
  const data = report(result.stdout);
  equal(data.records, 4);
  equal(data.error_count, 3);
  deepStrictEqual(data.errors.map(error => [error.record, error.row, error.column, error.column_index, error.rule]), [
    [2, 3, "ship_date", 2, "cross_field:less_or_equal"],
    [3, 4, "ship_date", 2, "date_format"],
    [4, 5, "weight_kg", 4, "cross_field:less_or_equal"],
  ]);
  equal(data.errors[0].reason, "ship_date (2026-01-05) must be <= delivery_date (2026-01-03)");
});

for (const [rule, kind, value, exitCode] of [
  ["less_or_equal", "number", "10", 0],
  ["less_than", "number", "10", 1],
  ["equal", "text", "same", 0],
  ["not_equal", "text", "same", 1],
] as const) {
  test("equal value boundary: " + rule, t => {
    const result = runCsv(t, "left,right\n" + value + "," + value + "\n", {
      cross_field: [{ rule, left: "left", right: "right", as: kind }],
    });
    equal(result.code, exitCode);
    deepStrictEqual(report(result.stdout).errors.map(error => error.rule), exitCode ? ["cross_field:" + rule] : []);
  });
}

test("custom date pattern and optional blank", t => {
  const pattern = "%d/%m/%Y %H:%M:%S";
  const result = runCsv(t, "start,end\n31/01/2026 12:00:00,01/02/2026 11:00:00\n, \n", {
    date_formats: { start: pattern, end: pattern },
    cross_field: [{ rule: "less_than", left: "start", right: "end", as: "date", date_format: pattern }],
  });
  equal(result.code, 0);
  const data = report(result.stdout);
  equal(data.records, 2);
  deepStrictEqual(data.errors, []);
});

for (const config of [
  { date_formats: { day: "%Y-%j" } },
  { cross_field: [{ rule: "equal", left: "day", right: "day", as: "date", date_format: "%Y-%j" }] },
]) {
  test("disallowed date directive: " + Object.keys(config)[0], t => {
    assertErrorMessage(runCsv(t, "day\n2026-001\n", config), "%j");
  });
}

for (const [source, exitCode] of [["known\n", 2], ["", 0]] as const) {
  test("unknown cross column only when header exists: " + (source ? "header" : "empty"), t => {
    const result = runCsv(t, source, {
      cross_field: [{ rule: "equal", left: "known", right: "missing", as: "text" }],
    });
    equal(result.code, exitCode);
    if (exitCode === 2) {
      equal(result.stdout, "");
      ok(result.stderr.includes("unknown column 'missing'"));
    } else {
      equal(result.stderr, "");
      deepStrictEqual(report(result.stdout).errors, []);
    }
  });
}
