"""Build a local VSIX from an allowlist, including the repository license."""
from pathlib import Path
import json
import shutil
import subprocess
import tempfile

source = Path(__file__).resolve().parent
version = json.loads((source / "package.json").read_text(encoding="utf-8"))["version"]
target = Path.cwd() / f"tribaton-{version}.vsix"
FILES = ("package.json", "package.nls.json", "package.nls.tr.json", "client.js", "chats.js", "i18n.js", "extension.js",
         "README.md", "CHANGELOG.md")
with tempfile.TemporaryDirectory(prefix="tribaton-vsix-") as directory:
    for name in FILES:
        shutil.copyfile(source / name, Path(directory) / name)
    shutil.copytree(source / "media", Path(directory) / "media")
    shutil.copyfile(source.parent / "LICENSE", Path(directory) / "LICENSE")
    npx = shutil.which("npx.cmd") or shutil.which("npx")
    if not npx:
        raise SystemExit("npx required")
    subprocess.run([npx, "--yes", "@vscode/vsce@4.1.1", "package", "--no-dependencies", "--out", str(target)],
                   cwd=directory, check=True)
