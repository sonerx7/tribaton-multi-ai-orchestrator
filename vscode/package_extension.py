"""Build a local VSIX from an allowlist, including the repository license."""
from pathlib import Path
import json
import shutil
import subprocess
import tempfile

source = Path(__file__).resolve().parent
version = json.loads((source / "package.json").read_text(encoding="utf-8"))["version"]
target = Path.cwd() / f"tribaton-{version}.vsix"
with tempfile.TemporaryDirectory(prefix="tribaton-vsix-") as directory:
    for name in ("package.json", "client.js", "extension.js", "README.md"):
        shutil.copyfile(source / name, Path(directory) / name)
    shutil.copyfile(source.parent / "LICENSE", Path(directory) / "LICENSE")
    npx = shutil.which("npx.cmd") or shutil.which("npx")
    if not npx:
        raise SystemExit("npx required")
    subprocess.run([npx, "--yes", "@vscode/vsce@4.1.1", "package", "--no-dependencies", "--out", str(target)],
                   cwd=directory, check=True)
