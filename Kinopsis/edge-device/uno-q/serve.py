#!/usr/bin/env python3
"""Serve the locally installed Kinopsis kiosk bundle with SPA route fallback."""
import http.server
import http.client
import json
import os
import socketserver
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from device_api import DeviceError, get as get_device_state, post as post_device_command

ROOT = os.environ.get("KINOPSIS_WEB_ROOT", "/home/arduino/physio-web")
HOST = os.environ.get("KINOPSIS_WEB_HOST", "127.0.0.1")
PORT = int(os.environ.get("KINOPSIS_WEB_PORT", "4173"))
API_BASE = os.environ.get("KINOPSIS_API_BASE_URL", "https://physio-backend-b59p.onrender.com/api").rstrip("/")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path.startswith("/device-api/"):
            try:
                self._check_device_origin()
                self._send_json(200, get_device_state(path))
            except DeviceError as exc:
                self._send_json(exc.status, {"error": str(exc)})
            return
        if path == "/api" or path.startswith("/api/"):
            self._proxy_api()
            return
        if not os.path.exists(self.translate_path(self.path)):
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        path = urlsplit(self.path).path
        if not path.startswith("/device-api/"):
            if path == "/api" or path.startswith("/api/"):
                self._proxy_api()
            else:
                self._send_json(404, {"error": "Endpoint not found."})
            return
        try:
            self._check_device_origin()
            length = int(self.headers.get("Content-Length", "0"))
            if length < 1 or length > 8192:
                raise DeviceError("Invalid device-control request size.", 413)
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(payload, dict):
                raise DeviceError("Invalid device-control request.")
            self._send_json(200, post_device_command(path, payload))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": "Invalid JSON request."})
        except DeviceError as exc:
            self._send_json(exc.status, {"error": str(exc)})

    def do_PUT(self):
        self._proxy_api()

    def do_PATCH(self):
        self._proxy_api()

    def do_DELETE(self):
        self._proxy_api()

    def _proxy_api(self):
        """Forward same-origin kiosk API calls to cloud, avoiding browser CORS restrictions."""
        parsed = urlsplit(self.path)
        if not (parsed.path == "/api" or parsed.path.startswith("/api/")):
            self._send_json(404, {"error": "API endpoint not found."})
            return
        suffix = parsed.path[len("/api"):]
        url = API_BASE + suffix + (("?" + parsed.query) if parsed.query else "")
        length = int(self.headers.get("Content-Length", "0"))
        if length > 5 * 1024 * 1024:
            self._send_json(413, {"error": "API request is too large."})
            return
        body = self.rfile.read(length) if length else None
        headers = {}
        for name in ("Accept", "Authorization", "Content-Type"):
            value = self.headers.get(name)
            if value:
                headers[name] = value
        request = urllib.request.Request(url, data=body, headers=headers, method=self.command)
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                payload = response.read()
                self._send_proxy_response(response.status, response.headers.get("Content-Type", "application/json"), payload)
        except urllib.error.HTTPError as exc:
            payload = exc.read()
            self._send_proxy_response(exc.code, exc.headers.get("Content-Type", "application/json"), payload)
        except (urllib.error.URLError, TimeoutError, http.client.HTTPException, OSError) as exc:
            self._send_json(502, {"error": "Kinopsis cloud API is unavailable: " + str(getattr(exc, "reason", exc))})

    def _send_proxy_response(self, status, content_type, payload):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _check_device_origin(self):
        allowed_hosts = {"127.0.0.1:4173", "localhost:4173"}
        if self.headers.get("Host", "").lower() not in allowed_hosts:
            raise DeviceError("Device controls are available only on this UNO Q.", 403)
        origin = self.headers.get("Origin")
        if origin and origin not in {"http://127.0.0.1:4173", "http://localhost:4173"}:
            raise DeviceError("Device-control request origin was rejected.", 403)

    def _send_json(self, status, body):
        encoded = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)


class ReusableTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    with ReusableTCPServer((HOST, PORT), Handler) as server:
        server.serve_forever()
