import { equal } from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { assertInputError, report, runCli, tempDirectory } from "./helpers";

const rules = "samples/rules.json";

for (const [name, status, count] of [["valid", 0, 0], ["invalid", 1, 4]] as const) {
  test("sample exit codes: " + name, () => {
    const file = "samples/orders-" + name + ".csv";
    const result = runCli(file);
    equal(result.code, status);
    equal(result.stderr, "");
    const data = report(result.stdout);
    equal(data.file, file);
    equal(data.rules_file, rules);
    equal(data.valid, status === 0);
    equal(data.error_count, count);
  });
}

test("missing file", t => {
  assertInputError(runCli(join(tempDirectory(t), "missing.csv")));
});

test("malformed CSV", t => {
  const data = join(tempDirectory(t), "malformed.csv");
  writeFileSync(data, 'order_id\n"unfinished');
  assertInputError(runCli(data));
});

for (const rulesText of ["{", '{"unknown": []}', '{"types": {"quantity": "float"}}', '{"formats": {"email": "website"}}']) {
  test("invalid rules: " + rulesText, t => {
    const invalid = join(tempDirectory(t), "rules.json");
    writeFileSync(invalid, rulesText);
    assertInputError(runCli("samples/orders-valid.csv", invalid));
  });
}

test("output file", t => {
  const output = join(tempDirectory(t), "report.json");
  const result = runCli("samples/orders-invalid.csv", rules, "--format", "json", "--output", output);
  equal(result.code, 1);
  equal(result.stdout, "");
  equal(result.stderr, "");
  equal(report(readFileSync(output, "utf8")).error_count, 4);
});
