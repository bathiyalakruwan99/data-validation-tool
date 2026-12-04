import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, TestContext } from "node:test";
import { validate } from "../src/engine";
import { expected, pickErrors, readJson, report, rules, samples, tempDirectory, writeJson } from "./helpers";

function validateCsv(t: TestContext, csvText: string, config?: object) {
  const directory = tempDirectory(t);
  const data = join(directory, "orders.csv");
  writeFileSync(data, csvText);
  let rulesFile = rules;
  if (config !== undefined) {
    rulesFile = join(directory, "rules.json");
    writeJson(rulesFile, config);
  }
  return report(validate(data, rulesFile).toJson());
}

test("invalid sample", () => {
  const data = report(validate(join(samples, "orders-invalid.csv"), rules).toJson());
  equal(data.records, 4);
  equal(data.valid, false);
  equal(data.error_count, 4);
  deepStrictEqual(pickErrors(data.errors), readJson(expected));
});

test("valid sample", () => {
  const data = validate(join(samples, "orders-valid.csv"), rules);
  equal(data.records, 2);
  deepStrictEqual(data.errors, []);
});

test("missing email header", t => {
  const data = validateCsv(t, "order_id,customer,quantity\nORD-001,Customer A,10\nORD-002,Customer B,5\n");
  equal(data.records, 2);
  equal(data.errors.length, 1);
  const { record, row, column, rule } = data.errors[0];
  deepStrictEqual([record, row, column, rule], [null, 1, "email", "required_column"]);
});

for (const [value, rule] of [["abc", "type:integer"], ["", "required"], ["   ", "required"]]) {
  test("integer and required rules: " + JSON.stringify(value), t => {
    const data = validateCsv(t, "order_id,customer,quantity,email\nA,Customer," + value + ",a@example.com\n");
    deepStrictEqual(data.errors.map(error => [error.rule, error.value]), [[rule, value]]);
  });
}

test("leading zeros are preserved in range error", t => {
  const data = validateCsv(t, "quantity\n007\n", { types: { quantity: "integer" }, maximum: { quantity: 6 } });
  deepStrictEqual(data.errors.map(error => [error.rule, error.value]), [["maximum", "007"]]);
});

test("first duplicate record is reported for each later occurrence", t => {
  const data = validateCsv(t, "order_id\n007\n007\n007\n", { unique: ["order_id"] });
  deepStrictEqual(data.errors.map(error => [error.record, error.rule]), [[2, "unique"], [3, "unique"]]);
  ok(data.errors.every(error => error.reason.includes("record 1")));
});

test("ragged rows and multiline physical rows", t => {
  const data = validateCsv(t, 'a,b\n"two\nlines",ok\nshort\nextra,cell,here\n', {});
  equal(data.records, 3);
  deepStrictEqual(data.errors.map(error => [error.record, error.row, error.rule]), [[2, 4, "row_length"], [3, 5, "row_length"]]);
});

for (const text of ["", "\ufefforder_id,customer,quantity,email\n"]) {
  test("zero records: " + (text ? "BOM and header" : "empty"), t => {
    const data = validateCsv(t, text, {});
    equal(data.valid, true);
    equal(data.records, 0);
  });
}

test("decimal dates and range ordering", t => {
  const data = validateCsv(t, "total,day,other\n+.5,2024-02-29,-1\ninvalid,2023-02-29,2\n", {
    types: { total: "number", day: "date" }, minimum: { total: 1, other: 0 },
  });
  deepStrictEqual(data.errors.map(error => [error.row, error.column_index, error.rule]), [
    [2, 1, "minimum"], [2, 3, "minimum"], [3, 1, "type:number"], [3, 2, "type:date"],
  ]);
});

test("value is truncated in report", t => {
  const data = validateCsv(t, "quantity\n" + "x".repeat(110) + "\n", { types: { quantity: "integer" } });
  equal(data.errors[0].value, "x".repeat(100));
});
