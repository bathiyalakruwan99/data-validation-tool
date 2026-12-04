import { csvRow } from "./csv";
import { compareText, jsonDumps } from "./python";

export class ValidationError {
  constructor(
    readonly record: number | null,
    readonly row: number,
    readonly column: string | null,
    readonly columnIndex: number | null,
    readonly rule: string,
    readonly value: string,
    readonly reason: string,
  ) {
    if (rule !== "formula_not_allowed") {
      let length = 0;
      let offset = 0;
      for (const char of value) {
        if (length++ === 100) break;
        offset += char.length;
      }
      this.value = value.slice(0, offset);
    }
  }

  toJSON() {
    return {
      record: this.record,
      row: this.row,
      column: this.column,
      column_index: this.columnIndex,
      rule: this.rule,
      value: this.value,
      reason: this.reason,
    };
  }
}

const csvColumns = ["record", "row", "column", "column_index", "rule", "value", "reason"];

export function csvField(value: string | number | null): string {
  const text = value === null ? "" : String(value);
  return /^[=+@\t\r-]/.test(text) ? "'" + text : text;
}

export class Report {
  constructor(
    readonly file: string,
    readonly rulesFile: string,
    public records: number,
    readonly errors: ValidationError[],
  ) {}

  private sortedErrors(): ValidationError[] {
    return [...this.errors].sort((left, right) => left.row - right.row ||
      (left.columnIndex ?? 0) - (right.columnIndex ?? 0) || compareText(left.rule, right.rule));
  }

  toJson(): string {
    const errors = this.sortedErrors();
    return jsonDumps({
      file: this.file,
      rules_file: this.rulesFile,
      records: this.records,
      valid: errors.length === 0,
      error_count: errors.length,
      errors,
    });
  }

  toCsv(): string {
    return csvRow(csvColumns) + this.sortedErrors().map(error => csvRow(Object.values(error.toJSON()).map(csvField))).join("");
  }
}
