import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const parity = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(parity, "..");
const { cases } = JSON.parse(readFileSync(join(parity, "cases.json"), "utf8"));

function lf(bytes) {
  return Buffer.from(bytes.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
}

function files(directory) {
  return existsSync(directory) ? readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory())
    .map(entry => join(entry.parentPath, entry.name).slice(directory.length + 1))
    .sort() : [];
}

let failed = false;
for (const testCase of cases) {
  const scratch = mkdtempSync(join(tmpdir(), "dv-parity-"));
  try {
    const golden = join(parity, "golden", testCase.id);
    const expectedOutput = join(golden, "output");
    const expected = JSON.parse(readFileSync(join(golden, "result.json"), "utf8"));
    const args = testCase.args.map(arg => arg.replaceAll("{output}", join(scratch, "report")));
    const result = spawnSync(process.execPath, ["dist/src/cli.js", ...args], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    if (result.error) throw result.error;

    const mismatches = [];
    if (result.status !== expected.exit_code) mismatches.push("exit code " + result.status + " instead of " + expected.exit_code);
    const expectedStdout = Buffer.from(expected.stdout_b64, "base64");
    const normalizeStdout = testCase.stdout_compare === "bytes" ? bytes => bytes : lf;
    if (!normalizeStdout(result.stdout).equals(normalizeStdout(expectedStdout))) mismatches.push("stdout");
    const stderrMatches = testCase.stderr_match === "prefix"
      ? result.stderr.toString("utf8").startsWith(testCase.stderr_prefix)
      : result.stderr.equals(Buffer.from(expected.stderr));
    if (!stderrMatches) mismatches.push("stderr");

    const expectedFiles = files(expectedOutput);
    if (JSON.stringify(files(scratch)) !== JSON.stringify(expectedFiles)) mismatches.push("output file list");
    for (const name of expectedFiles) {
      const actual = join(scratch, name);
      if (existsSync(actual) && !readFileSync(actual).equals(readFileSync(join(expectedOutput, name)))) {
        mismatches.push("output bytes for " + name);
      }
    }

    if (mismatches.length) throw new Error(mismatches.join(", "));
    console.log("PASS " + testCase.id);
  } catch (error) {
    failed = true;
    console.log("FAIL " + testCase.id + " (" + error.message + ")");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
process.exitCode = Number(failed);
