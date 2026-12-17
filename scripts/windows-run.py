# SPDX-License-Identifier: MPL-2.0
"""One visible controller for packaged viewer and local analysis listeners."""
import argparse
from contextlib import ExitStack
import hashlib
import json
import os
import socket
from pathlib import Path
import subprocess
import sys
import threading
import time
from urllib.error import URLError
from urllib.request import urlopen
import webbrowser
from windows_http import viewer_server


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--port", type=int, default=5173)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve()
    if not 1024 <= args.port <= 65535 or args.port == 8766:
        raise ValueError("Viewer port must be 1024-65535 and different from analysis port 8766.")
    bundle = (root / "WINDOWS-BUNDLE.json").is_file()
    if bundle and not (root / "apps/viewer/dist/index.html").is_file():
        raise ValueError("Incomplete Windows package. Extract the entire ZIP into one folder.")
    if not bundle and not (root / ".git").exists():
        raise ValueError("This source archive has no Windows bundle. Use the packaged ZIP containing WINDOWS-BUNDLE.json.")
    if not (root / "tools/sustainability/server.py").is_file():
        raise ValueError("The local analysis server is missing from this package.")
    if args.check:
        print(json.dumps({"mode": "bundle" if bundle else "development", "viewer": f"http://127.0.0.1:{args.port}",
                          "analysis": "http://127.0.0.1:8766", "python": sys.executable}))
        return
    installation = hashlib.sha256(str(root).casefold().encode()).hexdigest()
    address = f"http://127.0.0.1:{args.port}"
    if bundle:
        try:
            with urlopen(address + "/__ifclite_windows_health", timeout=1) as response:
                existing = json.load(response)
            if existing == {"service": "ifc-lite-windows", "installation": installation}:
                print("This installation is already running.")
                if not args.no_browser:
                    webbrowser.open(address)
                return
        except (URLError, TimeoutError, ValueError):
            # swallow-ok: missing listener / different app is checked by bind below.
            pass
    os.environ["IFC_LITE_VIEWER_PORT"] = str(args.port)
    sys.path.insert(0, str(root / "tools/sustainability"))
    from server import Handler, ThreadingHTTPServer
    process = None
    with ExitStack() as stack:
        analysis = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", 8766), Handler))
        servers = [analysis]
        if bundle:
            servers.append(stack.enter_context(viewer_server(root / "apps/viewer/dist", args.port, installation)))
        else:
            with socket.socket() as available:
                available.bind(("127.0.0.1", args.port))
            # Only this child tree is owned by the controller. Existing listeners
            # are never stopped, and a conflicting analysis port fails first.
            process = subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                str(root / "scripts/local-viewer.ps1"), "-Mode", "dev", "-Port", str(args.port)], cwd=root)
        for server in servers:
            threading.Thread(target=server.serve_forever, daemon=True).start()
        print(f"Viewer {address}\nLocal analysis http://127.0.0.1:8766\nKeep this window open. Press Ctrl+C to stop.", flush=True)
        try:
            if not args.no_browser:
                # Vite may first build workspace packages. Open only when ready.
                for _ in range(600):
                    if process is not None and process.poll() is not None:
                        raise RuntimeError("The development viewer stopped. Read its build diagnostic above.")
                    try:
                        with urlopen(address, timeout=1):
                            break
                    except (URLError, TimeoutError):
                        time.sleep(.5)
                else:
                    raise RuntimeError("The viewer did not become ready. See the console output.")
                webbrowser.open(address)
            while process is None or process.poll() is None:
                time.sleep(.5)
            if process.returncode:
                raise RuntimeError(f"Development viewer stopped with exit {process.returncode}.")
        except KeyboardInterrupt:
            print("Stopping this viewer and its local analysis listener.")
        finally:
            for server in servers:
                server.shutdown()
            if process is not None and process.poll() is None:
                subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], check=False)
                process.wait(timeout=10)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Startup failed: {error}\nExisting services were left running. Check ports 5173 and 8766, or run SETUP_WINDOWS.cmd.", file=sys.stderr)
        sys.exit(1)
