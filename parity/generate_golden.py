"""Record the current Python CLI's behaviour as golden files for the TypeScript port.

Historical: Python was retired after the TypeScript port matched every case. Check out tag v1-python
and copy this parity/ folder into it to re-run; from the repo root:
    python -B parity/generate_golden.py

For every case in parity/cases.json it runs `python -B cli.py <args>` and stores under parity/golden/<case id>/:
result.json (exit code, stdout as base64 so the CSV BOM and line endings survive, stderr) and, when the case
writes --output, the file it wrote (golden/<id>/output/<name>).
"""

import base64
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PARITY = ROOT / "parity"
GOLDEN = PARITY / "golden"


def main() -> int:
    cases = json.loads((PARITY / "cases.json").read_text(encoding="utf-8"))["cases"]
    if GOLDEN.exists():
        shutil.rmtree(GOLDEN)
    for case in cases:
        target = GOLDEN / case["id"]
        output_dir = target / "output"
        args = [a.replace("{output}", (output_dir / "report").relative_to(ROOT).as_posix()) for a in case["args"]]
        if any("{output}" in a for a in case["args"]):
            output_dir.mkdir(parents=True, exist_ok=True)
        done = subprocess.run([sys.executable, "-B", "cli.py", *args], cwd=ROOT, capture_output=True)
        target.mkdir(parents=True, exist_ok=True)
        result = {
            "exit_code": done.returncode,
            "stdout_b64": base64.b64encode(done.stdout).decode("ascii"),
            "stderr": done.stderr.decode("utf-8").replace("\r\n", "\n"),
        }
        (target / "result.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
        print(f"{case['id']:<34} exit={done.returncode} stdout={len(done.stdout)}B stderr={done.stderr[:70]!r}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
