#!/usr/bin/env python3
"""Offline sign-in for the Kinopsis UNO Q kiosk.

Any active patient can sign in on any registered kiosk, with or without internet:

* While online, a background thread downloads every active patient's sign-in data (the cloud's
  BCrypt password hash, never a password), their programs and the exercise catalogue into a local
  SQLite database, and uploads sessions that were recorded offline.
* When the cloud cannot be reached, serve.py checks a typed password against that local copy and
  answers the patient pages from it. Sessions recorded then wait in the local outbox and are
  uploaded for the patient who did them as soon as the kiosk is back online, even if that patient
  has signed out.

The kiosk proves itself to the cloud with its own device key (X-Device-Id + X-Api-Key), created
once by an administrator:

  python3 kiosk_sync.py --register     one-time: asks for an ADMIN username and password
  python3 kiosk_sync.py --status       what is stored on this kiosk
  python3 kiosk_sync.py --sync-now     download patients and upload waiting sessions now

Standard library plus python3-bcrypt (installed by install-kiosk.sh).
"""
import argparse
import base64
import getpass
import hashlib
import hmac
import json
import os
import re
import secrets
import socket
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from urllib.parse import parse_qs
from datetime import date, datetime, timezone

try:  # Offline password checks need python3-bcrypt; everything else works without it.
    import bcrypt
except ImportError:  # pragma: no cover - the installer adds it
    bcrypt = None

DEFAULT_API_BASE = "https://physio-backend-b59p.onrender.com/api"
CONFIG_DIR = os.environ.get("KINOPSIS_CONFIG_DIR", "/home/arduino/.config/kinopsis")
DATA_DIR = os.environ.get("KINOPSIS_DATA_DIR", "/home/arduino/.local/share/kinopsis")
SYNC_SECONDS = int(os.environ.get("KINOPSIS_SYNC_SECONDS", "300"))

TOKEN_PREFIX = "kinopsis-offline."
ACCESS_SECONDS = 12 * 3600
REFRESH_SECONDS = 24 * 3600
MAX_FAILED_PER_ACCOUNT = 10
MAX_FAILED_PER_KIOSK = 50
FAILED_WINDOW_SECONDS = 15 * 60

OFFLINE_PAGE_MESSAGE = ("Not available while the kiosk is offline. Your exercises still work, and new "
                        "sessions are saved on the kiosk.")
SIGN_IN_FAILED = ("Invalid username or password. The kiosk is offline, so an account created or "
                  "changed very recently may not be on this kiosk yet.")


class CloudUnavailable(Exception):
    """The cloud API could not be reached (no network, DNS failure, timeout or a 502/503/504)."""


def now_ts():
    return int(time.time())


def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def is_offline_token(token):
    return isinstance(token, str) and token.startswith(TOKEN_PREFIX)


def bearer_token(header_value):
    if header_value and header_value.lower().startswith("bearer "):
        return header_value[7:].strip()
    return None


def _write_private(path, data):
    """Write a file readable only by the kiosk user (0600), replacing it atomically."""
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(data)
    os.replace(tmp, path)


# ---------------------------------------------------------------------- local database

class KioskStore:
    """The kiosk's local database: synced patients and exercises, and the session outbox."""

    def __init__(self, data_dir=DATA_DIR, config_dir=CONFIG_DIR):
        self.data_dir = data_dir
        self.config_dir = config_dir
        self.db_path = os.path.join(data_dir, "kiosk.db")
        self.credentials_path = os.path.join(config_dir, "cloud-device.json")
        os.makedirs(data_dir, mode=0o700, exist_ok=True)
        with self._connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS patients (
                    id INTEGER PRIMARY KEY,
                    username TEXT NOT NULL,
                    email TEXT,
                    password_hash TEXT NOT NULL,
                    record TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS patients_username ON patients (username);
                CREATE INDEX IF NOT EXISTS patients_email ON patients (email);
                CREATE TABLE IF NOT EXISTS exercises (
                    id INTEGER PRIMARY KEY,
                    position INTEGER NOT NULL,
                    record TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE IF NOT EXISTS outbox (
                    patient_id INTEGER NOT NULL,
                    client_session_id TEXT NOT NULL,
                    body TEXT NOT NULL,
                    queued_at TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'pending',
                    last_error TEXT,
                    PRIMARY KEY (patient_id, client_session_id)
                );
            """)
        try:
            os.chmod(self.db_path, 0o600)
        except OSError:
            pass

    @contextmanager
    def _connect(self):
        """A connection that commits on success, rolls back on error and is always closed."""
        db = sqlite3.connect(self.db_path, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    # -- device credentials (written once by --register)
    def credentials(self):
        try:
            with open(self.credentials_path, encoding="utf-8") as handle:
                data = json.load(handle)
            if isinstance(data, dict) and data.get("device_id") and data.get("api_key"):
                return data
        except (OSError, ValueError):
            pass
        return None

    def save_credentials(self, device_id, api_key, api_base):
        payload = {"device_id": device_id, "api_key": api_key, "api_base": api_base, "registered_at": iso_now()}
        _write_private(self.credentials_path, (json.dumps(payload, indent=2) + "\n").encode("utf-8"))

    # -- metadata
    def meta(self, key, default=None):
        with self._connect() as db:
            row = db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else default

    def set_meta(self, **values):
        with self._connect() as db:
            db.executemany("INSERT INTO meta (key, value) VALUES (?, ?) "
                           "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                           [(k, None if v is None else str(v)) for k, v in values.items()])

    # -- snapshot
    def replace_snapshot(self, snapshot):
        """Replace every patient and exercise with the cloud's snapshot, in one transaction."""
        patients = snapshot.get("patients") or []
        exercises = snapshot.get("exercises") or []
        with self._connect() as db:
            db.execute("DELETE FROM patients")
            db.execute("DELETE FROM exercises")
            for p in patients:
                if not (p.get("id") and p.get("username") and p.get("passwordHash")):
                    continue
                record = {k: p.get(k) for k in ("id", "username", "email", "firstName", "lastName", "profile",
                                                "assignments", "recentSessions", "progress", "rehabProgress",
                                                "performances")}
                db.execute("INSERT INTO patients (id, username, email, password_hash, record) VALUES (?, ?, ?, ?, ?)",
                           (int(p["id"]), p["username"].strip().lower(), (p.get("email") or "").strip().lower() or None,
                            p["passwordHash"], json.dumps(record)))
            for position, e in enumerate(exercises):
                if e.get("id") is not None:
                    db.execute("INSERT INTO exercises (id, position, record) VALUES (?, ?, ?)",
                               (int(e["id"]), position, json.dumps(e)))
            db.executemany("INSERT INTO meta (key, value) VALUES (?, ?) "
                           "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                           [("last_sync_at", iso_now()), ("snapshot_generated_at", str(snapshot.get("generatedAt"))),
                            ("patient_count", str(len(patients)))])
        return len(patients)

    def _patient_row_to_dict(self, row):
        if not row:
            return None
        record = json.loads(row["record"])
        record["passwordHash"] = row["password_hash"]
        return record

    def patient_for_login(self, identifier):
        key = (identifier or "").strip().lower()
        if not key:
            return None
        column = "email" if "@" in key else "username"
        with self._connect() as db:
            row = db.execute("SELECT * FROM patients WHERE %s = ?" % column, (key,)).fetchone()
        return self._patient_row_to_dict(row)

    def patient(self, patient_id):
        with self._connect() as db:
            row = db.execute("SELECT * FROM patients WHERE id = ?", (int(patient_id),)).fetchone()
        return self._patient_row_to_dict(row)

    def exercises(self):
        with self._connect() as db:
            rows = db.execute("SELECT record FROM exercises ORDER BY position").fetchall()
        return [json.loads(r["record"]) for r in rows]

    def exercise(self, exercise_id):
        with self._connect() as db:
            row = db.execute("SELECT record FROM exercises WHERE id = ?", (int(exercise_id),)).fetchone()
        return json.loads(row["record"]) if row else None

    # -- outbox
    def enqueue_session(self, patient_id, body):
        with self._connect() as db:
            db.execute(
                "INSERT INTO outbox (patient_id, client_session_id, body, queued_at) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(patient_id, client_session_id) DO UPDATE SET body = excluded.body, "
                "status = 'pending', attempts = 0, last_error = NULL",
                (int(patient_id), body["clientSessionId"], json.dumps(body), iso_now()))

    def pending_sessions(self):
        with self._connect() as db:
            rows = db.execute("SELECT patient_id, client_session_id, body FROM outbox "
                              "WHERE status = 'pending' ORDER BY queued_at").fetchall()
        return [(r["patient_id"], r["client_session_id"], json.loads(r["body"])) for r in rows]

    def session_uploaded(self, patient_id, client_session_id):
        with self._connect() as db:
            db.execute("DELETE FROM outbox WHERE patient_id = ? AND client_session_id = ?", (patient_id, client_session_id))

    def session_attempt(self, patient_id, client_session_id, error, rejected=False):
        with self._connect() as db:
            db.execute("UPDATE outbox SET attempts = attempts + 1, last_error = ?, status = ? "
                       "WHERE patient_id = ? AND client_session_id = ?",
                       (str(error)[:500], "rejected" if rejected else "pending", patient_id, client_session_id))

    def outbox_counts(self):
        with self._connect() as db:
            rows = db.execute("SELECT status, COUNT(*) AS n FROM outbox GROUP BY status").fetchall()
        counts = {r["status"]: r["n"] for r in rows}
        return counts.get("pending", 0), counts.get("rejected", 0)

    def rejected_sessions(self):
        with self._connect() as db:
            rows = db.execute("SELECT patient_id, client_session_id, last_error FROM outbox WHERE status = 'rejected'").fetchall()
        return [dict(r) for r in rows]

    def status(self):
        credentials = self.credentials()
        pending, rejected = self.outbox_counts()
        count = self.meta("patient_count")
        return {
            "registered": bool(credentials),
            "deviceId": credentials.get("device_id") if credentials else None,
            "patients": int(count) if count and count.isdigit() else 0,
            "lastSyncAt": self.meta("last_sync_at"),
            "lastAttemptAt": self.meta("last_attempt_at"),
            "lastError": self.meta("last_error") or None,
            "pendingUploads": pending,
            "rejectedUploads": rejected,
            "offlineSignInAvailable": bcrypt is not None,
        }


# ---------------------------------------------------------------------- offline tokens

class OfflineTokens:
    """Tokens this kiosk issues after an offline sign-in, signed with a key kept on the kiosk.

    A token stops working when the patient disappears from the synced data (account disabled) or
    their password hash changes (password changed on another device), as well as when it expires.
    """

    def __init__(self, store, key_path=None):
        self.store = store
        self.key_path = key_path or os.path.join(store.config_dir, "offline-token.key")
        self._key = None
        self._lock = threading.Lock()

    def _secret(self):
        with self._lock:
            if self._key is None:
                try:
                    with open(self.key_path, "rb") as handle:
                        key = handle.read()
                    if len(key) < 32:
                        raise ValueError("short key")
                except (OSError, ValueError):
                    key = secrets.token_bytes(32)
                    _write_private(self.key_path, key)
                self._key = key
            return self._key

    @staticmethod
    def _password_version(password_hash):
        return hashlib.sha256(password_hash.encode("utf-8")).hexdigest()[:16]

    def _sign(self, body):
        return _b64(hmac.new(self._secret(), (TOKEN_PREFIX + body).encode("ascii"), hashlib.sha256).digest())

    def issue(self, patient, kind, seconds):
        issued = now_ts()
        claims = {"sub": int(patient["id"]), "typ": kind, "iat": issued, "exp": issued + seconds,
                  "pwv": self._password_version(patient["passwordHash"]), "jti": secrets.token_hex(8)}
        body = _b64(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
        return TOKEN_PREFIX + body + "." + self._sign(body)

    def verify(self, token, kind="access"):
        """The patient the token belongs to, or None when it is invalid, expired or revoked."""
        if not is_offline_token(token):
            return None
        try:
            body, signature = token[len(TOKEN_PREFIX):].split(".", 1)
            if not hmac.compare_digest(signature, self._sign(body)):
                return None
            claims = json.loads(_unb64(body))
        except (ValueError, TypeError):
            return None
        if claims.get("typ") != kind or not isinstance(claims.get("exp"), int) or claims["exp"] <= now_ts():
            return None
        patient = self.store.patient(claims.get("sub", 0))
        if not patient or claims.get("pwv") != self._password_version(patient["passwordHash"]):
            return None
        return patient

    def auth_response(self, patient):
        return {
            "token": self.issue(patient, "access", ACCESS_SECONDS),
            "refreshToken": self.issue(patient, "refresh", REFRESH_SECONDS),
            "expiresInSeconds": ACCESS_SECONDS,
            "offline": True,
            "user": {
                "id": patient["id"], "username": patient["username"], "firstName": patient.get("firstName"),
                "lastName": patient.get("lastName"), "email": patient.get("email"), "role": "PATIENT",
                # A temporary password can only be replaced online; offline the patient may still exercise.
                "mustChangePassword": False, "offline": True,
            },
        }


# ---------------------------------------------------------------------- offline sign-in

class OfflineSignIn:
    """Checks a typed password against the synced BCrypt hash, with the cloud's attempt limits."""

    def __init__(self, store, tokens):
        self.store = store
        self.tokens = tokens
        self._failures = {}
        self._lock = threading.Lock()
        self._dummy = bcrypt.hashpw(b"kinopsis-dummy", bcrypt.gensalt(10)) if bcrypt else None

    def _recent(self, key):
        cutoff = now_ts() - FAILED_WINDOW_SECONDS
        attempts = [t for t in self._failures.get(key, []) if t > cutoff]
        self._failures[key] = attempts
        return attempts

    @staticmethod
    def _matches(password, password_hash):
        try:
            return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("ascii"))
        except (ValueError, TypeError):
            return False

    def login(self, payload):
        """(status, body) for a POST /api/auth/kiosk-login body while the cloud is unreachable."""
        if bcrypt is None:
            return 503, {"error": "Offline sign-in is not installed on this kiosk.",
                         "message": "Offline sign-in is not installed on this kiosk."}
        if not self.store.meta("last_sync_at"):
            message = ("The kiosk can't reach the Kinopsis cloud and hasn't downloaded any patient accounts yet. "
                       "Connect it to the internet once, then try again.")
            return 503, {"error": message, "message": message}
        identifier = (payload.get("username") or payload.get("email") or "") if isinstance(payload, dict) else ""
        password = payload.get("password") if isinstance(payload, dict) else None
        if not isinstance(identifier, str) or not identifier.strip():
            return 400, {"message": "Enter your username", "fieldErrors": {"username": "Enter your username"}}
        if not isinstance(password, str) or not password:
            return 400, {"message": "Password is required", "fieldErrors": {"password": "Password is required"}}
        account_key = "u:" + identifier.strip().lower()
        with self._lock:
            if len(self._recent(account_key)) >= MAX_FAILED_PER_ACCOUNT or len(self._recent("kiosk")) >= MAX_FAILED_PER_KIOSK:
                message = "Too many sign-in attempts. Wait 15 minutes and try again."
                return 429, {"message": message, "error": message}
        patient = self.store.patient_for_login(identifier)
        ok = self._matches(password, patient["passwordHash"]) if patient else self._matches(password, self._dummy.decode("ascii"))
        with self._lock:
            if not patient or not ok:
                self._failures.setdefault(account_key, []).append(now_ts())
                self._failures.setdefault("kiosk", []).append(now_ts())
                return 401, {"message": SIGN_IN_FAILED, "error": SIGN_IN_FAILED}
            self._failures.pop(account_key, None)
        return 200, self.tokens.auth_response(patient)

    def refresh(self, refresh_token):
        patient = self.tokens.verify(refresh_token, "refresh")
        if not patient:
            return 401, {"message": "Your offline sign-in has ended. Sign in again.", "error": "Unauthorized"}
        return 200, self.tokens.auth_response(patient)


# ---------------------------------------------------------------------- local answers

def _valid_session_body(body):
    if not isinstance(body, dict):
        return False
    csid = body.get("clientSessionId")
    return (isinstance(csid, str) and 0 < len(csid) <= 64 and isinstance(body.get("exerciseId"), int)
            and isinstance(body.get("roundsRequested"), int) and isinstance(body.get("startedAt"), str)
            and isinstance(body.get("summary"), dict))


def queued_response(body):
    return 202, {"queuedOnKiosk": True, "clientSessionId": body.get("clientSessionId"),
                 "message": "Saved on this kiosk. It uploads to your account automatically when the kiosk is online."}


def _progress_for(patient, days, field="progress"):
    """The synced summary for the requested range (the closest one kept by the kiosk)."""
    stored = {int(k): v for k, v in (patient.get(field) or {}).items() if str(k).isdigit()}
    if not stored:
        return None
    wider = [d for d in sorted(stored) if d >= days]
    return stored[wider[0] if wider else max(stored)]


def local_api(store, patient, method, path, body, query=""):
    """Answers a request from a patient signed in offline. Returns (status, json body or None).

    Data is as of the kiosk's last sync; sessions recorded since then appear after they upload.
    """
    path = path.rstrip("/") or "/"
    params = parse_qs(query or "")
    if method == "GET" and path == "/users/me":
        profile = dict(patient.get("profile") or {})
        profile["mustChangePassword"] = False
        return 200, profile
    if method == "GET" and path == "/assignments":
        return 200, patient.get("assignments") or []
    if method == "GET" and path == "/exercises":
        return 200, store.exercises()
    match = re.fullmatch(r"/exercises/(\d+)", path)
    if method == "GET" and match:
        exercise = store.exercise(int(match.group(1)))
        return (200, exercise) if exercise else (404, {"message": "Exercise not found."})
    if method == "GET" and path == "/sessions":
        sessions = patient.get("recentSessions") or []
        exercise_id = (params.get("exerciseId") or [""])[0]
        if exercise_id:
            sessions = [x for x in sessions if str(x.get("exerciseId")) == exercise_id]
        return 200, sessions
    if method == "GET" and path == "/progress":
        days = (params.get("days") or ["90"])[0]
        progress = _progress_for(patient, int(days) if days.isdigit() else 90)
        if progress is not None:
            return 200, progress
    if method == "GET" and path == "/patient/rehab-progress":
        try:
            start = date.fromisoformat((params.get("from") or [""])[0])
            end = date.fromisoformat((params.get("to") or [""])[0] or date.today().isoformat())
            days = max(1, (end - start).days + 1)
        except ValueError:
            days = 90
        rehab = _progress_for(patient, days, "rehabProgress")
        if rehab is not None:
            return 200, rehab
    if method == "GET" and path == "/patient/performances" and patient.get("performances") is not None:
        return 200, patient["performances"]
    if method == "GET" and path == "/notifications/unread-count":
        return 200, {"unread": 0}
    if method == "GET" and path == "/notifications":
        return 200, []
    if method == "POST" and path == "/sessions/sync":
        if not _valid_session_body(body):
            return 400, {"message": "The session could not be saved: its data is incomplete."}
        store.enqueue_session(patient["id"], body)
        return queued_response(body)
    if method == "POST" and path == "/auth/logout":
        return 204, None
    return 503, {"error": OFFLINE_PAGE_MESSAGE, "message": OFFLINE_PAGE_MESSAGE}


class TrustedCloudTokens:
    """Access tokens the cloud issued to patients signing in through this kiosk.

    serve.py records them from the cloud's own sign-in responses, so if the internet drops while
    such a patient is exercising, their finished session can still go to the kiosk outbox for the
    right account. Held in memory only, as SHA-256 digests, until the token expires.
    """

    def __init__(self):
        self._tokens = {}
        self._lock = threading.Lock()

    @staticmethod
    def _digest(token):
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def remember(self, auth_response):
        try:
            user = auth_response["user"]
            if user.get("role") != "PATIENT":
                return
            expires = now_ts() + int(auth_response.get("expiresInSeconds") or 900)
            with self._lock:
                self._tokens = {k: v for k, v in self._tokens.items() if v[1] > now_ts()}
                self._tokens[self._digest(auth_response["token"])] = (int(user["id"]), expires)
        except (KeyError, TypeError, ValueError, AttributeError):
            return

    def patient_id(self, token):
        if not token:
            return None
        with self._lock:
            entry = self._tokens.get(self._digest(token))
        return entry[0] if entry and entry[1] > now_ts() else None


# ---------------------------------------------------------------------- cloud sync

class CloudSync:
    """Downloads patients/programs and uploads the outbox using the kiosk's device key."""

    def __init__(self, store, api_base=None, interval=SYNC_SECONDS):
        self.store = store
        self.api_base = (api_base or os.environ.get("KINOPSIS_API_BASE_URL") or DEFAULT_API_BASE).rstrip("/")
        self.interval = interval
        self._wake = threading.Event()
        self._run_lock = threading.Lock()
        self._thread = None

    def _request(self, credentials, method, path, body=None, timeout=60):
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(self.api_base + path, data=data, method=method)
        request.add_header("Accept", "application/json")
        request.add_header("X-Device-Id", credentials["device_id"])
        request.add_header("X-Api-Key", credentials["api_key"])
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                raw = response.read()
                return response.status, (json.loads(raw) if raw else None)
        except urllib.error.HTTPError as exc:
            if exc.code in (502, 503, 504):
                raise CloudUnavailable("cloud answered HTTP %s" % exc.code)
            raw = exc.read().decode("utf-8", "replace")
            try:
                return exc.code, json.loads(raw)
            except ValueError:
                return exc.code, {"message": raw[:300]}
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise CloudUnavailable(str(getattr(exc, "reason", exc)))

    def upload_outbox(self, credentials):
        uploaded = rejected = 0
        for patient_id, client_session_id, body in self.store.pending_sessions():
            status, answer = self._request(credentials, "POST", "/device/kiosk/sessions",
                                           {"patientId": patient_id, "session": body})
            if 200 <= status < 300:
                self.store.session_uploaded(patient_id, client_session_id)
                uploaded += 1
            elif status == 401:
                raise PermissionError("the cloud rejected this kiosk's device key")
            elif 400 <= status < 500 and status not in (408, 429):
                reason = (answer or {}).get("message") or "HTTP %s" % status
                self.store.session_attempt(patient_id, client_session_id, reason, rejected=True)
                rejected += 1
            else:
                self.store.session_attempt(patient_id, client_session_id, "HTTP %s" % status)
                break
        return uploaded, rejected

    def sync_once(self):
        """One pass: upload waiting sessions, then refresh the local patients. Returns a summary dict."""
        with self._run_lock:
            credentials = self.store.credentials()
            if not credentials:
                return {"ok": False, "error": "This kiosk is not registered yet."}
            self.store.set_meta(last_attempt_at=iso_now())
            try:
                uploaded, rejected = self.upload_outbox(credentials)
                status, snapshot = self._request(credentials, "GET", "/device/kiosk/snapshot", timeout=90)
                if status == 401:
                    raise PermissionError("the cloud rejected this kiosk's device key")
                if status != 200 or not isinstance(snapshot, dict):
                    raise RuntimeError("unexpected snapshot answer (HTTP %s)" % status)
                patients = self.store.replace_snapshot(snapshot)
                self.store.set_meta(last_error="")
                return {"ok": True, "patients": patients, "uploaded": uploaded, "rejected": rejected}
            except PermissionError as exc:
                message = "Registration rejected: %s. Register the kiosk again (kiosk_sync.py --register)." % exc
            except CloudUnavailable as exc:
                message = "Cloud not reachable: %s" % exc
            except (RuntimeError, ValueError, sqlite3.Error) as exc:
                message = "Sync failed: %s" % exc
            self.store.set_meta(last_error=message)
            return {"ok": False, "error": message}

    def trigger(self):
        self._wake.set()

    def start(self):
        if self._thread:
            return
        def loop():
            while True:
                self.sync_once()
                self._wake.wait(self.interval)
                self._wake.clear()
        self._thread = threading.Thread(target=loop, name="kinopsis-sync", daemon=True)
        self._thread.start()


class KioskRuntime:
    """Everything serve.py needs for offline sign-in, created once at start-up."""

    def __init__(self, data_dir=DATA_DIR, config_dir=CONFIG_DIR, api_base=None, interval=SYNC_SECONDS):
        self.store = KioskStore(data_dir, config_dir)
        self.tokens = OfflineTokens(self.store)
        self.sign_in = OfflineSignIn(self.store, self.tokens)
        self.trusted = TrustedCloudTokens()
        self.sync = CloudSync(self.store, api_base, interval)


# ---------------------------------------------------------------------- command line

def _call_cloud(api_base, method, path, body=None, token=None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(api_base + path, data=data, method=method)
    request.add_header("Content-Type", "application/json")
    if token:
        request.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(request, timeout=90) as response:
            return response.status, json.loads(response.read() or b"null")
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, json.loads(exc.read() or b"null")
        except ValueError:
            return exc.code, None


def register(store, api_base, device_id=None, name=None):
    print("Register this kiosk with Kinopsis. Sign in with an ADMINISTRATOR account.")
    print("The admin password is used once to register the kiosk and is never saved.\n")
    username = input("Admin username: ").strip()
    password = getpass.getpass("Admin password: ")
    body = {"email": username, "password": password} if "@" in username else {"username": username, "password": password}
    try:
        status, answer = _call_cloud(api_base, "POST", "/auth/login", body)
    except (urllib.error.URLError, OSError) as exc:
        print("Could not reach the Kinopsis cloud: %s. Check the kiosk's internet connection." % getattr(exc, "reason", exc))
        return 1
    if status != 200:
        print("Sign-in failed: %s" % ((answer or {}).get("message") or "HTTP %s" % status))
        return 1
    if (answer.get("user") or {}).get("role") != "ADMIN":
        print("That account is not an administrator. Only an administrator can register a kiosk.")
        return 1
    host = re.sub(r"[^A-Z0-9-]", "", socket.gethostname().upper())[:20] or "UNOQ"
    device_id = device_id or "KIOSK-%s-%s" % (host, secrets.token_hex(2).upper())
    name = name or "Kinopsis kiosk %s" % socket.gethostname()
    status, answer = _call_cloud(api_base, "POST", "/admin/devices", {"deviceId": device_id, "deviceName": name}, answer["token"])
    if status == 403 and (answer or {}).get("error") == "PASSWORD_CHANGE_REQUIRED":
        print("This admin account still has a temporary password. Sign in on the website, choose a new one, then try again.")
        return 1
    if status != 200 or not (answer or {}).get("apiKey"):
        print("The cloud refused to register the kiosk: %s" % ((answer or {}).get("message") or "HTTP %s" % status))
        return 1
    store.save_credentials(answer["deviceId"], answer["apiKey"], api_base)
    print("Registered as %s. Downloading patient accounts..." % answer["deviceId"])
    result = CloudSync(store, api_base).sync_once()
    if result.get("ok"):
        print("Done: %d patients can now sign in on this kiosk, online or offline." % result["patients"])
        return 0
    print(result.get("error"))
    return 1


def print_status(store):
    s = store.status()
    print("Registered:        %s" % ("yes, as " + s["deviceId"] if s["registered"] else "no (run --register)"))
    print("Patients on kiosk: %d" % s["patients"])
    print("Last sync:         %s" % (s["lastSyncAt"] or "never"))
    if s["lastError"]:
        print("Last problem:      %s" % s["lastError"])
    print("Sessions waiting:  %d" % s["pendingUploads"])
    print("Sessions refused:  %d" % s["rejectedUploads"])
    for r in store.rejected_sessions():
        print("  - patient %s, session %s: %s" % (r["patient_id"], r["client_session_id"], r["last_error"]))
    print("Offline sign-in:   %s" % ("ready" if s["offlineSignInAvailable"] else "python3-bcrypt is missing"))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--register", action="store_true", help="register this kiosk (needs an admin account)")
    parser.add_argument("--device-id", help="device ID to register (default: KIOSK-<hostname>-<random>)")
    parser.add_argument("--name", help="device name shown to administrators")
    parser.add_argument("--status", action="store_true", help="show what is stored on this kiosk")
    parser.add_argument("--sync-now", action="store_true", help="sync with the cloud now")
    args = parser.parse_args(argv)
    store = KioskStore()
    api_base = (os.environ.get("KINOPSIS_API_BASE_URL") or (store.credentials() or {}).get("api_base") or DEFAULT_API_BASE).rstrip("/")
    if args.register:
        return register(store, api_base, args.device_id, args.name)
    if args.sync_now:
        result = CloudSync(store, api_base).sync_once()
        print("Synced %d patients; uploaded %d sessions." % (result["patients"], result["uploaded"]) if result.get("ok") else result.get("error"))
        return 0 if result.get("ok") else 1
    return print_status(store)


if __name__ == "__main__":
    sys.exit(main())
