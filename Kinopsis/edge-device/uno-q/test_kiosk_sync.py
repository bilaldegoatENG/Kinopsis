"""Tests for offline sign-in on the kiosk (kiosk_sync.py and its use in serve.py).

A fake cloud runs in a thread; it can be up, answering 503, or unreachable.
Run:  python3 -m unittest test_kiosk_sync.py
"""
import builtins
import contextlib
import http.server
import io
import json
import os
import shutil
import socket
import socketserver
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

import bcrypt

import kiosk_sync
import serve

DEVICE_ID = "KIOSK-TEST-0001"
API_KEY = "device-secret"


def spring_hash(password):
    """BCrypt hash in the $2a$ form Spring Security stores."""
    return "$2a$" + bcrypt.hashpw(password.encode(), bcrypt.gensalt(4)).decode()[4:]


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class FakeCloud:
    def __init__(self):
        self.mode = "up"  # "up" or "503"
        self.uploads = []
        self.alice_hash = spring_hash("Secret123")
        self.bob_hash = spring_hash("Bob12345")
        self.include_bob = True
        self.devices = {DEVICE_ID: API_KEY}
        cloud = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _reply(self, status, body):
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _body(self):
                n = int(self.headers.get("Content-Length", "0"))
                return json.loads(self.rfile.read(n)) if n else None

            def _device_ok(self):
                key = cloud.devices.get(self.headers.get("X-Device-Id"))
                return key is not None and self.headers.get("X-Api-Key") == key

            def do_GET(self):
                if cloud.mode == "503":
                    return self._reply(503, {"error": "waking up"})
                if self.path == "/api/device/kiosk/snapshot":
                    if not self._device_ok():
                        return self._reply(401, {"message": "Invalid or inactive device credentials"})
                    return self._reply(200, cloud.snapshot())
                return self._reply(404, {"message": "not found"})

            def do_POST(self):
                body = self._body()
                if cloud.mode == "503":
                    return self._reply(503, {"error": "waking up"})
                if self.path == "/api/device/kiosk/sessions":
                    if not self._device_ok():
                        return self._reply(401, {"message": "no"})
                    if body["session"]["clientSessionId"].startswith("reject"):
                        return self._reply(409, {"message": "not part of an approved prescription"})
                    cloud.uploads.append(body)
                    return self._reply(200, {"sessionId": len(cloud.uploads)})
                if self.path == "/api/auth/kiosk-login":
                    if body.get("username") == "alice" and body.get("password") == "Secret123":
                        return self._reply(200, {"token": "cloud-token-alice", "refreshToken": "cloud-refresh",
                                                 "expiresInSeconds": 900,
                                                 "user": {"id": 7, "username": "alice", "role": "PATIENT"}})
                    return self._reply(401, {"message": "Invalid username or password"})
                if self.path == "/api/sessions/sync":
                    return self._reply(200, {"sessionId": 99})
                if self.path == "/api/auth/login":
                    roles = {("admin", "Admin123"): "ADMIN", ("alice", "Secret123"): "PATIENT"}
                    role = roles.get((body.get("username"), body.get("password")))
                    if not role:
                        return self._reply(401, {"message": "Invalid username or password"})
                    return self._reply(200, {"token": "staff-token-" + role, "user": {"id": 1, "role": role}})
                if self.path == "/api/admin/devices":
                    if self.headers.get("Authorization") != "Bearer staff-token-ADMIN":
                        return self._reply(403, {"message": "Forbidden"})
                    cloud.devices[body["deviceId"]] = "issued-" + body["deviceId"]
                    return self._reply(200, {"deviceId": body["deviceId"], "apiKey": cloud.devices[body["deviceId"]]})
                return self._reply(404, {"message": "not found"})

        self.server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), H)
        self.server.daemon_threads = True
        self.url = "http://127.0.0.1:%d/api" % self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def snapshot(self):
        exercise = {"id": 3, "name": "Shoulder Raise", "analyzerKey": "shoulder_abduction_bilateral",
                    "analysisConfig": {"minAngle": 60}}
        alice = {"id": 7, "username": "alice", "email": "alice@example.com", "firstName": "Alice", "lastName": "A",
                 "passwordHash": self.alice_hash,
                 "profile": {"id": 7, "username": "alice", "role": "PATIENT", "mustChangePassword": True},
                 "assignments": [{"id": 41, "exercise": exercise, "status": "ACTIVE", "targetReps": 8}],
                 "recentSessions": [{"id": 500, "exerciseId": 3, "status": "COMPLETED"},
                                    {"id": 499, "exerciseId": 4, "status": "COMPLETED"}],
                 "progress": {"7": {"totals": {"sessions": 1}}, "30": {"totals": {"sessions": 2}},
                              "90": {"totals": {"sessions": 5}}},
                 "rehabProgress": {"7": {"range": 7}, "30": {"range": 30}, "90": {"range": 90}},
                 "performances": [{"id": 1, "value": 42}]}
        bob = {"id": 8, "username": "bob", "email": None, "firstName": "Bob", "lastName": "B",
               "passwordHash": self.bob_hash, "profile": {"id": 8, "username": "bob"}, "assignments": []}
        return {"deviceId": DEVICE_ID, "generatedAt": "2026-12-08T10:00:00",
                "patients": [alice] + ([bob] if self.include_bob else []), "exercises": [exercise]}

    def close(self):
        self.server.shutdown()
        self.server.server_close()


def session(csid="s-1", exercise_id=3):
    return {"clientSessionId": csid, "exerciseId": exercise_id, "assignmentId": 41, "roundsRequested": 8,
            "startedAt": "2026-12-08T10:00:00", "endedAt": "2026-12-08T10:05:00",
            "summary": {"roundsCompleted": 8, "correctReps": 7, "durationSeconds": 300}}


class KioskSyncTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.cloud = FakeCloud()
        self.kiosk = kiosk_sync.KioskRuntime(os.path.join(self.tmp, "data"), os.path.join(self.tmp, "config"),
                                             api_base=self.cloud.url)
        self.kiosk.store.save_credentials(DEVICE_ID, API_KEY, self.cloud.url)

    def tearDown(self):
        self.cloud.close()
        shutil.rmtree(self.tmp)

    def login(self, username, password):
        return self.kiosk.sign_in.login({"username": username, "password": password})

    def test_sync_downloads_every_active_patient_and_the_exercises(self):
        result = self.kiosk.sync.sync_once()
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["patients"], 2)
        status = self.kiosk.store.status()
        self.assertEqual((status["registered"], status["patients"], status["lastError"]), (True, 2, None))
        self.assertEqual(self.kiosk.store.exercise(3)["analysisConfig"], {"minAngle": 60})
        # Secrets on disk are private to the kiosk user.
        self.assertEqual(os.stat(self.kiosk.store.credentials_path).st_mode & 0o777, 0o600)
        self.assertEqual(os.stat(self.kiosk.store.db_path).st_mode & 0o777, 0o600)

    def test_offline_sign_in_checks_the_synced_password(self):
        self.kiosk.sync.sync_once()
        status, body = self.login("alice", "Secret123")
        self.assertEqual(status, 200)
        self.assertTrue(body["token"].startswith(kiosk_sync.TOKEN_PREFIX))
        self.assertEqual((body["user"]["id"], body["user"]["role"], body["user"]["offline"]), (7, "PATIENT", True))
        self.assertFalse(body["user"]["mustChangePassword"])  # a new password can only be chosen online
        self.assertEqual(self.login("  ALICE ", "Secret123")[0], 200)
        self.assertEqual(self.login("alice@example.com", "Secret123")[0], 200)
        self.assertEqual(self.login("bob", "Bob12345")[0], 200)
        self.assertEqual(self.login("alice", "wrong")[0], 401)
        self.assertEqual(self.login("nobody", "Secret123")[0], 401)
        self.assertEqual(self.login("", "Secret123")[0], 400)

    def test_too_many_wrong_passwords_lock_the_account_on_this_kiosk(self):
        self.kiosk.sync.sync_once()
        for _ in range(kiosk_sync.MAX_FAILED_PER_ACCOUNT):
            self.assertEqual(self.login("alice", "wrong")[0], 401)
        self.assertEqual(self.login("alice", "Secret123")[0], 429)
        self.assertEqual(self.login("bob", "Bob12345")[0], 200)

    def test_no_offline_sign_in_before_the_first_sync(self):
        status, body = self.login("alice", "Secret123")
        self.assertEqual(status, 503)
        self.assertIn("hasn't downloaded", body["error"])

    def test_offline_token_answers_the_patients_pages(self):
        self.kiosk.sync.sync_once()
        token = self.login("alice", "Secret123")[1]["token"]
        patient = self.kiosk.tokens.verify(token)
        self.assertEqual(patient["id"], 7)
        store = self.kiosk.store
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/users/me", None)[1]["username"], "alice")
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/assignments", None)[1][0]["id"], 41)
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/exercises", None)[1][0]["id"], 3)
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/exercises/3", None)[0], 200)
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/exercises/999", None)[0], 404)
        # History and progress as of the last sync.
        self.assertEqual([x["id"] for x in kiosk_sync.local_api(store, patient, "GET", "/sessions", None)[1]], [500, 499])
        self.assertEqual([x["id"] for x in kiosk_sync.local_api(store, patient, "GET", "/sessions", None, "exerciseId=3")[1]], [500])
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/progress", None, "days=30")[1]["totals"]["sessions"], 2)
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/progress", None, "days=14")[1]["totals"]["sessions"], 2)
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/progress", None, "days=365")[1]["totals"]["sessions"], 5)
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/patient/rehab-progress", None,
                                              "from=2026-11-09&to=2026-12-08")[1], {"range": 30})
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/patient/performances", None)[1], [{"id": 1, "value": 42}])
        bob = store.patient(8)  # synced without progress: the page explains it needs the internet
        self.assertEqual(kiosk_sync.local_api(store, bob, "GET", "/progress", None, "days=30")[0], 503)
        self.assertEqual(kiosk_sync.local_api(store, patient, "GET", "/sessions/500/report", None)[0], 503)
        self.assertEqual(kiosk_sync.local_api(store, patient, "POST", "/sessions/sync", {"bad": 1})[0], 400)
        # Tampered or wrong-kind tokens are refused.
        self.assertIsNone(self.kiosk.tokens.verify(token[:-2] + "xx"))
        self.assertIsNone(self.kiosk.tokens.verify(token, "refresh"))
        refresh = self.login("alice", "Secret123")[1]["refreshToken"]
        self.assertEqual(self.kiosk.sign_in.refresh(refresh)[0], 200)
        self.assertEqual(self.kiosk.sign_in.refresh(token)[0], 401)

    def test_password_change_or_disabled_account_ends_offline_sign_ins_at_next_sync(self):
        self.kiosk.sync.sync_once()
        alice = self.login("alice", "Secret123")[1]["token"]
        bob = self.login("bob", "Bob12345")[1]["token"]
        self.cloud.alice_hash = spring_hash("NewPass99")
        self.cloud.include_bob = False
        self.kiosk.sync.sync_once()
        self.assertIsNone(self.kiosk.tokens.verify(alice))
        self.assertIsNone(self.kiosk.tokens.verify(bob))
        self.assertEqual(self.login("alice", "Secret123")[0], 401)
        self.assertEqual(self.login("alice", "NewPass99")[0], 200)
        self.assertEqual(self.login("bob", "Bob12345")[0], 401)

    def test_offline_sessions_upload_for_the_patient_who_did_them(self):
        self.kiosk.sync.sync_once()
        store = self.kiosk.store
        alice = store.patient(7)
        bob = store.patient(8)
        self.assertEqual(kiosk_sync.local_api(store, alice, "POST", "/sessions/sync", session("a-1"))[0], 202)
        kiosk_sync.local_api(store, bob, "POST", "/sessions/sync", session("b-1"))
        kiosk_sync.local_api(store, bob, "POST", "/sessions/sync", session("reject-1"))
        self.assertEqual(store.outbox_counts(), (3, 0))

        self.cloud.mode = "503"  # cloud waking up: nothing is lost
        self.assertFalse(self.kiosk.sync.sync_once()["ok"])
        self.assertEqual(store.outbox_counts(), (3, 0))

        self.cloud.mode = "up"
        result = self.kiosk.sync.sync_once()
        self.assertTrue(result["ok"], result)
        self.assertEqual((result["uploaded"], result["rejected"]), (2, 1))
        sent = {(u["patientId"], u["session"]["clientSessionId"]) for u in self.cloud.uploads}
        self.assertEqual(sent, {(7, "a-1"), (8, "b-1")})
        self.assertEqual(store.outbox_counts(), (0, 1))  # the refused one is kept for diagnosis
        self.assertIn("approved prescription", store.rejected_sessions()[0]["last_error"])

    def test_unregistered_kiosk_does_not_sync(self):
        os.remove(self.kiosk.store.credentials_path)
        result = self.kiosk.sync.sync_once()
        self.assertFalse(result["ok"])
        self.assertIn("not registered", result["error"])

    def test_rejected_device_key_is_reported(self):
        self.kiosk.store.save_credentials(DEVICE_ID, "wrong-key", self.cloud.url)
        result = self.kiosk.sync.sync_once()
        self.assertFalse(result["ok"])
        self.assertIn("Register the kiosk again", result["error"])


class RegisterTest(unittest.TestCase):
    """kiosk_sync.py --register: an administrator registers the kiosk once."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.cloud = FakeCloud()
        self.store = kiosk_sync.KioskStore(os.path.join(self.tmp, "data"), os.path.join(self.tmp, "config"))
        self._input, self._getpass = builtins.input, kiosk_sync.getpass.getpass

    def tearDown(self):
        kiosk_sync.getpass.getpass = self._getpass
        builtins.input = self._input
        self.cloud.close()
        shutil.rmtree(self.tmp)

    def register(self, username, password):
        builtins.input = lambda prompt="": username
        kiosk_sync.getpass.getpass = lambda prompt="": password
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = kiosk_sync.register(self.store, self.cloud.url, device_id="KIOSK-NEW-1")
        return code, out.getvalue()

    def test_admin_registers_the_kiosk_and_patients_are_downloaded(self):
        code, output = self.register("admin", "Admin123")
        self.assertEqual(code, 0, output)
        self.assertIn("2 patients can now sign in", output)
        credentials = self.store.credentials()
        self.assertEqual((credentials["device_id"], credentials["api_key"]), ("KIOSK-NEW-1", "issued-KIOSK-NEW-1"))
        self.assertNotIn("Admin123", open(self.store.credentials_path).read())  # the admin password is never saved
        self.assertEqual(self.store.status()["patients"], 2)

    def test_only_an_administrator_can_register(self):
        self.assertEqual(self.register("alice", "Secret123")[0], 1)
        self.assertEqual(self.register("admin", "wrong")[0], 1)
        self.assertIsNone(self.store.credentials())


class ServeOfflineTest(unittest.TestCase):
    """serve.py: the cloud decides when it answers; the kiosk takes over when it cannot."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.cloud = FakeCloud()
        serve.ROOT = self.tmp
        serve.API_BASE = self.cloud.url
        serve.KIOSK = kiosk_sync.KioskRuntime(os.path.join(self.tmp, "data"), os.path.join(self.tmp, "config"),
                                              api_base=self.cloud.url)
        serve.KIOSK.store.save_credentials(DEVICE_ID, API_KEY, self.cloud.url)
        serve.KIOSK.sync.sync_once()
        self.server = serve.ReusableTCPServer(("127.0.0.1", 0), serve.Handler)
        self.base = "http://127.0.0.1:%d" % self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.cloud.close()
        serve.KIOSK = None
        shutil.rmtree(self.tmp)

    def call(self, method, path, body=None, token=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        if path.startswith("/device-api/"):
            req.add_header("Host", "127.0.0.1:4173")  # device controls only answer the kiosk's own address
        if token:
            req.add_header("Authorization", "Bearer " + token)
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = resp.read()
                return resp.status, json.loads(raw) if raw else None
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            return exc.code, json.loads(raw) if raw else None

    def test_cloud_answers_sign_in_when_it_is_up(self):
        status, body = self.call("POST", "/api/auth/kiosk-login", {"username": "alice", "password": "Secret123"})
        self.assertEqual((status, body["token"]), (200, "cloud-token-alice"))
        # The cloud is authoritative while it answers: a wrong password is not retried locally.
        self.assertEqual(self.call("POST", "/api/auth/kiosk-login", {"username": "alice", "password": "nope"})[0], 401)

    def test_patient_signs_in_and_exercises_while_the_cloud_is_down(self):
        self.cloud.mode = "503"
        status, auth = self.call("POST", "/api/auth/kiosk-login", {"username": "alice", "password": "Secret123"})
        self.assertEqual(status, 200)
        token = auth["token"]
        self.assertTrue(token.startswith(kiosk_sync.TOKEN_PREFIX))
        self.assertEqual(self.call("GET", "/api/assignments", token=token)[1][0]["id"], 41)
        self.assertEqual(self.call("GET", "/api/exercises/3", token=token)[1]["name"], "Shoulder Raise")
        self.assertEqual(self.call("GET", "/api/progress?days=7", token=token)[1]["totals"]["sessions"], 1)
        self.assertEqual(self.call("GET", "/api/sessions?exerciseId=4", token=token)[1][0]["id"], 499)
        status, body = self.call("GET", "/api/patient/videos", token=token)
        self.assertEqual(status, 503)
        self.assertIn("while the kiosk is offline", body["error"])
        self.assertEqual(self.call("POST", "/api/sessions", {"exerciseId": 3}, token)[0], 503)
        status, body = self.call("POST", "/api/sessions/sync", session("offline-1"), token)
        self.assertEqual((status, body["queuedOnKiosk"]), (202, True))
        # A page reload keeps the offline sign-in (refresh), and signing out works offline too.
        status, refreshed = self.call("POST", "/api/auth/refresh", {"refreshToken": auth["refreshToken"]})
        self.assertEqual(status, 200)
        self.assertTrue(refreshed["token"].startswith(kiosk_sync.TOKEN_PREFIX))
        self.assertEqual(self.call("POST", "/api/auth/logout", {"refreshToken": auth["refreshToken"]})[0], 204)
        self.assertEqual(self.call("GET", "/api/assignments", token="kinopsis-offline.forged.sig")[0], 401)

        # Back online: the session goes to Alice's account without her signing in again.
        self.cloud.mode = "up"
        self.assertTrue(serve.KIOSK.sync.sync_once()["ok"])
        self.assertEqual([(u["patientId"], u["session"]["clientSessionId"]) for u in self.cloud.uploads], [(7, "offline-1")])

    def test_unreachable_cloud_falls_back_to_the_kiosk(self):
        serve.API_BASE = "http://127.0.0.1:%d/api" % free_port()  # nothing listens there
        status, auth = self.call("POST", "/api/auth/kiosk-login", {"username": "bob", "password": "Bob12345"})
        self.assertEqual(status, 200)
        self.assertEqual(auth["user"]["id"], 8)
        status, body = self.call("POST", "/api/auth/kiosk-login", {"username": "bob", "password": "bad"})
        self.assertEqual(status, 401)
        self.assertIn("Invalid username or password", body["message"])

    def test_online_patients_session_is_kept_when_the_internet_drops(self):
        token = self.call("POST", "/api/auth/kiosk-login", {"username": "alice", "password": "Secret123"})[1]["token"]
        self.cloud.mode = "503"
        status, body = self.call("POST", "/api/sessions/sync", session("dropped-1"), token)
        self.assertEqual((status, body["queuedOnKiosk"]), (202, True))
        self.assertEqual(serve.KIOSK.store.pending_sessions()[0][:2], (7, "dropped-1"))
        # A token the kiosk never saw the cloud issue is not trusted.
        self.assertEqual(self.call("POST", "/api/sessions/sync", session("x"), "someone-elses-token")[0], 503)

    def test_sync_status_for_device_settings(self):
        status, body = self.call("GET", "/device-api/sync/status")
        self.assertEqual(status, 200)
        self.assertEqual((body["registered"], body["patients"], body["pendingUploads"]), (True, 2, 0))


if __name__ == "__main__":
    unittest.main()
