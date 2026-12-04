import { closeSync, openSync, readSync, statSync } from "node:fs";
import { extname } from "node:path";
import { parseCsv } from "./csv";
import { Decimal, pathArgument } from "./python";
import { defaultMaxFileMb, defaultMaxRows } from "./rules";
import { readXlsx } from "./xlsx";

export { xlsxText } from "./xlsx";

export function inputExtension(path: string): string {
  const extension = extname(pathArgument(path));
  return extension === "." ? "" : extension.toLowerCase();
}

export function* readCsv(path: string): Generator<[row: number, cells: string[]]> {
  function* decode(): Generator<string> {
    const file = openSync(path, "r");
    try {
      const bytes = Buffer.alloc(8192);
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let count: number;
      while ((count = readSync(file, bytes, 0, bytes.length, null)) > 0) {
        yield decoder.decode(bytes.subarray(0, count), { stream: true });
      }
      yield decoder.decode();
    } finally {
      closeSync(file);
    }
  }
  yield* parseCsv(decode());
}

export type InputRow = [row: number, cells: string[], storedNumbers?: Map<number, string>];

export function* readFile(
  path: string,
  { maxRows = defaultMaxRows, maxFileMb = defaultMaxFileMb } = {},
  keepStoredNumbers = false,
): Generator<InputRow> {
  path = pathArgument(path);
  const extension = inputExtension(path);
  if (extension !== ".csv" && extension !== ".xlsx") {
    throw new Error("Unsupported input extension: " + (extension || "(none)") + ". Expected .csv or .xlsx.");
  }

  // Dividing the byte count by 2^20 is equivalent to multiplying by 5^20 / 10^20.
  const size = new Decimal((statSync(path, { bigint: true }).size * 5n ** 20n) + "e-20");
  if (size.compare(maxFileMb) > 0) throw new Error("Input file exceeds max_file_mb (" + maxFileMb + " MiB).");

  const rows = extension === ".csv" ? readCsv(path) : readXlsx(path, keepStoredNumbers);
  let indexAfterHeader = 0n;
  for (const row of rows) {
    if (indexAfterHeader++ > maxRows) throw new Error("Input exceeds max_rows (" + maxRows + " data rows).");
    yield row;
  }
}
