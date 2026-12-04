import { deepStrictEqual, equal } from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { zipSync, strToU8 } from "fflate";
import { validate } from "../src/engine";
import { readFile, xlsxText } from "../src/readers";
import { assertErrorMessage, assertInputError, rules, runCli, runReconcileCli, samples, tempDirectory, writeJson } from "./helpers";

type Cell = string | number | boolean | { date: string } | { shared: string } | { style: number } | { numeric: string };
const spreadsheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relations = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function xmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function workbook(path: string, sheets: Cell[][][]): void {
  const files: Record<string, string> = {};
  const strings: string[] = [];
  const overrides: string[] = [];
  const links: string[] = [];
  const sheetList: string[] = [];

  function part(name: string, body: string, contentType: string, relation?: string): void {
    files["xl/" + name] = body;
    overrides.push('<Override PartName="/xl/' + name + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.' + contentType + '+xml"/>');
    if (relation) links.push('<Relationship Id="rId' + (links.length + 1) + '" Type="' + relations + "/" + relation + '" Target="' + name + '"/>');
  }

  for (const [sheetIndex, rows] of sheets.entries()) {
    const name = "sheet" + (sheetIndex + 1);
    sheetList.push('<sheet name="' + name + '" sheetId="' + (sheetIndex + 1) + '" r:id="rId' + (links.length + 1) + '"/>');
    const lastColumn = String.fromCharCode(64 + Math.max(...rows.map(row => row.length)));
    const data = rows.map((cells, row) => {
      const items = cells.map((cell, column) => {
        const ref = String.fromCharCode(65 + column) + (row + 1);
        const tag = '<c r="' + ref + '"';
        if (typeof cell === "string") return tag + ' t="inlineStr"><is><t xml:space="preserve">' + xmlText(cell) + "</t></is></c>";
        if (typeof cell === "number") return tag + ' t="n"><v>' + cell + "</v></c>";
        if (typeof cell === "boolean") return tag + ' t="b"><v>' + Number(cell) + "</v></c>";
        if ("date" in cell) return tag + ' t="d"><v>' + cell.date + "</v></c>";
        if ("numeric" in cell) return tag + ' t="n"><v>' + xmlText(cell.numeric) + "</v></c>";
        if ("style" in cell) return tag + ' s="' + cell.style + '"/>';
        const index = strings.push(cell.shared) - 1;
        return tag + ' t="s"><v>' + index + "</v></c>";
      });
      return '<row r="' + (row + 1) + '">' + items.join("") + "</row>";
    });
    part("worksheets/" + name + ".xml", '<worksheet xmlns="' + spreadsheet + '"><dimension ref="A1:' +
      lastColumn + rows.length + '"/><sheetData>' + data.join("") + "</sheetData></worksheet>", "worksheet", "worksheet");
  }

  part("workbook.xml", '<workbook xmlns="' + spreadsheet + '" xmlns:r="' + relations + '"><sheets>' +
    sheetList.join("") + "</sheets></workbook>", "sheet.main");
  if (strings.length) {
    part("sharedStrings.xml", '<sst xmlns="' + spreadsheet + '">' +
      strings.map(value => "<si><t>" + xmlText(value) + "</t></si>").join("") + "</sst>", "sharedStrings", "sharedStrings");
  }
  if (sheets.some(rows => rows.some(row => row.some(cell => typeof cell === "object" && "style" in cell)))) {
    part("styles.xml", '<styleSheet xmlns="' + spreadsheet + '"><cellXfs count="2">' +
      '<xf numFmtId="0"/><xf numFmtId="49"/></cellXfs></styleSheet>', "styles", "styles");
  }
  const relationshipRoot = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
  files["xl/_rels/workbook.xml.rels"] = relationshipRoot + links.join("") + "</Relationships>";
  files["_rels/.rels"] = relationshipRoot +
    '<Relationship Id="rId1" Type="' + relations + '/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  files["[Content_Types].xml"] = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    overrides.join("") + "</Types>";
  writeFileSync(path, zipSync(Object.fromEntries(Object.entries(files).map(([name, value]) => [name, strToU8(value)]))));
}

test("XLSX invalid sample matches CSV", () => {
  const csv = validate(join(samples, "orders-invalid.csv"), rules);
  const xlsx = validate(join(samples, "orders-invalid.xlsx"), rules);
  equal(xlsx.records, csv.records);
  equal(csv.records, 4);
  const keys = (report: typeof csv) => new Set(report.errors.map(error => JSON.stringify([error.record, error.row, error.column, error.rule])));
  deepStrictEqual(keys(xlsx), keys(csv));
});

test("formula cell short circuits other rules", () => {
  const result = validate(join(samples, "orders-formula.xlsx"), rules);
  equal(result.records, 2);
  deepStrictEqual(result.errors.map(error => [error.record, error.row, error.column, error.rule, error.value]), [
    [2, 3, "quantity", "formula_not_allowed", "=1+1"],
  ]);
});

test("XLSX values and physical rows", t => {
  const path = join(tempDirectory(t), "cells.XLSX");
  workbook(path, [[
    ["text", "int", "float", "true", "false", "date", "midnight", "datetime"],
    [],
    [{ shared: "007" }, 10.0, 4.5, true, false, { date: "2024-02-29" },
      { date: "2024-02-29T00:00:00" }, { date: "2024-02-29T15:04:05" }],
    [],
    [{ style: 1 }],
  ], [["Ignored"]]]);

  deepStrictEqual([...readFile(path)], [
    [1, ["text", "int", "float", "true", "false", "date", "midnight", "datetime"]],
    [2, Array<string>(8).fill("")],
    [3, ["007", "10", "4.5", "true", "false", "2024-02-29", "2024-02-29", "2024-02-29T15:04:05"]],
  ]);
});

test("money and reconciliation read stored decimals from XLSX numeric cells", t => {
  const directory = tempDirectory(t);
  const path = join(directory, "exact.xlsx");
  const csv = join(directory, "exact.csv");
  const config = join(directory, "rules.json");
  const columns = ["id", "quantity", "price", "gross", "tax", "total", "currency"];
  const declared = "9007199254740993.01";
  const row = ["X", 1, { numeric: "9.007199254740993005e15" }, { numeric: declared }, 0, declared, "USD"];
  workbook(path, [[columns, row]]);
  writeFileSync(csv, columns.join(",") + "\nX,1,9007199254740993.005," + declared + ",0," + declared + ",USD\n");
  writeJson(config, { money: {
    invoice_id: "id", quantity: "quantity", unit_price: "price", line_total: "gross",
    tax: "tax", default_tax_rate: 0, invoice_total: "total", currency: "currency",
  } });
  const result = runCli(path, config);
  equal(result.code, 0);
  equal(result.stderr, "");
  const reconciled = runReconcileCli(path, csv, "--key", "id", "--compare", "price=price", "--compare", "gross=gross");
  equal(reconciled.code, 0);
  equal(reconciled.stderr, "");
});

test("integral float conversion", () => {
  equal(xlsxText(10.0), "10");
});

for (const suffix of [".csv", ".xlsx"]) {
  test("blanks run only the required check: " + suffix, t => {
    const directory = tempDirectory(t);
    const data = join(directory, "blanks" + suffix);
    const rulesFile = join(directory, "rules.json");
    writeJson(rulesFile, {
      required: ["required"],
      types: { optional: "integer", required: "integer" },
      minimum: { optional: 1 },
      formats: { email: "email" },
      unique: ["optional", "email"],
    });
    const rows = [
      ["id", "optional", "required", "email"],
      ["first", "", "", ""],
      ["second", "", "1", ""],
      ["third", "  ", "   ", "  "],
    ];
    if (suffix === ".xlsx") workbook(data, [rows]);
    else writeFileSync(data, rows.map(row => row.join(",")).join("\n"));

    const result = validate(data, rulesFile);
    deepStrictEqual(result.errors.map(error => [error.row, error.column, error.rule, error.value]), [
      [2, "required", "required", ""], [4, "required", "required", "   "],
    ]);
  });
}

for (const [name, message] of [["orders.txt", "Unsupported input extension"], ["broken.xlsx", "Invalid XLSX file"]]) {
  test("input error: " + name, t => {
    const path = join(tempDirectory(t), name);
    writeFileSync(path, "not a workbook");
    const result = runCli(path, rules);
    assertInputError(result);
    assertErrorMessage(result, message);
  });
}
