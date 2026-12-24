"""Writes the licence texts of all Rust crates and page libraries into one file, for the installer.

    python tools/licences.py THIRD-PARTY.txt
"""
import json
import pathlib
import subprocess
import sys

root = pathlib.Path(__file__).resolve().parent.parent
meta = json.loads(subprocess.run(
    ["cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc"],
    cwd=root, check=True, capture_output=True, encoding="utf-8").stdout)
line = "=" * 78

out = ["Software of others inside this app, with the licence each one comes with.\n"]
missing = []
for file in sorted((root / "ui" / "vendor").glob("LICENSE-*")):
    out.append(f"\n{line}\n{file.name.removeprefix('LICENSE-')} (page library)\n{line}\n{file.read_text('utf-8')}")
for package in sorted(meta["packages"], key=lambda p: (p["name"], p["version"])):
    if package["source"] is None:  # this app itself
        continue
    folder = pathlib.Path(package["manifest_path"]).parent
    names = ("LICEN", "COPYING", "NOTICE", "UNLICENSE")
    texts = sorted(f for f in folder.iterdir() if f.is_file() and f.name.upper().startswith(names))
    out.append(f"\n{line}\n{package['name']} {package['version']}\nLicence: {package['license']}\n{package['repository'] or ''}\n{line}\n")
    out += [f.read_text("utf-8", errors="replace") + "\n" for f in texts]
    if not texts:
        missing.append(package["name"])
pathlib.Path(sys.argv[1]).write_text("".join(out), "utf-8")
print(f"{len(meta['packages']) - 1} crates, without a licence file of their own: {', '.join(missing) or 'none'}")
