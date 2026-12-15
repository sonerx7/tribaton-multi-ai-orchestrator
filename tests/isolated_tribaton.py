"""Load an uncached CLI instance whose state paths cannot point to the user's installation."""
import importlib.util
import os
from pathlib import Path
import tempfile
from unittest.mock import patch


def load_test_cli():
    root = Path(__file__).resolve().parents[1]
    home = Path(tempfile.mkdtemp(prefix="tribaton-test-"))
    spec = importlib.util.spec_from_file_location("tribaton_test_instance", root / "tribaton.py")
    module = importlib.util.module_from_spec(spec)
    with patch.dict(os.environ, {"TRIBATON_HOME": str(home)}):
        spec.loader.exec_module(module)
    for key in ("HOME", "JOBS", "SETTINGS", "WORKERS", "EDITS", "EVENTS", "CODEX_WORKER_HOME"):
        path = getattr(module, key).resolve()
        if path != home.resolve() and home.resolve() not in path.parents:
            raise RuntimeError(f"unsafe test path: {key}")
    return module
