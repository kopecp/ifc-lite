# SPDX-License-Identifier: MPL-2.0
from http.client import HTTPConnection
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Thread
import unittest
from windows_http import viewer_server


class WindowsBundleTests(unittest.TestCase):
    def test_isolated_static_bundle_with_spaces_mime_routes_and_traversal(self):
        with tempfile.TemporaryDirectory(prefix="IFC Lite package ") as folder:
            root = Path(folder)
            dist = root / "apps/viewer/dist"
            dist.mkdir(parents=True)
            (dist / "index.html").write_text("<html>Viewer</html>")
            (dist / "engine.wasm").write_bytes(b"\0asm")
            (dist / "bundle.js").write_text("export {}")
            (root / "secret.txt").write_text("private")
            with viewer_server(dist, 0, "test-installation") as server:
                thread = Thread(target=server.serve_forever)
                thread.start()
                try:
                    def get(path):
                        connection = HTTPConnection(*server.server_address, timeout=3)
                        try:
                            connection.request("GET", path)
                            response = connection.getresponse()
                            return response.status, {key.lower(): value for key, value in response.getheaders()}, response.read()
                        finally:
                            connection.close()
                    status, headers, body = get("/projects/new")
                    self.assertEqual((status, body), (200, b"<html>Viewer</html>"))
                    self.assertEqual(headers["cross-origin-opener-policy"], "same-origin")
                    self.assertEqual(headers["cross-origin-embedder-policy"], "credentialless")
                    self.assertEqual(get("/engine.wasm")[1]["content-type"], "application/wasm")
                    self.assertEqual(get("/bundle.js")[1]["content-type"], "text/javascript")
                    self.assertEqual(get("/missing.js")[0], 404)
                    self.assertEqual(get("/%2e%2e/%2e%2e/secret.txt")[0], 403)
                    self.assertEqual(get("/..%5csecret.txt")[0], 403)
                    self.assertIn(b"test-installation", get("/__ifclite_windows_health")[2])
                finally:
                    server.shutdown()
                    thread.join()

    def test_bundle_without_git_checks_without_listeners_or_dependencies(self):
        with tempfile.TemporaryDirectory(prefix="IFC Lite no git ") as folder:
            root = Path(folder)
            (root / "WINDOWS-BUNDLE.json").write_text("{}")
            (root / "apps/viewer/dist").mkdir(parents=True)
            (root / "apps/viewer/dist/index.html").write_text("viewer")
            (root / "tools/sustainability").mkdir(parents=True)
            (root / "tools/sustainability/server.py").write_text("raise RuntimeError('must not import during check')")
            runner = str(Path(__file__).with_name("windows-run.py"))
            result = subprocess.run([sys.executable, runner, "--root", str(root), "--check"], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('"mode": "bundle"', result.stdout)
            (root / "apps/viewer/dist/index.html").unlink()
            broken = subprocess.run([sys.executable, runner, "--root", str(root), "--check"], capture_output=True, text=True)
            self.assertNotEqual(broken.returncode, 0)
            self.assertIn("Incomplete Windows package", broken.stderr)


if __name__ == "__main__":
    unittest.main()
