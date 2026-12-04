import type Decimal from "decimal.js";
import { add, cents, decimalConstant, hundred, hundredth, multiply, one, parseDecimal, withinTolerance, zero } from "./exact-decimal";
import { isBlank, repr } from "./python";
import { ValidationError } from "./report";

const requiredColumns = ["invoice_id", "quantity", "unit_price", "line_total", "tax", "invoice_total", "currency"] as const;
const optionalColumns = ["discount_percent", "discount_amount", "tax_rate", "credit_note"] as const;
type Field = typeof requiredColumns[number] | typeof optionalColumns[number];

export interface MoneyRules {
  columns: Map<Field, string>;
  defaultTaxRate?: Decimal;
  tolerance: Decimal;
}

export function loadMoneyRules(value: unknown): MoneyRules {
  const known = new Set([...requiredColumns, ...optionalColumns, "default_tax_rate", "tolerance"]);
  if (!(value instanceof Map) || [...value.keys()].some(key => !known.has(key))) {
    throw new Error("money must be an object containing only supported money fields");
  }

  const columns = new Map<Field, string>();
  for (const field of [...requiredColumns, ...optionalColumns]) {
    if (!value.has(field) && optionalColumns.some(optional => optional === field)) continue;
    const column = value.get(field);
    if (typeof column !== "string" || isBlank(column)) throw new Error("money." + field + " must name a column");
    columns.set(field, column);
  }

  if (columns.has("discount_percent") && columns.has("discount_amount")) {
    throw new Error("money accepts only one of discount_percent and discount_amount");
  }
  if (columns.has("tax_rate") === value.has("default_tax_rate")) {
    throw new Error("money requires exactly one of tax_rate and default_tax_rate");
  }

  const defaultTaxRate = value.has("default_tax_rate") ? decimalConstant(value.get("default_tax_rate"), "money.default_tax_rate") : undefined;
  if (defaultTaxRate?.gt(one)) throw new Error("money.default_tax_rate must be between 0 and 1");
  const tolerance = value.has("tolerance") ? decimalConstant(value.get("tolerance"), "money.tolerance") : zero;
  return { columns, defaultTaxRate, tolerance };
}

interface DeclaredTotal {
  record: number;
  row: number;
  value: string;
  amount: Decimal;
}

interface Invoice {
  currency?: string;
  calculable: boolean;
  amount: Decimal;
  declared: DeclaredTotal[];
}

export class MoneyValidation {
  private readonly indexes = new Map<Field, number>();
  private readonly invoices = new Map<string, Invoice>();

  constructor(
    private readonly rules: MoneyRules, header: string[], private readonly errors: ValidationError[],
    private readonly rejectFormulas: boolean,
  ) {
    for (const [field, column] of rules.columns) {
      const index = header.indexOf(column);
      if (index === -1) throw new Error("money references unknown column " + repr(column));
      if (index !== header.lastIndexOf(column)) throw new Error("money references ambiguous column " + repr(column));
      this.indexes.set(field, index);
    }
  }

  checkLine(cells: string[], record: number, row: number, storedNumbers?: Map<number, string>): void {
    const cell = (field: Field): string | undefined => {
      const index = this.indexes.get(field)!;
      const value = storedNumbers?.get(index) ?? cells[index] ?? "";
      return this.rejectFormulas && value.startsWith("=") ? undefined : value;
    };
    const emit = (field: Field, rule: string, value: string, reason: string) =>
      this.emit(record, row, field, rule, value, reason);
    const decimal = (field: Field): Decimal | undefined => {
      const value = cell(field);
      if (value === undefined) return undefined;
      const amount = parseDecimal(value, storedNumbers?.has(this.indexes.get(field)!) === true);
      if (amount === undefined) emit(field, "input", value, "Expected a decimal.");
      return amount;
    };
    const checkAmount = (field: Field, actual: Decimal | undefined, expected: Decimal) => {
      if (actual !== undefined && !withinTolerance(actual, expected, this.rules.tolerance)) {
        emit(field, field, cell(field)!, "Expected " + expected.toFixed(2) + ".");
      }
    };

    const id = cell("invoice_id");
    let invoice: Invoice | undefined;
    if (id !== undefined) {
      if (isBlank(id)) emit("invoice_id", "input", id, "Invoice ID is required.");
      else {
        invoice = this.invoices.get(id);
        if (!invoice) {
          invoice = { calculable: true, amount: zero, declared: [] };
          this.invoices.set(id, invoice);
        }
      }
    }

    const currency = cell("currency");
    if (currency !== undefined) {
      if (isBlank(currency)) emit("currency", "currency", currency, "Currency is required.");
      else if (invoice) {
        invoice.currency ??= currency;
        if (invoice.currency !== currency) {
          emit("currency", "currency", currency, "Expected invoice currency " + repr(invoice.currency) + ".");
        }
      }
    }

    const credit = this.indexes.has("credit_note") ? cell("credit_note") : "false";
    if (credit !== undefined && credit !== "true" && credit !== "false") {
      emit("credit_note", "input", credit, "Expected true or false.");
    }
    const quantity = decimal("quantity");
    const unitPrice = decimal("unit_price");
    for (const [field, amount] of [["quantity", quantity], ["unit_price", unitPrice]] as const) {
      if (credit !== "true" && amount?.lt(zero)) {
        emit(field, "negative", cell(field)!, "Negative values require a credit note.");
      }
    }

    const gross = quantity && unitPrice ? cents(multiply(quantity, unitPrice)) : undefined;
    const lineTotal = decimal("line_total");
    if (gross) checkAmount("line_total", lineTotal, gross);

    let discount: Decimal | undefined = zero;
    const discountField = this.indexes.has("discount_percent") ? "discount_percent"
      : this.indexes.has("discount_amount") ? "discount_amount" : undefined;
    if (discountField) {
      const amount = decimal(discountField);
      const maximum = discountField === "discount_percent" ? hundred : gross?.abs();
      discount = undefined;
      if (amount?.lt(zero) || (amount && maximum && amount.gt(maximum))) {
        emit(discountField, "discount", cell(discountField)!, "Discount is outside the allowed range.");
      } else if (amount && gross) {
        discount = cents(discountField === "discount_percent"
          ? multiply(multiply(gross.abs(), amount), hundredth) : amount);
      }
    }

    let rate = this.rules.defaultTaxRate ?? decimal("tax_rate");
    if (rate && (rate.lt(zero) || rate.gt(one))) {
      emit("tax_rate", "input", cell("tax_rate")!, "Tax rate must be between 0 and 1.");
      rate = undefined;
    }

    const declaredTax = decimal("tax");
    const declaredTotal = decimal("invoice_total");
    if (gross && discount && rate) {
      const taxable = add(gross, gross.lt(zero) ? discount : discount.negated());
      const tax = cents(multiply(taxable, rate));
      checkAmount("tax", declaredTax, tax);
      if (invoice) invoice.amount = add(add(invoice.amount, taxable), tax);
    } else if (invoice) invoice.calculable = false;

    if (invoice && declaredTotal) {
      invoice.declared.push({ record, row, value: cell("invoice_total")!, amount: declaredTotal });
    }
  }

  finish(): void {
    for (const { calculable, amount, declared } of this.invoices.values()) {
      if (!calculable) continue;
      for (const entry of declared) {
        if (!withinTolerance(entry.amount, amount, this.rules.tolerance)) {
          this.emit(entry.record, entry.row, "invoice_total", "invoice_total", entry.value, "Expected " + amount.toFixed(2) + ".");
        }
      }
    }
  }

  private emit(record: number, row: number, field: Field, rule: string, value: string, reason: string): void {
    this.errors.push(new ValidationError(record, row, this.rules.columns.get(field)!, this.indexes.get(field)! + 1, "money:" + rule, value, reason));
  }
}
