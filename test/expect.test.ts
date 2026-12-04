import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { assertExpectedMatch, expected, report, rules, runCli, samples, tempDirectory, writeJson } from "./helpers";

function runExpect(path: string, ...options: string[]) {
  return runCli(join(samples, "orders-invalid.csv"), rules, "--expect", path, ...options);
}

test("expected errors match", () => {
  const result = runExpect(expected);
  assertExpectedMatch(result);
  equal(result.stderr, "");
});

test("mismatch reports both lists", t => {
  const entries = JSON.parse(readFileSync(expected, "utf8"));
  const actualOnly = entries.pop();
  const expectedOnly = { ...actualOnly, rule: "required" };
  const path = join(tempDirectory(t), "expected.json");
  writeJson(path, [...entries, expectedOnly]);
  const result = runExpect(path);
  equal(result.code, 1);
  equal(result.stderr, "");
  deepStrictEqual(JSON.parse(result.stdout), { "expected-only": [expectedOnly], "actual-only": [actualOnly] });
});

test("expect ignores order and metadata but counts duplicates", t => {
  const entries = JSON.parse(readFileSync(expected, "utf8")) as object[];
  const path = join(tempDirectory(t), "expected.json");
  const reordered = [...entries].reverse().map(error => ({ ...error, reason: "ignored" }));
  writeJson(path, reordered);
  assertExpectedMatch(runExpect(path));

  writeJson(path, [...reordered, entries[0]]);
  const result = runExpect(path);
  equal(result.code, 1);
  deepStrictEqual(JSON.parse(result.stdout), { "expected-only": [entries[0]], "actual-only": [] });
});

for (const content of [null, "[", "{}", '[{"record": 1}]']) {
  test("expected input errors: " + (content ?? "missing file"), t => {
    const path = join(tempDirectory(t), "expected.json");
    if (content !== null) writeFileSync(path, content);
    const result = runExpect(path);
    equal(result.code, 2);
    equal(result.stdout, "");
    ok(result.stderr.startsWith("error:"));
  });
}

test("expect can also save report", t => {
  const path = join(tempDirectory(t), "report.json");
  assertExpectedMatch(runExpect(expected, "--output", path));
  equal(report(readFileSync(path, "utf8")).error_count, 4);
});
