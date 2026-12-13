#!/usr/bin/env bash

set -euo pipefail

APP_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_ROOT"

PYTHON_BIN="${PYTHON_BIN:-python3}"

PYTHON="$APP_ROOT/.venv/bin/python"
if [[ ! -x "$PYTHON" ]]; then
  "$PYTHON_BIN" -m venv "$APP_ROOT/.venv"
fi
# An interrupted install can leave an interpreter without runtime packages.
# As on Windows, retry only when required imports are actually missing.
if ! "$PYTHON" -c "import aiohttp, av, PIL, numpy" >/dev/null 2>&1; then
  "$PYTHON" -m pip install --disable-pip-version-check -r "$APP_ROOT/requirements.txt"
fi

if [[ -n "${H3_LLAMA_SERVER:-}" || -n "${H3_MODEL_ROOT:-}" || -n "${H3_MODEL:-}" || -n "${H3_PROJECTOR:-}" ]]; then
  H3_APP_ROOT="$APP_ROOT" "$PYTHON" - <<'PY'
import json
import os
from pathlib import Path

root = Path(os.environ["H3_APP_ROOT"])
path = root / "data" / "managed_gguf.json"

try:
    config = json.loads(path.read_text(encoding="utf-8"))
except (OSError, ValueError):
    config = {}

if not isinstance(config, dict):
    config = {}

server = os.environ.get("H3_LLAMA_SERVER", "").strip()
model_root = os.environ.get("H3_MODEL_ROOT", "").strip()
model = os.environ.get("H3_MODEL", "").strip()
projector = os.environ.get("H3_PROJECTOR", "").strip()

if server:
    config["server_path"] = server

if model_root:
    roots = config.get("model_roots")
    if not isinstance(roots, list):
        roots = []
    if model_root not in roots:
        roots.append(model_root)
    config["model_roots"] = roots

if model:
    config["selected_model"] = model

if projector:
    config["selected_projector"] = projector

path.parent.mkdir(parents=True, exist_ok=True)
temporary = path.with_suffix(".tmp")
temporary.write_text(json.dumps(config, indent=2), encoding="utf-8")
os.replace(temporary, path)
PY
fi

exec "$PYTHON" -m h3_standalone "$@"
