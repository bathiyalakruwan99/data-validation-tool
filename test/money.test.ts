import { deepStrictEqual, equal, notEqual } from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseCsv } from "../src/csv";
import { assertErrorMessage, assertExpectedMatch, pickErrors, readJson, report, runCli, tempDirectory, writeJson } from "./helpers";

const directory = "samples/invoices";
const rulesFile = directory + "/rules.json";
const valid = directory + "/valid.csv";
const invalid = directory + "/invalid.csv";
const expected = directory + "/expected-errors.json";

const basicMoney = {
  invoice_id: "id", quantity: "qty", unit_price: "price", line_total: "gross",
  tax: "tax", invoice_total: "total", currency: "currency", default_tax_rate: "0.1",
};

test("valid invoice sample covers binary float traps and line-level rounding", () => {
  notEqual(0.1 + 0.2, 0.3);
  equal((1.005).toFixed(2), "1.00");
  equal(Math.round(1.005 * 100) / 100, 1);
  const result = runCli(valid, rulesFile);
  equal(result.code, 0);
  equal(result.stderr, "");
  equal(report(result.stdout).records, 7);
  deepStrictEqual(report(result.stdout).errors, []);
});

test("invalid invoice sample reports all seven money rules and supports --expect", () => {
  const result = runCli(invalid, rulesFile);
  equal(result.code, 1);
  equal(result.stderr, "");
  const actual = report(result.stdout);
  deepStrictEqual(pickErrors(actual.errors), readJson(expected));
  equal(new Set(actual.errors.map(error => error.rule)).size, 7);
  assertExpectedMatch(runCli(invalid, rulesFile, "--expect", expected));
});

test("invoice CSV errors use the existing export columns and identities", () => {
  const result = runCli(invalid, rulesFile, "--format", "csv");
  equal(result.code, 1);
  equal(result.stderr, "");
  equal(result.stdout[0], "\ufeff");
  const [header, ...rows] = [...parseCsv(result.stdout.slice(1))].map(([, values]) => values);
  deepStrictEqual(header, ["record", "row", "column", "column_index", "rule", "value", "reason"]);
  deepStrictEqual(rows.map(([record, row, column, , rule]) => ({ record: Number(record), row: Number(row), column, rule })), readJson(expected));
});

test("amount discounts are rounded before default-rate tax and tolerance accepts only the boundary", t => {
  const temp = tempDirectory(t);
  const data = join(temp, "invoice.csv");
  const config = join(temp, "rules.json");
  writeJson(config, { money: { ...basicMoney, default_tax_rate: 0.1, discount_amount: "discount", tolerance: "0.01" } });
  writeFileSync(data,
    "id,qty,price,gross,tax,total,currency,discount\n" +
    "I-1,1,1.055,1.05,0.11,1.05,USD,0.105\n" +
    "I-2,1,1.055,1.049999999999999999999999999,0.11,1.05,USD,0.105\n" +
    "I-3,1,1,1.00,0.00,0.00,USD,1.001\n");
  // Gross 1.06, discount 0.11, taxable 0.95, tax 0.10, total 1.05.
  const result = runCli(data, config);
  equal(result.code, 1);
  deepStrictEqual(pickErrors(report(result.stdout).errors), [
    { record: 2, row: 3, column: "gross", rule: "money:line_total" },
    { record: 3, row: 4, column: "discount", rule: "money:discount" },
  ]);
});

test("money reports missing cells and preserves calculations for other invoice groups", t => {
  const temp = tempDirectory(t);
  const data = join(temp, "invoice.csv");
  const config = join(temp, "rules.json");
  writeJson(config, { money: basicMoney });
  writeFileSync(data,
    "id,qty,price,gross,tax,total,currency\n" +
    "I-1,1,1,1,0.10,42,USD\n" +
    "I-1,,1,1,0.10,42,USD\n" +
    "I-2,1,1,1,0.10,42,USD\n" +
    ",-1,1,-1,-0.10,-1.10,\n");
  const result = runCli(data, config);
  equal(result.code, 1);
  deepStrictEqual(pickErrors(report(result.stdout).errors), [
    { record: 2, row: 3, column: "qty", rule: "money:input" },
    { record: 3, row: 4, column: "total", rule: "money:invoice_total" },
    { record: 4, row: 5, column: "id", rule: "money:input" },
    { record: 4, row: 5, column: "qty", rule: "money:negative" },
    { record: 4, row: 5, column: "currency", rule: "money:currency" },
  ]);
});

test("invalid money configuration is a CLI input error", t => {
  const config = join(tempDirectory(t), "rules.json");
  const cases: [unknown, string][] = [
    [null, "money must be an object"],
    [{ ...basicMoney, unknown: "column" }, "supported money fields"],
    [{ ...basicMoney, quantity: 1 }, "money.quantity must name a column"],
    [{ ...basicMoney, default_tax_rate: undefined }, "exactly one"],
    [{ ...basicMoney, tax_rate: "rate" }, "exactly one"],
    [{ ...basicMoney, default_tax_rate: "1.01" }, "between 0 and 1"],
    [{ ...basicMoney, tolerance: "-0.01" }, "nonnegative decimal"],
    [{ ...basicMoney, tolerance: true }, "nonnegative decimal"],
    [{ ...basicMoney, discount_percent: "p", discount_amount: "a" }, "only one"],
    [basicMoney, "unknown column 'id'"],
  ];
  for (const [money, message] of cases) {
    writeJson(config, { money });
    assertErrorMessage(runCli(valid, config), message);
  }
});
