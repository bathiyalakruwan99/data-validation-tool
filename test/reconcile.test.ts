import { deepStrictEqual, equal } from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseCsv } from "../src/csv";
import { assertErrorMessage, readJson, runReconcileCli, tempDirectory } from "./helpers";

const left = "samples/reconcile/orders.csv";
const right = "samples/reconcile/invoices.csv";
const args = ["--key", "order_id", "--compare", "order_total=invoice_total", "currency=currency", "--tolerance", "0.01"];

test("reconciliation sample agrees with the committed JSON report", () => {
  const result = runReconcileCli(left, right, ...args);
  equal(result.code, 1);
  equal(result.stderr, "");
  deepStrictEqual(JSON.parse(result.stdout), readJson("samples/reconcile/expected.json"));
});

test("reconciliation CSV has the same differences and protects spreadsheet fields", t => {
  const directory = tempDirectory(t);
  const a = join(directory, "a.csv");
  const b = join(directory, "b.csv");
  writeFileSync(a, "id,total\n@invoice,-1.25\n");
  writeFileSync(b, "id,total\n@invoice,-1.50\n");
  const result = runReconcileCli(a, b, "--key=id", "--compare=total=total", "--format=csv");
  equal(result.code, 1);
  equal(result.stderr, "");
  equal(result.stdout[0], "\ufeff");
  deepStrictEqual([...parseCsv(result.stdout.slice(1))].map(([, cells]) => cells), [
    ["rule", "side", "key", "record", "row", "column", "value", "right_column", "right_value"],
    ["value_mismatch", "left", "'@invoice", "1", "2", "total", "'-1.25", "total", "'-1.50"],
  ]);
});

test("reconciliation tolerance retains cents beyond floating-point and default decimal precision", t => {
  const directory = tempDirectory(t);
  const a = join(directory, "a.csv");
  const b = join(directory, "b.csv");
  writeFileSync(a, "id,left\n001,123456789012345678901234567890.05\n");
  writeFileSync(b, "id,right\n001,123456789012345678901234567890.06\n");
  const options = ["--key", "id", "--compare", "left=right"];
  const exact = runReconcileCli(a, b, ...options);
  equal(exact.code, 1);
  equal(JSON.parse(exact.stdout).errors[0].rule, "value_mismatch");
  const tolerant = runReconcileCli(a, b, ...options, "--tolerance", "0.01");
  equal(tolerant.code, 0);
  equal(tolerant.stderr, "");
  deepStrictEqual(JSON.parse(tolerant.stdout).errors, []);
});

test("key-only reconciliation matches exact text without comparing values", t => {
  const directory = tempDirectory(t);
  const a = join(directory, "a.csv");
  const b = join(directory, "b.csv");
  writeFileSync(a, "id,value\n001,one\n1,two\n");
  writeFileSync(b, "id,value\n001,different\n");
  const result = runReconcileCli(a, b, "--key", "id");
  equal(result.code, 1);
  const { errors } = JSON.parse(result.stdout);
  deepStrictEqual(errors.map(({ rule, key }: { rule: string; key: string }) => [rule, key]), [["missing_in_right", "1"]]);
  equal(runReconcileCli(a, a, "--key", "id").code, 0);
});

test("reconciliation reports invalid arguments and inputs with exit code 2", t => {
  assertErrorMessage(runReconcileCli(left, right), "requires two input paths and --key");
  assertErrorMessage(runReconcileCli(left, right, "--key", "order_id", "--compare", "order_total"), "requires left_col=right_col");
  assertErrorMessage(runReconcileCli(left, right, "--key", "order_id", "--tolerance", "-0.01"), "nonnegative decimal");
  assertErrorMessage(runReconcileCli(left, right, "--key", "missing"), "left input is missing column");
  assertErrorMessage(runReconcileCli(left, right, "--key", "order_id", "--compare", "order_total=missing"), "right input is missing column");
  const data = join(tempDirectory(t), "invalid.csv");
  writeFileSync(data, "order_id,order_id\n1,2\n");
  assertErrorMessage(runReconcileCli(data, right, "--key", "order_id"), "ambiguous column");
  writeFileSync(data, "order_id,total\n,2\n");
  assertErrorMessage(runReconcileCli(data, right, "--key", "order_id"), "blank or formula key");
  writeFileSync(data, "order_id,total\n3\n");
  assertErrorMessage(runReconcileCli(data, right, "--key", "order_id"), "wrong number of cells");
});
