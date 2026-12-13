"""Exercise interrupted startup without pip, the network, or a real environment."""

import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


def find_bash():
    if os.name == "nt":
        candidate = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Git/bin/bash.exe"
        return str(candidate) if candidate.is_file() else None  # do not start WSL
    return shutil.which("bash")


@unittest.skipUnless(find_bash(), "requires Bash")
class LinuxLauncherTests(unittest.TestCase):
    def test_existing_environment_is_repaired_once_when_imports_fail(self):
        launcher = Path(__file__).resolve().parents[1] / "start-linux.sh"
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            (root / "start-linux.sh").write_text(launcher.read_text(encoding="utf-8"), encoding="utf-8", newline="\n")
            python = root / ".venv/bin/python"
            python.parent.mkdir(parents=True)
            python.write_text("""#!/usr/bin/env bash
case "$1 $2" in
  "-c import "*) test -e installed ;;
  "-m pip") echo "$*" >> installs; touch installed ;;
  "-m h3_standalone") test -e installed && echo started ;;
  *) exit 20 ;;
esac
""", encoding="utf-8", newline="\n")
            python.chmod(0o755)
            env = {k:v for k,v in os.environ.items() if not k.startswith("H3_")}
            # Never provision a real environment if a Windows mount lacks +x.
            env["PYTHON_BIN"] = "not-a-python-executable"
            for _ in range(2):
                run = subprocess.run([find_bash(), "start-linux.sh"], cwd=root, env=env,
                                     text=True, capture_output=True, timeout=15)
                self.assertEqual(run.returncode, 0, run.stderr)
                self.assertIn("started", run.stdout)
            self.assertEqual((root / "installs").read_text().count("pip install"), 1)
