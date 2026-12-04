import Decimal from "decimal.js";
import { Decimal as JsonNumber } from "./python";

const Exact = Decimal.clone({ rounding: Decimal.ROUND_HALF_UP });
const plainPattern = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/;
const scientificPattern = /^(.+)[eE]([+-]?[0-9]+)$/;

export const zero = new Exact("0");
export const one = new Exact("1");
export const hundred = new Exact("100");
export const hundredth = new Exact("0.01");

export function parseDecimal(text: string, scientific = false): Decimal | undefined {
  if (text !== text.trim()) return undefined;
  if (plainPattern.test(text)) return new Exact(text);
  const match = scientific ? scientificPattern.exec(text) : null;
  // Keep exponent expansion within the existing CSV field-size limit.
  if (!match || !plainPattern.test(match[1]) || Math.abs(Number(match[2])) > 131072) return undefined;
  return new Exact(text);
}

export function decimalConstant(value: unknown, field: string): Decimal {
  const decimal = value instanceof JsonNumber ? parseDecimal(value.token, true)
    : typeof value === "string" ? parseDecimal(value) : undefined;
  if (!decimal || decimal.lt(zero)) throw new Error(field + " must be a nonnegative decimal");
  return decimal;
}

export function add(left: Decimal, right: Decimal): Decimal {
  // Reserve every position from the highest integer place to the deepest fraction, plus a carry.
  Exact.set({ precision: Math.max(0, left.e, right.e) + Math.max(left.dp(), right.dp()) + 2 });
  return left.plus(right);
}

export function multiply(left: Decimal, right: Decimal): Decimal {
  Exact.set({ precision: left.sd() + right.sd() });
  return left.times(right);
}

export function cents(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function withinTolerance(left: Decimal, right: Decimal, tolerance: Decimal): boolean {
  return left.eq(right) || add(left, right.negated()).abs().lte(tolerance);
}
