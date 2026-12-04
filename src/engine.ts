import { MoneyValidation } from "./money";
import { compareText, Decimal, isBlank, repr, whitespace } from "./python";
import { inputExtension, readFile } from "./readers";
import { Report, ValidationError } from "./report";
import { CrossFieldRule, loadRules, Rules } from "./rules";

const integer = /^[+-]?[0-9]+(?![\s\S])/;
const number = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?![\s\S])/;
const date = /^[0-9]{4}-[0-9]{2}-[0-9]{2}(?![\s\S])/;
const comparisons = {
  less_or_equal: { pass: (order: number) => order <= 0, symbol: "<=" },
  less_than: { pass: (order: number) => order < 0, symbol: "<" },
  equal: { pass: (order: number) => order === 0, symbol: "==" },
  not_equal: { pass: (order: number) => order !== 0, symbol: "!=" },
};

function validDate(year: number, month: number, day: number): boolean {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && month > 0 && month <= 12 && day > 0 && day <= days[month - 1];
}

function isDate(value: string): boolean {
  if (!date.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  return validDate(year, month, day);
}

const emailSpace = new RegExp(whitespace);
function isEmail(value: string): boolean {
  const [local, domain, extra] = value.split("@");
  return !!local && !!domain?.includes(".") && extra === undefined && !emailSpace.test(value);
}

const dateDirectives: Record<string, string> = {
  Y: "\\p{Nd}{4}",
  m: "1[0-2]|0[1-9]|[1-9]",
  d: "3[01]|[12]\\p{Nd}|0[1-9]|[1-9]| [1-9]",
  H: "2[0-3]|[01]\\p{Nd}|\\p{Nd}",
  M: "[0-5]\\p{Nd}|\\p{Nd}",
  S: "6[01]|[0-5]\\p{Nd}|\\p{Nd}",
};
const datePatterns = new Map<string, RegExp>();
const decimalDigit = /^\p{Nd}$/u;

function digitNumber(value: string): number {
  let number = 0;
  for (const digit of value.trim()) {
    const point = digit.codePointAt(0)!;
    let start = point;
    while (decimalDigit.test(String.fromCodePoint(start - 1))) start--;
    number = number * 10 + (point - start) % 10;
  }
  return number;
}

function parseDate(value: string, pattern: string): number | null {
  let expression = datePatterns.get(pattern);
  if (!expression) {
    const regex = pattern.replace(/%([YmdHMS])| +|\./g, (token, directive: string | undefined) => {
      if (directive) return "(?<" + directive + ">" + dateDirectives[directive] + ")";
      return token === "." ? "\\." : whitespace + "+";
    });
    expression = new RegExp("^" + regex + "(?![\\s\\S])", "iu");
    datePatterns.set(pattern, expression);
  }
  const match = expression.exec(value);
  if (!match) return null;
  const { Y = "1900", m = "1", d = "1", H = "0", M = "0", S = "0" } = match.groups ?? {};
  const [year, month, day, hours, minutes, seconds] = [Y, m, d, H, M, S].map(digitNumber);
  if (!validDate(year, month, day) || seconds > 59) return null;
  return (((year * 100 + month) * 100 + day) * 100 + hours) * 10000 + minutes * 100 + seconds;
}

function comparisonValue(value: string, rule: CrossFieldRule): Decimal | string | number | null {
  if (rule.valueType === "number") return number.test(value) ? new Decimal(value) : null;
  if (rule.valueType === "date") return parseDate(value, rule.dateFormat);
  return value;
}

type IndexedRule = [rule: CrossFieldRule, leftIndex: number, rightIndex: number];

function* crossFieldErrors(
  cells: string[], record: number, row: number, indexedRules: IndexedRule[], rejectFormulas: boolean,
): Generator<ValidationError> {
  for (const [rule, leftIndex, rightIndex] of indexedRules) {
    if (Math.max(leftIndex, rightIndex) >= cells.length) continue;
    const left = cells[leftIndex];
    const right = cells[rightIndex];
    if (isBlank(left) || isBlank(right)) continue;
    if (rejectFormulas && (left.startsWith("=") || right.startsWith("="))) continue;
    const leftValue = comparisonValue(left, rule);
    const rightValue = comparisonValue(right, rule);
    if (leftValue === null || rightValue === null) continue;
    const order = leftValue instanceof Decimal ? leftValue.compare(rightValue as Decimal)
      : typeof leftValue === "number" ? leftValue - (rightValue as number)
      : compareText(leftValue, rightValue as string);
    const { pass, symbol } = comparisons[rule.rule];
    if (!pass(order)) {
      yield new ValidationError(record, row, rule.left, leftIndex + 1, "cross_field:" + rule.rule, left,
        rule.left + " (" + left + ") must be " + symbol + " " + rule.right + " (" + right + ")");
    }
  }
}

const typeChecks = {
  integer: (value: string) => integer.test(value),
  number: (value: string) => number.test(value),
  date: isDate,
};

function* cellErrors(
  column: string, value: string, record: number, rules: Rules, seen: Map<string, Map<string, number>>,
): Generator<[rule: string, reason: string]> {
  if (isBlank(value)) {
    if (rules.required.includes(column)) yield ["required", "Value is required."];
    return;
  }

  const type = rules.types.get(column);
  const typePassed = type === undefined || typeChecks[type](value);
  if (!typePassed) yield ["type:" + type, "Expected a value of type " + type + "."];

  const minimum = rules.minimum.get(column);
  const maximum = rules.maximum.get(column);
  if (typePassed && (minimum || maximum) && number.test(value)) {
    const decimal = new Decimal(value);
    if (minimum && decimal.compare(minimum) < 0) yield ["minimum", "Value must be at least " + minimum + "."];
    if (maximum && decimal.compare(maximum) > 0) yield ["maximum", "Value must be at most " + maximum + "."];
  }

  const seenValues = seen.get(column);
  if (seenValues) {
    const first = seenValues.get(value);
    if (first === undefined) seenValues.set(value, record);
    else if (first !== record) yield ["unique", "Value first appeared in record " + first + "."];
  }

  if (rules.formats.has(column) && !isEmail(value)) yield ["format:email", "Expected an email address."];

  const pattern = rules.dateFormats.get(column);
  if (pattern !== undefined && parseDate(value, pattern) === null) yield ["date_format", "Expected a date matching " + pattern + "."];
}

export function validate(file: string, rulesFile: string): Report {
  const rules = loadRules(rulesFile);
  const report = new Report(file, rulesFile, 0, []);
  const seen = new Map(rules.unique.map(column => [column, new Map<string, number>()]));
  const rejectFormulas = inputExtension(file) === ".xlsx";
  const rows = readFile(file, rules, rules.money !== undefined);

  try {
    const firstRow = rows.next();
    const [headerRow, header] = firstRow.done ? [1, []] : firstRow.value;
    const indexedRules: IndexedRule[] = [];
    if (!firstRow.done) {
      for (const rule of rules.crossField) {
        for (const column of [rule.left, rule.right]) {
          if (!header.includes(column)) throw new Error("cross_field references unknown column " + repr(column));
        }
        indexedRules.push([rule, header.indexOf(rule.left), header.indexOf(rule.right)]);
      }
    }

    const money = !firstRow.done && rules.money ? new MoneyValidation(rules.money, header, report.errors, rejectFormulas) : undefined;

    if (rejectFormulas) {
      header.forEach((value, index) => {
        if (value.startsWith("=")) {
          report.errors.push(new ValidationError(null, headerRow, null, index + 1, "formula_not_allowed", value, "Formulas are not allowed."));
        }
      });
    }
    for (const column of rules.required) {
      if (!header.includes(column)) {
        report.errors.push(new ValidationError(null, 1, column, null, "required_column", "", "Required column is missing from the header."));
      }
    }

    for (const [row, cells, storedNumbers] of rows) {
      const record = ++report.records;
      if (cells.length !== header.length) {
        report.errors.push(new ValidationError(record, row, null, null, "row_length", "",
          "Expected " + header.length + " cells, found " + cells.length + "."));
      }
      for (let index = 0; index < Math.min(header.length, cells.length); index++) {
        const column = header[index];
        const value = cells[index];
        if (rejectFormulas && value.startsWith("=")) {
          report.errors.push(new ValidationError(record, row, column, index + 1, "formula_not_allowed", value, "Formulas are not allowed."));
          continue;
        }
        for (const [rule, reason] of cellErrors(column, value, record, rules, seen)) {
          report.errors.push(new ValidationError(record, row, column, index + 1, rule, value, reason));
        }
      }
      for (const error of crossFieldErrors(cells, record, row, indexedRules, rejectFormulas)) report.errors.push(error);
      money?.checkLine(cells, record, row, storedNumbers);
    }
    money?.finish();
  } finally {
    rows.return(undefined);
  }

  return report;
}
