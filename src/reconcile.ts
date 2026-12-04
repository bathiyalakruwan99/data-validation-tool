import { csvRow } from "./csv";
import { decimalConstant, parseDecimal, withinTolerance, zero } from "./exact-decimal";
import { isBlank, jsonDumps, repr } from "./python";
import { inputExtension, readFile } from "./readers";
import { csvField } from "./report";

type Side = "left" | "right";
type ColumnPair = [left: string, right: string];

interface ReconcileOptions {
  left: string;
  right: string;
  key: string;
  compare: ColumnPair[];
  tolerance?: string;
  format: "json" | "csv";
}

interface Cell {
  value: string;
  stored: boolean;
}

interface Entry {
  record: number;
  row: number;
  values: Cell[];
  duplicate: boolean;
}

interface Difference {
  rule: "missing_in_left" | "missing_in_right" | "duplicate_key" | "value_mismatch";
  side: Side;
  key: string;
  record: number;
  row: number;
  column: string;
  value: string;
  right_column: string | null;
  right_value: string | null;
}

function indexInput(path: string, side: Side, key: string, columns: string[], errors: Difference[]) {
  const rows = readFile(path, {}, true);
  const entries = new Map<string, Entry>();
  const rejectFormulas = inputExtension(path) === ".xlsx";
  let records = 0;
  try {
    const first = rows.next();
    const header = first.done ? [] : first.value[1];
    const [keyIndex, ...compareIndexes] = [key, ...columns].map(column => {
      const index = header.indexOf(column);
      if (index === -1) throw new Error(side + " input is missing column " + repr(column));
      if (index !== header.lastIndexOf(column)) throw new Error(side + " input has ambiguous column " + repr(column));
      return index;
    });

    for (const [row, cells, storedNumbers] of rows) {
      records++;
      if (cells.length !== header.length) throw new Error(side + " input row " + row + " has the wrong number of cells");
      const value = storedNumbers?.get(keyIndex) ?? cells[keyIndex];
      const invalid = (text: string) => rejectFormulas && text.startsWith("=");
      if (isBlank(value) || invalid(value)) throw new Error(side + " input row " + row + " has a blank or formula key");
      const values = compareIndexes.map(index => {
        const raw = storedNumbers?.get(index);
        const value = raw ?? cells[index];
        if (invalid(value)) throw new Error(side + " input row " + row + " has a formula in " + repr(header[index]));
        return { value, stored: raw !== undefined };
      });

      const first = entries.get(value);
      if (!first) entries.set(value, { record: records, row, values, duplicate: false });
      else {
        first.duplicate = true;
        errors.push({ rule: "duplicate_key", side, key: value, record: records, row, column: key, value, right_column: null, right_value: null });
      }
    }
  } finally {
    rows.return(undefined);
  }
  return { records, entries };
}

function equalValues(left: Cell, right: Cell, tolerance: ReturnType<typeof decimalConstant>): boolean {
  if (left.value === right.value) return true;
  const leftNumber = parseDecimal(left.value, left.stored);
  const rightNumber = parseDecimal(right.value, right.stored);
  return leftNumber !== undefined && rightNumber !== undefined && withinTolerance(leftNumber, rightNumber, tolerance);
}

function reconcile(options: ReconcileOptions) {
  const { left, right, key, compare } = options;
  const tolerance = options.tolerance === undefined ? zero : decimalConstant(options.tolerance, "--tolerance");
  const errors: Difference[] = [];
  const leftInput = indexInput(left, "left", key, compare.map(pair => pair[0]), errors);
  const rightInput = indexInput(right, "right", key, compare.map(pair => pair[1]), errors);

  const missing = (side: Side, value: string, entry: Entry): Difference => ({
    rule: side === "left" ? "missing_in_right" : "missing_in_left",
    side, key: value, record: entry.record, row: entry.row, column: key, value, right_column: null, right_value: null,
  });
  for (const [value, first] of leftInput.entries) {
    const second = rightInput.entries.get(value);
    if (!second) errors.push(missing("left", value, first));
    else if (!first.duplicate && !second.duplicate) {
      compare.forEach(([column, rightColumn], index) => {
        const firstCell = first.values[index];
        const secondCell = second.values[index];
        if (!equalValues(firstCell, secondCell, tolerance)) {
          errors.push({
            rule: "value_mismatch", side: "left", key: value, record: first.record, row: first.row,
            column, value: firstCell.value, right_column: rightColumn, right_value: secondCell.value,
          });
        }
      });
    }
  }
  for (const [value, entry] of rightInput.entries) {
    if (!leftInput.entries.has(value)) errors.push(missing("right", value, entry));
  }

  return { left, right, left_records: leftInput.records, right_records: rightInput.records, valid: errors.length === 0, error_count: errors.length, errors };
}

const help = "usage: reconcile <left> <right> --key <col> [--compare left_col=right_col ...] [--tolerance 0.01] [--format json|csv]\n";
const csvColumns: (keyof Difference)[] = ["rule", "side", "key", "record", "row", "column", "value", "right_column", "right_value"];

function parseArgs(argv: readonly string[]): ReconcileOptions | undefined {
  const paths: string[] = [];
  const compare: ColumnPair[] = [];
  let key: string | undefined;
  let tolerance: string | undefined;
  let format: "json" | "csv" = "json";
  let positional = false;

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (positional || !arg.startsWith("-")) {
      paths.push(arg);
      continue;
    }
    if (arg === "--") {
      positional = true;
      continue;
    }
    if (arg === "-h" || arg === "--help") return undefined;
    const equals = arg.indexOf("=");
    const flag = equals === -1 ? arg : arg.slice(0, equals);
    if (!["--key", "--compare", "--tolerance", "--format"].includes(flag)) throw new Error("unrecognized argument: " + flag);
    const value = equals === -1 ? argv[++index] : arg.slice(equals + 1);
    if (value === undefined || (equals === -1 && value.startsWith("--"))) throw new Error(flag + " requires a value");

    switch (flag) {
      case "--key":
        key = value;
        break;
      case "--compare": {
        let pair = value;
        while (true) {
          const [left, right, extra] = pair.split("=");
          if (isBlank(left) || right === undefined || isBlank(right) || extra !== undefined) {
            throw new Error("--compare requires left_col=right_col");
          }
          compare.push([left, right]);
          const next = argv[index + 1];
          if (paths.length !== 2 || next === undefined || next.startsWith("-") || !next.includes("=")) break;
          pair = argv[++index];
        }
        break;
      }
      case "--tolerance":
        tolerance = value;
        break;
      case "--format":
        if (value !== "json" && value !== "csv") throw new Error("--format must be json or csv");
        format = value;
        break;
    }
  }
  if (paths.length !== 2 || key === undefined || isBlank(key)) throw new Error("reconcile requires two input paths and --key <col>");
  return { left: paths[0], right: paths[1], key, compare, tolerance, format };
}

export function runReconcile(argv: readonly string[]): number {
  const options = parseArgs(argv);
  if (!options) {
    process.stdout.write(help);
    return 0;
  }
  const report = reconcile(options);
  const output = options.format === "json" ? jsonDumps(report) + "\n"
    : "\ufeff" + csvRow(csvColumns) + report.errors.map(error => csvRow(csvColumns.map(column => csvField(error[column])))).join("");
  process.stdout.write(output);
  return Number(report.errors.length > 0);
}
