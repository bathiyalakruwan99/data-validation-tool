import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { unzipSync } from "fflate";
import type { InputRow } from "./readers";
import { child, children, parseXml, XmlElement } from "./xml";

function partPath(owner: string, target: string): string {
  return target.startsWith("/") ? target.slice(1) : posix.join(posix.dirname(owner), target);
}

function richText(element: XmlElement | undefined): string {
  return (child(element, "t")?.text ?? "") + children(element, "r").map(run => child(run, "t")?.text ?? "").join("");
}

function columnNumber(reference: string): number {
  let number = 0;
  for (const char of reference.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? "") {
    number = number * 26 + char.charCodeAt(0) - 64;
  }
  return number;
}

function columnName(index: number): string {
  let name = "";
  while (index > 0) {
    index--;
    name = String.fromCharCode(65 + index % 26) + name;
    index = Math.floor(index / 26);
  }
  return name;
}

export function xlsxText(value: string | number | bigint | boolean | null): string {
  if (value === null) return "";
  if (typeof value !== "number") return String(value);
  if (!Number.isFinite(value)) return Number.isNaN(value) ? "nan" : value < 0 ? "-inf" : "inf";
  if (Number.isInteger(value)) return BigInt(value).toString();
  if (value !== 0 && Math.abs(value) < 0.0001) {
    const [mantissa, exponent] = value.toExponential().split("e-");
    return mantissa + "e-" + exponent.padStart(2, "0");
  }
  return String(value);
}

function isoDateText(value: string): string {
  const match = /^(?:(\d{4}-\d{2}-\d{2})(?:T|$))?(?:(\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?)?/.exec(value);
  const [, date, hourMinute, seconds = "00", fraction = ""] = match!;
  if (!date && !hourMinute) throw new Error("Invalid datetime value " + value);
  const micros = fraction.padEnd(6, "0");
  const time = hourMinute + ":" + seconds + (Number(micros) ? "." + micros : "");
  if (!date) return time;
  return !hourMinute || time === "00:00:00" ? date : date + "T" + time;
}

function serialDate(value: number, date1904: boolean, duration: boolean): string {
  const dayMs = 86_400_000;
  const day = Math.floor(value);
  const milliseconds = (value - day) * dayMs;
  const lower = Math.floor(milliseconds);
  const rounded = milliseconds - lower === 0.5 ? lower + lower % 2 : Math.round(milliseconds);
  const adjusted = !date1904 && value > 0 && value < 60 ? day + 1 : day;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const iso = new Date(epoch + adjusted * dayMs + rounded).toISOString();
  const [date, utc] = iso.slice(0, -1).split("T");
  const time = utc.replace(/\.(\d{3})$/, (_, ms: string) => ms === "000" ? "" : "." + ms + "000");
  if (duration) {
    const days = day + Math.floor(rounded / dayMs);
    return (days ? days + (Math.abs(days) === 1 ? " day, " : " days, ") : "") + time.replace(/^0/, "");
  }
  if (value >= 0 && value < 1 && rounded < dayMs) return time;
  return time === "00:00:00" ? date : date + "T" + time;
}

function dateStyles(styles: XmlElement | undefined): Map<number, "date" | "duration"> {
  const formats = new Map(children(child(styles, "numFmts"), "numFmt")
    .map(format => [Number(format.attributes.numFmtId), format.attributes.formatCode ?? ""]));
  const result = new Map<number, "date" | "duration">();
  children(child(styles, "cellXfs"), "xf").forEach((style, index) => {
    const id = Number(style.attributes.numFmtId ?? 0);
    const format = (formats.get(id) ?? "").split(";")[0].replace(/"[^"]*"|\\.|[_*].|\[(?![hms]+\])[^\]]*\]/gi, "");
    if (id === 46 || /\[(?:h+|m+|s+)\]/i.test(format)) result.set(index, "duration");
    else if ((id >= 14 && id <= 22) || id === 45 || id === 47 || /[ymdhs]/i.test(format)) result.set(index, "date");
  });
  return result;
}

interface Formula {
  text: string;
  row: number;
  column: number;
}

function translateFormula(formula: Formula, row: number, column: number): string {
  return formula.text.replace(/"(?:""|[^"])*"|'(?:''|[^'])*'|\[[^\]]*\]|(?<![\w.])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w.!]|\s*\()/gi,
    (token, fixedColumn: string | undefined, letters: string, fixedRow: string, digits: string) => {
      if (fixedColumn === undefined) return token;
      const col = columnNumber(letters) + (fixedColumn ? 0 : column - formula.column);
      const line = Number(digits) + (fixedRow ? 0 : row - formula.row);
      if (col < 1 || line < 1) throw new Error("Formula out of range");
      return fixedColumn + columnName(col) + fixedRow + line;
    });
}

export function* readXlsx(path: string, keepStoredNumbers = false): Generator<InputRow> {
  const bytes = readFileSync(path);
  const sharedFormulas = new Map<string, Formula>();

  function readPart(name: string, required = true): XmlElement | undefined {
    let archive: Record<string, Uint8Array>;
    try {
      archive = unzipSync(bytes, { filter: file => file.name === name });
    } catch {
      throw new Error("File is not a zip file");
    }
    if (Object.hasOwn(archive, name)) {
      const buffer = archive[name];
      const encoding = buffer[0] === 0xff && buffer[1] === 0xfe ? "utf-16le"
        : buffer[0] === 0xfe && buffer[1] === 0xff ? "utf-16be" : "utf-8";
      return parseXml(new TextDecoder(encoding, { fatal: true }).decode(buffer));
    }
    if (required) throw new Error('"There is no item named \'' + name + '\' in the archive"');
  }

  try {
    const manifest = readPart("[Content_Types].xml");
    const overrides = children(manifest, "Override");
    const workbookPart = overrides.find(entry => /(?:spreadsheetml\.(?:sheet|template)|ms-excel\.(?:sheet|template)\.macroEnabled)\.main\+xml$/i
      .test(entry.attributes.ContentType ?? ""))?.attributes.PartName?.slice(1);
    if (!workbookPart) throw new Error("File contains no valid workbook part");

    const workbook = readPart(workbookPart);
    const relationsPart = posix.join(posix.dirname(workbookPart), "_rels", posix.basename(workbookPart) + ".rels");
    const relations = children(readPart(relationsPart, false), "Relationship");
    const sheet = children(child(workbook, "sheets"), "sheet").map(sheet => {
      const id = Object.entries(sheet.attributes).find(([name]) => name.endsWith(":id"))?.[1];
      return relations.find(relation => relation.attributes.Id === id);
    }).find(relation => relation?.attributes.Type?.endsWith("/worksheet"));
    if (!sheet?.attributes.Target) throw new Error("XLSX file has no worksheets.");

    const sharedPart = overrides.find(entry => entry.attributes.ContentType?.endsWith(".sharedStrings+xml"))?.attributes.PartName;
    const strings = sharedPart ? children(readPart(sharedPart.slice(1)), "si")
      .map(item => richText(item).replace(/x005F_/g, "")) : [];
    const styles = dateStyles(readPart("xl/styles.xml", false));
    const date1904 = ["1", "true"].includes(child(workbook, "workbookPr")?.attributes.date1904 ?? "");
    const worksheet = readPart(partPath(workbookPart, sheet.attributes.Target));
    const maxColumn = columnNumber(child(worksheet, "dimension")?.attributes.ref?.split(":").at(-1) ?? "");
    let previousRow = 0;
    let lastNonblankRow = 0;

    for (const row of children(child(worksheet, "sheetData"), "row")) {
      const rowNumber = Number(row.attributes.r ?? previousRow + 1);
      previousRow = rowNumber;
      const cells = Array<string>(maxColumn).fill("");
      const storedNumbers = keepStoredNumbers ? new Map<number, string>() : undefined;
      let column = 0;

      for (const cell of children(row, "c")) {
        column = cell.attributes.r ? columnNumber(cell.attributes.r) : column + 1;
        if (maxColumn && column > maxColumn) continue;
        const formula = child(cell, "f");
        const value = child(cell, "v")?.text ?? "";
        const kind = cell.attributes.t ?? "n";
        let text = value;

        if (formula) {
          const { t, si } = formula.attributes;
          text = "=" + formula.text;
          if (t === "shared" && si !== undefined) {
            const shared = sharedFormulas.get(si);
            if (shared) text = "=" + translateFormula(shared, rowNumber, column);
            else if (formula.text) sharedFormulas.set(si, { text: formula.text, row: rowNumber, column });
          }
        } else if (kind === "inlineStr") text = richText(child(cell, "is"));
        else if (value && kind === "s") text = strings[Number(value)] ?? "";
        else if (value && kind === "b") text = xlsxText(BigInt(value) !== 0n);
        else if (value && kind === "d") text = isoDateText(value);
        else if (value && kind === "n") {
          const style = styles.get(Number(cell.attributes.s ?? 0));
          const number = Number(value);
          if (style) text = Number.isFinite(number) && Math.abs(number) < 3_000_000 ? serialDate(number, date1904, style === "duration") : "#VALUE!";
          else {
            storedNumbers?.set(column - 1, value);
            text = /^[+-]?\d+$/.test(value) ? xlsxText(BigInt(value)) : xlsxText(number);
          }
        }
        while (cells.length < column) cells.push("");
        cells[column - 1] = text;
      }

      if (!cells.some(Boolean)) continue;
      for (let emptyRow = lastNonblankRow + 1; emptyRow < rowNumber; emptyRow++) {
        yield [emptyRow, Array<string>(cells.length).fill("")];
      }
      yield storedNumbers ? [rowNumber, cells, storedNumbers] : [rowNumber, cells];
      lastNonblankRow = rowNumber;
    }
  } catch (error) {
    const message = (error as Error).message;
    if (message === "XLSX file has no worksheets.") throw error;
    throw new Error("Invalid XLSX file: " + message);
  }
}
