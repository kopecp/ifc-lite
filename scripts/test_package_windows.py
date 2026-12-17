# SPDX-License-Identifier: MPL-2.0
"""Verify Windows packaging without touching the actual checkout or viewer."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

from package_windows import assemble, REQUIRED, RUNTIME, DIST, MARKER
from unittest.mock import patch


class BundleTest(unittest.TestCase):
    def setUp(self):
        # Isolate the fixture from CI and pre-handoff's temporary Git index.
        self.enterContext(patch.dict(os.environ, {k: v for k, v in os.environ.items()
                                                  if not k.startswith("GIT_")}, clear=True))
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name).resolve() / "two words"
        self.root.mkdir()
        self.archive = self.root / "output.zip"
        self.git("init", "--quiet")
        for name in REQUIRED:
            self.write(name)
        self.git("add", "--", *REQUIRED)
        self.git("-c", "user.name=Bundle Test", "-c", "user.email=bundle@example.invalid",
                 "-c", "commit.gpgSign=false", "commit", "--quiet", "-m", "Local package fixture")
        self.revision = self.git("rev-parse", "HEAD")
        for name in RUNTIME:
            self.write(name)
        self.write(DIST / "index.html")
        self.write(DIST / "assets/runtime.wasm")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, text=True).strip()

    def write(self, name):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"fixture")

    def test_committed_sources_and_built_runtime_without_private_files(self):
        self.write("private.ifc")
        self.write(".env")
        self.write(".local-analysis/job.json")
        self.write(DIST / "_fixtures/run.ifc")
        self.write(DIST / "assets/debug.js.map")
        assemble(self.root, self.archive, self.revision)
        with ZipFile(self.archive) as z:
            self.assertEqual(json.loads(z.read(MARKER))["revision"], self.revision)
            self.assertEqual({name for name in z.namelist() if not name.endswith("/")},
                             {*REQUIRED, *RUNTIME, MARKER, "apps/viewer/dist/index.html",
                              "apps/viewer/dist/assets/runtime.wasm"})

    def test_untracked_drawing_in_viewer_build_is_rejected(self):
        self.write(DIST / "samples/private.ifc")
        with self.assertRaisesRegex(RuntimeError, "Unversioned"):
            assemble(self.root, self.archive, self.revision)


if __name__ == "__main__":
    unittest.main()
