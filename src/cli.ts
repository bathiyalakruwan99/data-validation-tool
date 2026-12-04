import { writeFileSync } from "node:fs";
import { validate } from "./engine";
import { Decimal, jsonDumps, pathArgument, readJson, repr, singleLine } from "./python";
import { Report } from "./report";
import { runReconcile } from "./reconcile";

const errorKeys = ["record", "row", "column", "rule"] as const;
type ErrorKey = [record: bigint | null, row: bigint, column: string | null, rule: string];
type Counter = Map<string, { key: ErrorKey; count: number }>;

function increment(counter: Counter, key: ErrorKey): void {
  const id = jsonDumps(key);
  const existing = counter.get(id);
  if (existing) existing.count++;
  else counter.set(id, { key, count: 1 });
}

function expectedErrors(path: string): Counter {
  const entries = readJson(path, false, "invalid expected errors JSON");
  if (!Array.isArray(entries)) throw new Error("expected errors must be a JSON list");

  const errors: Counter = new Map();
  for (const [index, entry] of entries.entries()) {
    if (!(entry instanceof Map) || !errorKeys.every(key => entry.has(key))) {
      throw new Error("expected error " + (index + 1) + " must contain record, row, column, and rule");
    }
    const [record, row, column, rule] = errorKeys.map(key => entry.get(key));
    if ((record !== null && !(record instanceof Decimal && record.integerToken)) ||
        !(row instanceof Decimal && row.integerToken) ||
        (column !== null && typeof column !== "string") || typeof rule !== "string") {
      throw new Error("invalid record, row, column, or rule in expected error " + (index + 1));
    }
    increment(errors, [record === null ? null : BigInt(record.token), BigInt(row.token), column, rule]);
  }
  return errors;
}

function comparison(report: Report, path: string) {
  const expected = expectedErrors(path);
  const actual: Counter = new Map();
  for (const error of report.errors) {
    increment(actual, [error.record === null ? null : BigInt(error.record), BigInt(error.row), error.column, error.rule]);
  }
  function subtract(left: Counter, right: Counter) {
    const result = [];
    for (const [id, { key, count }] of left) {
      const remainder = count - (right.get(id)?.count ?? 0);
      for (let index = 0; index < remainder; index++) {
        result.push(Object.fromEntries(errorKeys.map((field, index) => [field, key[index]])));
      }
    }
    return result;
  }
  return { "expected-only": subtract(expected, actual), "actual-only": subtract(actual, expected) };
}

interface Arguments {
  file: string;
  rules: string;
  format: "json" | "csv";
  output?: string;
  expect?: string;
}
const rootHelp = [
  "usage: cli.py [-h] {validate} ...", "", "positional arguments:",
  "  {validate}", "", "options:", "  -h, --help  show this help message and exit", "",
].join("\n");
const validateHelp = [
  "usage: cli.py validate [-h] --rules RULES [--format {json,csv}]",
  "                       [--output OUTPUT] [--expect EXPECT]", "                       file", "",
  "positional arguments:", "  file                 CSV file or XLSX workbook (first worksheet only)", "", "options:",
  "  -h, --help           show this help message and exit", "  --rules RULES", "  --format {json,csv}",
  "  --output OUTPUT", "  --expect EXPECT      compare against a JSON list of expected errors", "",
].join("\n");

function parseArgs(argv: readonly string[]): Arguments | { help: string } {
  let commandIndex = 0;
  if (argv[0] === "--") commandIndex++;
  const command = argv[commandIndex];
  if (commandIndex === 0 && (command === "-h" || (command?.startsWith("--") && command.length > 2 && "--help".startsWith(command)))) {
    return { help: rootHelp };
  }
  if (command === undefined || (commandIndex === 0 && command.startsWith("-") && !/^-\d/.test(command))) {
    throw new Error("the following arguments are required: command");
  }
  if (command !== "validate") {
    throw new Error("argument command: invalid choice: " + repr(command) + " (choose from 'validate')");
  }

  const options = ["--help", "--rules", "--format", "--output", "--expect"] as const;
  const parsed = new Map<string, string>();
  const extras: string[] = [];
  let file: string | undefined;
  let positional = false;
  const optionLike = (value: string) => value.startsWith("-") && value !== "-" && !/^-(?:\d+|\d*\.\d+)$/.test(value);

  for (let index = commandIndex + 1; index < argv.length; index++) {
    const token = argv[index];
    if (!positional && token === "--") {
      positional = true;
    } else if (!positional && optionLike(token)) {
      const equals = token.indexOf("=");
      const flag = equals < 0 ? token : token.slice(0, equals);
      const matches = options.filter(option => option.startsWith(flag));
      if (matches.length > 1) throw new Error("ambiguous option: " + token + " could match " + matches.join(", "));
      const option = flag === "-h" ? "--help" : matches[0];
      if (option === undefined) {
        extras.push(token);
        continue;
      }
      if (option === "--help") {
        if (equals >= 0) throw new Error("argument -h/--help: ignored explicit argument " + repr(token.slice(equals + 1)));
        return { help: validateHelp };
      }
      const value = equals < 0 ? argv[++index] : token.slice(equals + 1);
      if (value === undefined || (equals < 0 && optionLike(value))) {
        throw new Error("argument " + option + ": expected one argument");
      }
      if (option === "--format" && value !== "json" && value !== "csv") {
        throw new Error("argument --format: invalid choice: " + repr(value) + " (choose from 'json', 'csv')");
      }
      parsed.set(option, value);
    } else if (file === undefined) file = token;
    else extras.push(token);
  }

  const rules = parsed.get("--rules");
  if (file === undefined || rules === undefined) {
    throw new Error("the following arguments are required: " +
      [file === undefined ? "file" : "", rules === undefined ? "--rules" : ""].filter(Boolean).join(", "));
  }
  if (extras.length) throw new Error("unrecognized arguments: " + extras.join(" "));
  return { file, rules, format: parsed.get("--format") === "csv" ? "csv" : "json", output: parsed.get("--output"), expect: parsed.get("--expect") };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const commandIndex = argv[0] === "--" ? 1 : 0;
  if (argv[commandIndex] === "reconcile") {
    try {
      return runReconcile(argv.slice(commandIndex + 1));
    } catch (error) {
      process.stderr.write("error: " + singleLine((error as Error).message) + "\n");
      return 2;
    }
  }

  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(singleLine((error as Error).message) + "\n");
    return 2;
  }
  if ("help" in args) {
    process.stdout.write(args.help);
    return 0;
  }

  try {
    const report = validate(args.file, args.rules);
    const difference = args.expect === undefined ? undefined : comparison(report, pathArgument(args.expect));
    if (!difference || args.output !== undefined) {
      const result = args.format === "csv" ? "\ufeff" + report.toCsv() : report.toJson() + "\n";
      if (args.output === undefined) process.stdout.write(result);
      else writeFileSync(pathArgument(args.output), result, "utf-8");
    }
    if (difference) {
      process.stdout.write(jsonDumps(difference) + "\n");
      return Number(Object.values(difference).some(errors => errors.length > 0));
    }
    return Number(report.errors.length > 0);
  } catch (error) {
    process.stderr.write("error: " + singleLine((error as Error).message) + "\n");
    return 2;
  }
}

if (require.main === module) process.exitCode = main();
