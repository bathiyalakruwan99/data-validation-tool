import { compareText, Decimal, readJson, repr } from "./python";
import { loadMoneyRules, MoneyRules } from "./money";

const defaultDateFormat = "%Y-%m-%d";
export const defaultMaxRows = 200_000n;
export const defaultMaxFileMb = new Decimal("50");

const comparisonNames = ["less_or_equal", "less_than", "equal", "not_equal"] as const;
const comparisonTypes = ["number", "date", "text"] as const;
const typeNames = ["integer", "number", "date"] as const;

export interface CrossFieldRule {
  rule: typeof comparisonNames[number];
  left: string;
  right: string;
  valueType: typeof comparisonTypes[number];
  dateFormat: string;
}

export interface Rules {
  required: string[];
  unique: string[];
  types: Map<string, typeof typeNames[number]>;
  minimum: Map<string, Decimal>;
  maximum: Map<string, Decimal>;
  formats: Map<string, "email">;
  dateFormats: Map<string, string>;
  crossField: CrossFieldRule[];
  money?: MoneyRules;
  maxRows: bigint;
  maxFileMb: Decimal;
}

const columnName = (value: unknown): value is string => typeof value === "string" && value.length > 0;

function columns(config: Map<string, unknown>, key: string): string[] {
  const values = config.has(key) ? config.get(key) : [];
  if (!Array.isArray(values) || !values.every(columnName)) throw new Error(key + " must be an array of column names");
  return [...new Set(values)];
}

function mapping(config: Map<string, unknown>, key: string): Map<string, unknown> {
  const value = config.has(key) ? config.get(key) : new Map();
  if (!(value instanceof Map) || value.has("")) throw new Error(key + " must be an object keyed by column name");
  return value;
}

function names<Name extends string>(config: Map<string, unknown>, key: string, supported: readonly Name[]): Map<string, Name> {
  const result = new Map<string, Name>();
  for (const [column, name] of mapping(config, key)) {
    if (!supported.includes(name as Name)) throw new Error("unknown " + key + " name for " + repr(column) + ": " + repr(name));
    result.set(column, name as Name);
  }
  return result;
}

function bounds(config: Map<string, unknown>, key: string): Map<string, Decimal> {
  const result = new Map<string, Decimal>();
  for (const [column, value] of mapping(config, key)) {
    if (!(value instanceof Decimal)) throw new Error(key + " for " + repr(column) + " must be a finite JSON number");
    result.set(column, value);
  }
  return result;
}

function datePattern(pattern: unknown, label: string): string {
  if (typeof pattern !== "string" || !/^(?:%[YmdHMS]|[-/.: T])+(?![\s\S])/.test(pattern)) {
    throw new Error("invalid date format for " + label + ": " + repr(pattern));
  }
  const directives = pattern.match(/%[YmdHMS]/g) ?? [];
  if (directives.length !== new Set(directives).size) {
    throw new Error("repeated date format directive for " + label + ": " + repr(pattern));
  }
  return pattern;
}

function crossField(config: Map<string, unknown>): CrossFieldRule[] {
  const entries = config.has("cross_field") ? config.get("cross_field") : [];
  if (!Array.isArray(entries)) throw new Error("cross_field must be an array of comparison rules");
  return entries.map((entry, index) => {
    const label = "cross_field rule " + (index + 1);
    if (!(entry instanceof Map) || [...entry.keys()].some(key => !["rule", "left", "right", "as", "date_format"].includes(key))) {
      throw new Error("invalid fields in " + label);
    }
    const rule = entry.get("rule");
    if (!comparisonNames.includes(rule)) throw new Error("unknown comparison in " + label + ": " + repr(rule));
    const left = entry.get("left");
    const right = entry.get("right");
    if (!columnName(left) || !columnName(right)) throw new Error(label + " requires left and right column names");
    const valueType = entry.get("as");
    if (!comparisonTypes.includes(valueType)) throw new Error("unknown comparison type in " + label + ": " + repr(valueType));
    return { rule, left, right, valueType, dateFormat: datePattern(entry.has("date_format") ? entry.get("date_format") : defaultDateFormat, label) };
  });
}

function limits(config: Map<string, unknown>): Pick<Rules, "maxRows" | "maxFileMb"> {
  const value = config.has("limits") ? config.get("limits") : new Map();
  if (!(value instanceof Map) || [...value.keys()].some(key => !["max_rows", "max_file_mb"].includes(key))) {
    throw new Error("limits must be an object with max_rows and/or max_file_mb");
  }
  const zero = new Decimal("0");
  const maxRows = value.has("max_rows") ? value.get("max_rows") : new Decimal(defaultMaxRows.toString());
  if (!(maxRows instanceof Decimal) || !maxRows.integerToken || maxRows.compare(zero) < 0) {
    throw new Error("limits.max_rows must be a nonnegative integer");
  }
  const maxFileMb = value.has("max_file_mb") ? value.get("max_file_mb") : defaultMaxFileMb;
  if (!(maxFileMb instanceof Decimal) || maxFileMb.compare(zero) < 0) {
    throw new Error("limits.max_file_mb must be a finite nonnegative number");
  }
  return { maxRows: BigInt(maxRows.token), maxFileMb };
}

export function loadRules(path: string): Rules {
  const config = readJson(path, true, "invalid JSON rules file");
  if (!(config instanceof Map)) throw new Error("rules must be a JSON object");
  const supported = ["required", "unique", "duplicate_policy", "types", "minimum", "maximum", "formats", "date_formats", "cross_field", "limits", "money"];
  const unknown = [...config.keys()].filter(key => !supported.includes(key)).sort(compareText);
  if (unknown.length) throw new Error("unknown rule: " + repr(unknown[0]));
  if (config.has("duplicate_policy") && config.get("duplicate_policy") !== "subsequent") {
    throw new Error("duplicate_policy must be 'subsequent'");
  }

  const fileLimits = limits(config);
  return {
    required: columns(config, "required"),
    unique: columns(config, "unique"),
    types: names(config, "types", typeNames),
    minimum: bounds(config, "minimum"),
    maximum: bounds(config, "maximum"),
    formats: names(config, "formats", ["email"]),
    dateFormats: new Map([...mapping(config, "date_formats")].map(([column, pattern]) => [column, datePattern(pattern, repr(column))])),
    crossField: crossField(config),
    money: config.has("money") ? loadMoneyRules(config.get("money")) : undefined,
    ...fileLimits,
  };
}
