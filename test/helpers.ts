import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";

export const root = resolve(__dirname, "../..");
export const samples = join(root, "samples");
export const rules = join(samples, "rules.json");
export const expected = join(samples, "expected-errors.json");

interface ErrorEntry {
  record: number | null;
  row: number;
  column: string | null;
  column_index: number | null;
  rule: string;
  value: string;
  reason: string;
}
interface JsonReport {
  file: string;
  rules_file: string;
  records: number;
  valid: boolean;
  error_count: number;
  errors: ErrorEntry[];
}

export function report(text: string): JsonReport {
  return JSON.parse(text);
}

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value));
}

export function tempDirectory(t: TestContext): string {
  const path = mkdtempSync(join(tmpdir(), "data-validation-test-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

export function runCli(file: string, rulesFile = "samples/rules.json", ...options: string[]) {
  return runCommand("validate", file, "--rules", rulesFile, ...options);
}

export function runReconcileCli(...args: string[]) {
  return runCommand("reconcile", ...args);
}

function runCommand(...args: string[]) {
  const result = spawnSync(process.execPath, ["dist/src/cli.js", ...args], { cwd: root });
  if (result.error) throw result.error;
  return {
    code: result.status,
    stdout: result.stdout.toString("utf8"),
    stderr: result.stderr.toString("utf8"),
    stdoutBytes: result.stdout,
    stderrBytes: result.stderr,
  };
}

export function assertInputError(result: ReturnType<typeof runCli>): void {
  equal(result.code, 2);
  equal(result.stdout, "");
  const lines = result.stderr.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === "") lines.pop();
  equal(lines.length, 1);
}

export function assertExpectedMatch(result: ReturnType<typeof runCli>): void {
  equal(result.code, 0);
  deepStrictEqual(JSON.parse(result.stdout), { "expected-only": [], "actual-only": [] });
}

export function pickErrors(errors: ErrorEntry[]) {
  return errors.map(({ record, row, column, rule }) => ({ record, row, column, rule }));
}

export function assertErrorMessage(result: ReturnType<typeof runCli>, message: string): void {
  equal(result.code, 2);
  equal(result.stdout, "");
  ok(result.stderr.includes(message));
}
