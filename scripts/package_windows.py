# SPDX-License-Identifier: MPL-2.0
"""Build a shareable Windows ZIP from one committed revision and its viewer."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
DIST = Path("apps/viewer/dist")
MARKER = "WINDOWS-BUNDLE.json"
RUNTIME = ("packages/wasm/pkg/ifc-lite.js", "packages/wasm/pkg/ifc-lite_bg.wasm")
REQUIRED = ("SETUP_WINDOWS.cmd", "START_WINDOWS.cmd", "scripts/windows-run.py",
            "scripts/setup-analysis.ps1", "tools/sustainability/server.py", "LOCAL_DEVELOPMENT.md")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True, encoding="utf-8").strip()


def revision():
    if git("status", "--porcelain", "--untracked-files=no"):
        raise RuntimeError("Commit or put aside tracked changes before building a release.")
    return git("rev-parse", "HEAD")


def viewer_files(root, tracked):
    """Include compiled assets and versioned public files. Reject links and private test inputs."""
    for path in sorted((root / DIST).rglob("*")):
        relative = path.relative_to(root / DIST)
        if path.is_symlink() or path.is_junction() or not path.resolve().is_relative_to(root / DIST):
            raise RuntimeError(f"Unexpected link inside viewer output: {relative}")
        if not path.is_file() or path.suffix == ".map":
            continue
        if relative.parts[0] in {".vite", "_fixtures"}:
            continue
        if path.suffix.lower() in {".ifc", ".ifczip", ".ifcx", ".pdf", ".jpg", ".jpeg", ".png"}:
            public = "apps/viewer/public/" + relative.as_posix()
            generated = relative.parts[0] in {"assets", "cesium", "icons"} or relative.name == "apple-touch-icon.png"
            if public not in tracked and not (generated and path.suffix.lower() in {".jpg", ".jpeg", ".png"}):
                raise RuntimeError(f"Unversioned drawing or model in viewer output: {relative}")
        yield path


def assemble(root, archive, commit):
    # git archive excludes the repository history, local environments,
    # downloaded models, test results and untracked working projects.
    subprocess.run(["git", "archive", "--format=zip", "-3", "-o", str(archive), commit], cwd=root, check=True)
    with ZipFile(archive, "a", compression=ZIP_DEFLATED, compresslevel=4) as bundle:
        tracked = set(bundle.namelist())
        missing = set(REQUIRED) - tracked
        if missing:
            raise RuntimeError(f"Missing tracked launcher files: {sorted(missing)}")
        for path in viewer_files(root, tracked):
            bundle.write(path, path.relative_to(root).as_posix())
        for name in RUNTIME:
            if name not in tracked:
                bundle.write(root / name, name)
        bundle.writestr(MARKER, json.dumps({"format": 1, "revision": commit}, indent=2))
    with ZipFile(archive) as check:
        entries = check.namelist()
        if len(set(name.casefold() for name in entries)) != len(entries):
            raise RuntimeError("Case-insensitive path collision in Windows ZIP.")
        if "apps/viewer/dist/index.html" not in entries or not any(
                name.startswith("apps/viewer/dist/assets/") and name.endswith(".wasm") for name in entries):
            raise RuntimeError("Missing compiled viewer or wasm assets.")
        corrupt = check.testzip()
        if corrupt:
            raise RuntimeError(f"Bad ZIP entry: {corrupt}")


def main():
    commit = revision()
    viewer = ROOT / "apps/viewer"
    if any((viewer / name).exists() for name in (".env", ".env.local", ".env.production", ".env.production.local")):
        raise RuntimeError("Build from a checkout without viewer .env files to avoid sharing local values.")
    if any(name.startswith("VITE_") or name == "IFC_REGISTRY_TARGET" for name in os.environ):
        raise RuntimeError("Remove local VITE_* and IFC_REGISTRY_TARGET settings from the build environment.")
    public = viewer / "public"
    tracked = set(git("ls-files", "-z", "--", "apps/viewer/public/").split("\0"))
    for path in public.rglob("*"):
        if path.is_file() and path.relative_to(ROOT).as_posix() not in tracked:
            raise RuntimeError(f"Unversioned viewer public file: {path.name}. Build from a clean checkout.")
    subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                    "scripts/local-viewer.ps1", "-Mode", "build"], cwd=ROOT, check=True)
    if revision() != commit:
        raise RuntimeError("The source changed during the viewer build.")
    output = ROOT / "dist"
    output.mkdir(exist_ok=True)
    target = output / f"ifc-lite-windows-{commit[:9]}.zip"
    with tempfile.TemporaryDirectory(dir=output) as temp:
        archive = Path(temp) / target.name
        assemble(ROOT, archive, commit)
        archive.replace(target)
    print(target)


if __name__ == "__main__":
    main()
