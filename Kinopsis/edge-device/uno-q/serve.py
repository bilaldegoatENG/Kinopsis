#!/usr/bin/env python3
"""Serve the locally installed Kinopsis kiosk bundle with SPA route fallback.

/api/* is forwarded to the cloud API (same origin for the browser, so no CORS). When the cloud
cannot be reached, patients still sign in and exercise: kiosk_sync checks their password against
the locally synced data and keeps their sessions until the kiosk is back online.
"""
import http.client
import http.server
import json
import os
import socketserver
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from device_api import DeviceError, get as get_device_state, post as post_device_command
import kiosk_sync

ROOT = os.environ.get("KINOPSIS_WEB_ROOT", "/home/arduino/physio-web")
HOST = os.environ.get("KINOPSIS_WEB_HOST", "127.0.0.1")
PORT = int(os.environ.get("KINOPSIS_WEB_PORT", "4173"))
API_BASE = os.environ.get("KINOPSIS_API_BASE_URL", "https://physio-backend-b59p.onrender.com/api").rstrip("/")
MAX_API_BODY = 5 * 1024 * 1024
# Sign-in waits this long for the cloud before checking the password on the kiosk instead.
LOGIN_CLOUD_TIMEOUT = int(os.environ.get("KINOPSIS_LOGIN_CLOUD_TIMEOUT", "30"))

KIOSK = None  # kiosk_sync.KioskRuntime, created at start-up


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        # The pages must always be re-read, or Chromium keeps showing the previous build after an
        # update (the hashed files under /assets/ may be cached: their names change with each build).
        if self.command == "GET" and not urlsplit(self.path).path.startswith(("/assets/", "/api/", "/device-api/")):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        path = urlsplit(self.path).path
        if path.startswith("/device-api/"):
            try:
                self._check_device_origin()
                if path == "/device-api/sync/status":
                    self._send_json(200, self._sync_status())
                else:
                    self._send_json(200, get_device_state(path))
            except DeviceError as exc:
                self._send_json(exc.status, {"error": str(exc)})
            return
        if path == "/api" or path.startswith("/api/"):
            self._handle_api()
            return
        if not os.path.exists(self.translate_path(self.path)):
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        path = urlsplit(self.path).path
        if not path.startswith("/device-api/"):
            if path == "/api" or path.startswith("/api/"):
                self._handle_api()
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
            if path == "/device-api/sync/now":
                if KIOSK:
                    KIOSK.sync.trigger()
                self._send_json(200, self._sync_status())
                return
            self._send_json(200, post_device_command(path, payload))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": "Invalid JSON request."})
        except DeviceError as exc:
            self._send_json(exc.status, {"error": str(exc)})

    def do_PUT(self):
        self._handle_api()

    def do_PATCH(self):
        self._handle_api()

    def do_DELETE(self):
        self._handle_api()

    # ------------------------------------------------------------------ /api

    def _handle_api(self):
        parsed = urlsplit(self.path)
        if not (parsed.path == "/api" or parsed.path.startswith("/api/")):
            self._send_json(404, {"error": "API endpoint not found."})
            return
        suffix = parsed.path[len("/api"):]
        length = int(self.headers.get("Content-Length", "0"))
        if length > MAX_API_BODY:
            self._send_json(413, {"error": "API request is too large."})
            return
        body = self.rfile.read(length) if length else None
        token = kiosk_sync.bearer_token(self.headers.get("Authorization"))

        if KIOSK and self.command == "POST" and suffix == "/auth/kiosk-login":
            self._kiosk_login(parsed.query, body)
            return
        if KIOSK and self.command == "POST" and suffix in ("/auth/refresh", "/auth/logout"):
            refresh = self._json_field(body, "refreshToken")
            if kiosk_sync.is_offline_token(refresh):
                if suffix == "/auth/logout":
                    self._send_json(204, None)
                else:
                    self._send_json(*KIOSK.sign_in.refresh(refresh))
                return
        # A patient signed in offline: answered from the kiosk's copy (sign-in pages still go to the cloud).
        if KIOSK and kiosk_sync.is_offline_token(token) and not suffix.startswith("/auth/"):
            self._answer_offline_patient(token, suffix, parsed.query, body)
            return

        try:
            status, content_type, payload = self._forward(suffix, parsed.query, body)
        except kiosk_sync.CloudUnavailable as exc:
            if self._queue_if_trusted(suffix, token, body):
                return
            self._send_json(502, {"error": "Kinopsis cloud API is unavailable: " + str(exc)})
            return
        if status in (502, 503, 504) and self._queue_if_trusted(suffix, token, body):
            return
        if KIOSK and status == 200 and self.command == "POST" and suffix == "/auth/refresh":
            KIOSK.trusted.remember(self._parse(payload))
        self._send_raw(status, content_type, payload)

    def _kiosk_login(self, query, body):
        """The cloud decides when it answers; the kiosk checks the password only when it cannot."""
        try:
            status, content_type, payload = self._forward("/auth/kiosk-login", query, body, timeout=LOGIN_CLOUD_TIMEOUT)
        except kiosk_sync.CloudUnavailable:
            status = None
        if status is None or status in (502, 503, 504):
            self._send_json(*KIOSK.sign_in.login(self._parse(body)))
            return
        if status == 200:
            KIOSK.trusted.remember(self._parse(payload))
            KIOSK.sync.trigger()  # the cloud is up: refresh the local copy soon
        self._send_raw(status, content_type, payload)

    def _answer_offline_patient(self, token, suffix, query, body):
        patient = KIOSK.tokens.verify(token, "access")
        if not patient:
            self._send_json(401, {"error": "Unauthorized", "message": "Your offline sign-in has ended. Sign in again."})
            return
        self._send_json(*kiosk_sync.local_api(KIOSK.store, patient, self.command, suffix, self._parse(body), query))

    def _queue_if_trusted(self, suffix, token, body):
        """A patient who signed in online finished a session while the cloud is unreachable."""
        if not (KIOSK and self.command == "POST" and suffix == "/sessions/sync"):
            return False
        patient_id = KIOSK.trusted.patient_id(token)
        session = self._parse(body)
        if patient_id is None or not kiosk_sync._valid_session_body(session):
            return False
        KIOSK.store.enqueue_session(patient_id, session)
        self._send_json(*kiosk_sync.queued_response(session))
        return True

    def _forward(self, suffix, query, body, timeout=90):
        """Forward to the cloud API. Raises kiosk_sync.CloudUnavailable when it cannot be reached."""
        url = API_BASE + suffix + (("?" + query) if query else "")
        headers = {}
        for name in ("Accept", "Authorization", "Content-Type"):
            value = self.headers.get(name)
            if value:
                headers[name] = value
        if kiosk_sync.is_offline_token(kiosk_sync.bearer_token(headers.get("Authorization"))):
            headers.pop("Authorization")  # the cloud does not know the kiosk's own tokens
        request = urllib.request.Request(url, data=body, headers=headers, method=self.command)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.status, response.headers.get("Content-Type", "application/json"), response.read()
        except urllib.error.HTTPError as exc:
            return exc.code, exc.headers.get("Content-Type", "application/json"), exc.read()
        except (urllib.error.URLError, TimeoutError, http.client.HTTPException, OSError) as exc:
            raise kiosk_sync.CloudUnavailable(str(getattr(exc, "reason", exc)))

    @staticmethod
    def _parse(raw):
        try:
            return json.loads(raw) if raw else None
        except (ValueError, UnicodeDecodeError):
            return None

    def _json_field(self, raw, field):
        data = self._parse(raw)
        return data.get(field) if isinstance(data, dict) else None

    def _sync_status(self):
        if not KIOSK:
            return {"registered": False, "patients": 0, "pendingUploads": 0, "rejectedUploads": 0}
        return KIOSK.store.status()

    # ------------------------------------------------------------------ responses

    def _send_raw(self, status, content_type, payload):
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
        if body is None:
            self.send_response(status)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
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
    KIOSK = kiosk_sync.KioskRuntime(api_base=API_BASE)
    KIOSK.sync.start()
    with ReusableTCPServer((HOST, PORT), Handler) as server:
        server.serve_forever()
