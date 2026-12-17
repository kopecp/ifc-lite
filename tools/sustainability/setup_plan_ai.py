# SPDX-License-Identifier: MPL-2.0
"""Explicit network setup for the optional local model. No private inputs needed."""
import argparse
import hashlib
import json
import shutil
import tempfile
import urllib.request
import zipfile
from pathlib import Path

from plan_ai import ASSET_HASHES, DFINE_REVISION, MODEL_ID, REVISION, _directory

ARCHIVE_HASH = "be84234b480b1a341fac0b55194f969976ce56941c3dc1f77763bc87800ab033"


def download(url: str, target: Path, expected: str | None = None):
    target.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url, timeout=120) as response, target.open("wb") as output:
        shutil.copyfileobj(response, output)
    if expected:
        with target.open("rb") as source:
            actual = hashlib.file_digest(source, "sha256").hexdigest()
        if actual != expected:
            raise RuntimeError(f"Checksum mismatch for {target.name}")


def install(directory: Path):
    directory.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="plan-ai-", dir=directory) as temporary:
        staging = Path(temporary)
        for filename in [*ASSET_HASHES, "LICENSE", "NOTICE", "README.md"]:
            download(f"https://huggingface.co/{MODEL_ID}/resolve/{REVISION}/{filename}",
                     staging / filename, ASSET_HASHES.get(filename))
        archive = staging / "dfine.zip"
        download(f"https://github.com/Peterande/D-FINE/archive/{DFINE_REVISION}.zip", archive, ARCHIVE_HASH)
        with zipfile.ZipFile(archive) as source:
            for entry in source.infolist():
                target = (staging / entry.filename).resolve()
                if not target.is_relative_to(staging.resolve()):
                    raise RuntimeError("Model source archive contains an unsafe path.")
            source.extractall(staging)
        for filename in [*ASSET_HASHES, "LICENSE", "NOTICE", "README.md"]:
            target = directory / filename
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(staging / filename, target)
        shutil.copytree(staging / f"D-FINE-{DFINE_REVISION}", directory / f"D-FINE-{DFINE_REVISION}", dirs_exist_ok=True)
        (directory / "installation.json").write_text(json.dumps({"model": MODEL_ID, "revision": REVISION,
            "dfineRevision": DFINE_REVISION, "license": "Apache-2.0", "assets": ASSET_HASHES}, indent=2), encoding="utf-8")
    print(f"Installed local wall model in {directory}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true", help="Explicitly authorize downloading public model files.")
    parser.add_argument("--model-dir", type=Path)
    args = parser.parse_args()
    if not args.download:
        parser.error("Pass --download to fetch public weights and code. No network request was made.")
    install(_directory(args.model_dir))
