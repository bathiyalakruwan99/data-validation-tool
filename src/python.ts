import { readFileSync } from "node:fs";
import { parse, sep } from "node:path";

export const whitespace = "[\\x09-\\x0d\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
const blank = new RegExp("^" + whitespace + "*(?![\\s\\S])");
export const isBlank = (value: string): boolean => blank.test(value);

export function pathArgument(path: string): string {
  const normalized = sep === "\\" ? path.replaceAll("/", "\\") : path;
  const { root } = parse(normalized);
  const parts = normalized.slice(root.length).split(sep).filter(part => part && part !== ".");
  return (root + parts.join(sep)) || ".";
}

export function singleLine(message: string): string {
  return message.replace(/(?:\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029])$/, "")
    .split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).join(" ");
}

export function compareText(left: string, right: string): number {
  const rightChars = right[Symbol.iterator]();
  for (const char of left) {
    const other = rightChars.next();
    if (other.done) return 1;
    if (char !== other.value) return char.codePointAt(0)! - other.value.codePointAt(0)!;
  }
  return rightChars.next().done ? 0 : -1;
}

export function jsonDumps(value: unknown): string {
  const json = JSON as JSON & { rawJSON(text: string): object };
  return JSON.stringify(value, (_, item) => typeof item === "bigint" ? json.rawJSON(item.toString()) : item, 2)
    .replace(/[\x7f-\uffff]/g, char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
}

export function repr(value: unknown): string {
  if (value == null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (value instanceof Decimal) return value.integerToken ? BigInt(value.token).toString() : "Decimal(" + repr(value.toString()) + ")";
  if (Array.isArray(value)) return "[" + value.map(repr).join(", ") + "]";
  if (value instanceof Map) return "{" + [...value].map(([key, item]) => repr(key) + ": " + repr(item)).join(", ") + "}";
  if (typeof value !== "string") return String(value);
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  let result = quote;
  for (const char of value) {
    if (char === quote || char === "\\") result += "\\" + char;
    else if (char === "\t") result += "\\t";
    else if (char === "\r") result += "\\r";
    else if (char === "\n") result += "\\n";
    else if (char !== " " && /[\p{C}\p{Z}]/u.test(char)) {
      const code = char.codePointAt(0)!;
      const width = code <= 0xff ? 2 : code <= 0xffff ? 4 : 8;
      result += "\\" + ({ 2: "x", 4: "u", 8: "U" }[width]) + code.toString(16).padStart(width, "0");
    } else result += char;
  }
  return result + quote;
}

export class Decimal {
  readonly integerToken: boolean;
  private readonly negative: boolean;
  private readonly digits: string;
  private readonly exponent: bigint;

  constructor(readonly token: string) {
    this.integerToken = /^-?\d+$/.test(token);
    const [mantissa, exponent = "0"] = token.split(/[eE]/);
    this.negative = mantissa.startsWith("-") && (!this.integerToken || /[1-9]/.test(mantissa));
    const [whole, fraction = ""] = mantissa.replace(/^[+-]/, "").split(".");
    this.digits = (whole + fraction).replace(/^0+/, "") || "0";
    this.exponent = BigInt(exponent) - BigInt(fraction.length);
  }

  compare(other: Decimal): number {
    const sign = this.digits === "0" ? 0 : this.negative ? -1 : 1;
    const otherSign = other.digits === "0" ? 0 : other.negative ? -1 : 1;
    if (sign !== otherSign || sign === 0) return sign - otherSign;
    const adjusted = this.exponent + BigInt(this.digits.length);
    const otherAdjusted = other.exponent + BigInt(other.digits.length);
    if (adjusted !== otherAdjusted) return adjusted < otherAdjusted ? -sign : sign;
    const width = Math.max(this.digits.length, other.digits.length);
    return sign * compareText(this.digits.padEnd(width, "0"), other.digits.padEnd(width, "0"));
  }

  toString(): string {
    const sign = this.negative ? "-" : "";
    const adjusted = this.exponent + BigInt(this.digits.length - 1);
    if (this.exponent > 0n || adjusted < -6n) {
      const tail = this.digits.slice(1);
      return sign + this.digits[0] + (tail ? "." + tail : "") + "E" + (adjusted >= 0n ? "+" : "") + adjusted;
    }
    if (this.exponent === 0n) return sign + this.digits;
    const point = Number(adjusted + 1n);
    if (point <= 0) return sign + "0." + "0".repeat(-point) + this.digits;
    return sign + this.digits.slice(0, point) + "." + this.digits.slice(point);
  }
}

type Json = null | boolean | string | Decimal | number | Json[] | Map<string, Json>;

export function readJson(path: string, rejectConstants: boolean, recursionError: string): Json {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const source = decoder.decode(readFileSync(path)).replace(/\r\n?/g, "\n");
  let position = 0;
  const whitespace = /[ \t\n\r]*/y;
  const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const skip = () => {
    whitespace.lastIndex = position;
    whitespace.exec(source);
    position = whitespace.lastIndex;
  };
  function fail(message: string, offset = position): never {
    const prefix = source.slice(0, offset);
    throw new Error(message + ": line " + prefix.split("\n").length +
      " column " + ([...prefix.slice(prefix.lastIndexOf("\n") + 1)].length + 1) +
      " (char " + [...prefix].length + ")");
  }

  function string(): string {
    const start = position++;
    while (position < source.length) {
      const char = source[position++];
      if (char === '"') return JSON.parse(source.slice(start, position));
      if (char < " ") fail("Invalid control character at", position - 1);
      if (char !== "\\") continue;
      const escape = source[position++];
      if (escape === undefined) break;
      if (escape === "u") {
        if (!/^[\da-fA-F]{4}$/.test(source.slice(position, position + 4))) fail("Invalid \\uXXXX escape", position - 1);
        position += 4;
      } else if (!'"\\/bfnrt'.includes(escape)) fail("Invalid \\escape", position - 2);
    }
    return fail("Unterminated string starting at", start);
  }

  function value(): Json {
    const char = source[position];
    if (char === '"') return string();
    if (char === "{") {
      const object = new Map<string, Json>();
      position++;
      skip();
      if (source[position] !== "}") {
        while (true) {
          if (source[position] !== '"') fail("Expecting property name enclosed in double quotes");
          const key = string();
          skip();
          if (source[position++] !== ":") fail("Expecting ':' delimiter", position - 1);
          skip();
          object.set(key, value());
          skip();
          if (source[position] === "}") break;
          if (source[position++] !== ",") fail("Expecting ',' delimiter", position - 1);
          skip();
        }
      }
      position++;
      return object;
    }
    if (char === "[") {
      const array: Json[] = [];
      position++;
      skip();
      if (source[position] !== "]") {
        while (true) {
          array.push(value());
          skip();
          if (source[position] === "]") break;
          if (source[position++] !== ",") fail("Expecting ',' delimiter", position - 1);
          skip();
        }
      }
      position++;
      return array;
    }
    for (const [token, result] of [["null", null], ["true", true], ["false", false]] as const) {
      if (source.startsWith(token, position)) {
        position += token.length;
        return result;
      }
    }
    for (const token of ["NaN", "Infinity", "-Infinity"]) {
      if (source.startsWith(token, position)) {
        if (rejectConstants) throw new Error("invalid JSON number: " + token);
        position += token.length;
        return Number(token);
      }
    }
    number.lastIndex = position;
    const match = number.exec(source);
    if (!match) return fail("Expecting value");
    position = number.lastIndex;
    return new Decimal(match[0]);
  }

  if (source.startsWith("\ufeff")) fail("Unexpected UTF-8 BOM (decode using utf-8-sig)");
  try {
    skip();
    const result = value();
    skip();
    if (position !== source.length) fail("Extra data");
    return result;
  } catch (error) {
    if (error instanceof RangeError) throw new Error(recursionError);
    throw error;
  }
}
