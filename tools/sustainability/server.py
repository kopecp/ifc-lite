# SPDX-License-Identifier: MPL-2.0
"""Loopback-only bridge. Each compute job gets its own interruptible process."""
import json
import math
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import select
import subprocess
import sys
import threading
import time
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[2]
ADDRESS = "127.0.0.1", 8766
BUSY = threading.BoundedSemaphore(2)
MAX_BYTES = 40 * 1024**2
ROUTES = {"/v1/ocr", "/v1/ai", "/v1/energy", "/v1/cfd"}
PORTS = {5173, 4173, int(os.environ.get("IFC_LITE_VIEWER_PORT", "5173"))}
ORIGINS = {f"http://{name}:{port}" for name in ("127.0.0.1", "localhost") for port in PORTS}


def options(route, query, length):
    if route in ("/v1/energy", "/v1/cfd"):
        return {}
    args = parse_qs(query, max_num_fields=7)
    width, height = (int(args[key][0]) for key in ("width", "height"))
    if not (1 <= width <= 3072 and 1 <= height <= 3072 and width * height * 4 == length):
        raise ValueError("Invalid raster dimensions.")
    config = dict(width=width, height=height)
    if route == "/v1/ai":
        config["device"] = args.get("device", ["auto"])[0]
        if config["device"] not in ("auto", "cpu", "gpu"):
            raise ValueError("Invalid inference device.")
        for key, name in (("metresPerPixel", "metres_per_pixel"), ("minLength", "min_length"),
                          ("minThickness", "min_thickness"), ("maxThickness", "max_thickness")):
            value = float(args[key][0])
            if not math.isfinite(value) or not 0 < value <= 1000:
                raise ValueError("Invalid wall detector scale or dimension.")
            config[name] = value
    return config


def execute(route, params, payload, connection):
    python = sys.executable
    if route == "/v1/ai":
        python = ROOT / ".venv-plan-ai" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        if not python.is_file():
            raise ValueError("Install the local D-FINE model first. See tools/sustainability.")
    args = [str(python), str(Path(__file__).with_name("worker.py")), route, json.dumps(params)]
    env = dict(os.environ, PYTHONUTF8="1", OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="2",
               PIP_NO_INDEX="1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    with subprocess.Popen(args, cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, env=env) as job:
        limit = 360 if route == "/v1/cfd" else 180
        stop = time.monotonic() + limit
        try:
            while True:
                try:
                    output, err = job.communicate(payload, timeout=0.5)
                    break
                except subprocess.TimeoutExpired:
                    payload = None
                    if time.monotonic() > stop or select.select([connection], [], [], 0)[0]:
                        raise ValueError(f"Analysis cancelled or over the {limit} second time limit.")
        finally:
            if job.poll() is None:
                job.kill()
                job.communicate()
        # The worker frames its JSON after any output from native libraries.
        body = output.rpartition(b"\nIFCLITE_RESULT\n")[2]
        if job.returncode or not body:
            print(err.decode("utf8", errors="replace")[-1500:], file=sys.stderr)
            raise ValueError("The local analysis process failed. Check the analysis console and installed dependencies.")
        if len(body) > 96 * 1024**2:
            raise ValueError("Preview is too large. Compute fewer levels at once.")
        return body


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(20)

    def authorized(self):
        return (self.headers.get("Host") == "127.0.0.1:8766" and self.headers.get("Origin") in ORIGINS
                and urlsplit(self.path).path in ROUTES)

    def reply(self, status, data=b""):
        if isinstance(data, str):
            data = json.dumps({"error": data[:500]}).encode()
        self.send_response(status)
        if self.headers.get("Origin") in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "X-IFC-Lite-Analysis, Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if data:
            self.wfile.write(data)

    def do_OPTIONS(self):
        self.reply(204 if self.authorized() else 403)

    def do_POST(self):
        if not self.authorized() or self.headers.get("X-IFC-Lite-Analysis") != "1":
            return self.reply(403, "Local viewer required.")
        if not BUSY.acquire(blocking=False):
            return self.reply(429, "Analysis is busy. Wait for another job to finish.")
        try:
            url = urlsplit(self.path)
            length = int(self.headers.get("Content-Length", "0"))
            expected = "application/json" if url.path == "/v1/energy" else "application/octet-stream"
            maximum = 512 * 1024**2 if url.path == "/v1/cfd" else MAX_BYTES
            if not 0 < length <= maximum or self.headers.get("Content-Type") != expected:
                return self.reply(413, f"Request format or size exceeds the local limit ({maximum // 1024**2} MiB).")
            params = options(url.path, url.query, length)
            payload = self.rfile.read(length)
            if len(payload) != length:
                return self.reply(400, "Incomplete request.")
            body = execute(url.path, params, payload, self.connection)
            self.reply(422 if body.startswith(b'{"error":') else 200, body)
        except (ValueError, KeyError) as error:
            self.reply(400, str(error))
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        finally:
            BUSY.release()


if __name__ == "__main__":
    with ThreadingHTTPServer(ADDRESS, Handler) as server:
        print("IFC Lite local analysis on http://127.0.0.1:8766", flush=True)
        server.serve_forever()
