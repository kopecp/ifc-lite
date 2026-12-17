# SPDX-License-Identifier: MPL-2.0
"""Loopback static bundle server. No source tree or directory listing is served."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from urllib.parse import unquote, urlsplit


class ViewerHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript",
                      ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json"}

    def __init__(self, *args, directory, installation, **kwargs):
        self.dist = Path(directory).resolve()
        self.installation = installation
        super().__init__(*args, directory=str(self.dist), **kwargs)

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_head(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/__ifclite_windows_health":
            body = json.dumps({"service": "ifc-lite-windows", "installation": self.installation}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            from io import BytesIO
            return BytesIO(body)
        # Windows accepts backslashes as separators. Reject both traversal forms.
        if "\\" in path or "\0" in path or any(p in ("..", ".") for p in path.split("/")):
            self.send_error(403)
            return None
        target = (self.dist / path.lstrip("/")).resolve()
        if not target.is_relative_to(self.dist):
            self.send_error(403)
            return None
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            if Path(path).suffix:
                self.send_error(404)
                return None
            target = self.dist / "index.html"
        target = target.resolve()
        if not target.is_relative_to(self.dist):
            self.send_error(403)
            return None
        self.path = "/" + target.relative_to(self.dist).as_posix()
        return super().send_head()

    def list_directory(self, path):
        self.send_error(403)
        return None

    def log_message(self, format, *args):
        if args and str(args[1] if len(args) > 1 else "").startswith(("4", "5")):
            super().log_message(format, *args)


def viewer_server(dist, port, installation):
    return ThreadingHTTPServer(("127.0.0.1", port),
        partial(ViewerHandler, directory=dist, installation=installation))
