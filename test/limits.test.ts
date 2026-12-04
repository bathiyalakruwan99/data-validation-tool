import { equal } from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, TestContext } from "node:test";
import { assertErrorMessage, report, runCli, tempDirectory } from "./helpers";

function runLimited(t: TestContext, data: string, limits: string) {
  const directory = tempDirectory(t);
  const source = join(directory, "input.csv");
  const rules = join(directory, "rules.json");
  writeFileSync(source, Buffer.from(data));
  writeFileSync(rules, '{"limits": ' + limits + '}');
  return runCli(source, rules);
}

test("row limit stops before later malformed row", t => {
  const result = runLimited(t, 'header\nfirst\nsecond\n"unterminated', '{"max_rows": 1}');
  assertErrorMessage(result, "max_rows (1 data rows)");
});

test("file size checked before CSV parsing", t => {
  const result = runLimited(t, 'header\n"unterminated', '{"max_file_mb": 0.000001}');
  assertErrorMessage(result, "max_file_mb");
});

test("exact limits pass and multiline record counts once", t => {
  const data = 'header\n"first\ncontinued"\n';
  const result = runLimited(t, data, JSON.stringify({ max_rows: 1, max_file_mb: Buffer.byteLength(data) / 1024 ** 2 }));
  equal(result.code, 0);
  equal(report(result.stdout).records, 1);
});

for (const [limits, name] of [
  ['{"max_rows": 1.0}', "max_rows"],
  ['{"max_rows": -1}', "max_rows"],
  ['{"max_file_mb": true}', "max_file_mb"],
]) {
  test("invalid limits are configuration errors: " + limits, t => {
    assertErrorMessage(runLimited(t, "header\n", limits), "limits." + name);
  });
}
