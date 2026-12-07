#!/usr/bin/env python3
"""Real UNO Q network and audio controls used by the local Kinopsis kiosk."""
import json
import os
import re
import subprocess
import time
from pathlib import Path

CONFIG = Path(os.environ.get("KINOPSIS_DEVICE_CONFIG", "/home/arduino/.config/kinopsis/device.json"))
SPEAKER_NAME = "JBL Flip 5"
MAC = re.compile(r"^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$")


class DeviceError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def run(args, timeout=30):
    try:
        env = None
        if args and args[0] == "wpctl":
            env = os.environ.copy()
            env.setdefault("XDG_RUNTIME_DIR", "/run/user/" + str(os.getuid()))
            env.setdefault("DBUS_SESSION_BUS_ADDRESS", "unix:path=" + env["XDG_RUNTIME_DIR"] + "/bus")
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False, env=env)
    except FileNotFoundError as exc:
        raise DeviceError("Required UNO Q system tool is unavailable: " + args[0], 503) from exc
    except subprocess.TimeoutExpired as exc:
        raise DeviceError(args[0] + " did not respond in time.", 504) from exc


def split_nmcli_row(row):
    fields, value, escaped = [], [], False
    for char in row:
        if escaped:
            value.append(char)
            escaped = False
        elif char == "\\":
            escaped = True
        elif char == ":":
            fields.append("".join(value))
            value = []
        else:
            value.append(char)
    if escaped:
        value.append("\\")
    fields.append("".join(value))
    return fields


def _wifi_device():
    result = run(["nmcli", "--terse", "--escape", "yes", "--fields", "DEVICE,TYPE,STATE", "device", "status"])
    if result.returncode:
        raise DeviceError(result.stderr.strip() or "NetworkManager could not read Wi-Fi status.", 503)
    for row in result.stdout.splitlines():
        fields = split_nmcli_row(row)
        if len(fields) >= 3 and fields[1] == "wifi":
            return fields
    raise DeviceError("NetworkManager did not find a Wi-Fi adapter.", 503)


def wifi_status():
    device, _, state, *_ = _wifi_device()
    active = run(["nmcli", "--terse", "--escape", "yes", "--fields", "IN-USE,SSID", "device", "wifi", "list"])
    ssid = ""
    if active.returncode == 0:
        for row in active.stdout.splitlines():
            fields = split_nmcli_row(row)
            if len(fields) >= 2 and fields[0] == "*":
                ssid = fields[1]
                break
    internet = run(["nmcli", "networking", "connectivity", "check"], timeout=15)
    return {"connected": state == "connected", "ssid": ssid,
            "internet": internet.stdout.strip().lower() if internet.returncode == 0 else "unknown"}


def wifi_scan():
    run(["nmcli", "networking", "on"])
    run(["nmcli", "radio", "wifi", "on"])
    _wifi_device()
    result = run(["nmcli", "--terse", "--escape", "yes", "--fields", "SSID,SIGNAL,SECURITY",
                  "device", "wifi", "list", "--rescan", "yes"], timeout=45)
    if result.returncode:
        raise DeviceError(result.stderr.strip() or "NetworkManager could not scan for Wi-Fi networks.", 503)
    networks = {}
    for row in result.stdout.splitlines():
        fields = split_nmcli_row(row)
        if len(fields) < 3 or not fields[0]:
            continue
        ssid, signal, security = fields[:3]
        strength = int(signal) if signal.isdigit() else 0
        if ssid not in networks or strength > networks[ssid]["signal"]:
            networks[ssid] = {"ssid": ssid, "signal": strength, "security": security or "Open"}
    return sorted(networks.values(), key=lambda n: (-n["signal"], n["ssid"].casefold()))


def _wifi_profiles_for_ssid(ssid):
    """Return (name, uuid) of saved Wi-Fi profiles whose SSID is exactly `ssid`.

    `nmcli connection show` (list mode) only accepts general columns such as NAME,UUID,TYPE;
    asking it for 802-11-wireless.ssid fails with "invalid field". So list the Wi-Fi
    profiles first, then read each profile's SSID individually.
    """
    result = run(["nmcli", "--terse", "--escape", "yes", "--fields", "NAME,UUID,TYPE", "connection", "show"])
    if result.returncode:
        raise DeviceError(result.stderr.strip() or "NetworkManager could not inspect saved Wi-Fi profiles.", 503)
    profiles = []
    for row in result.stdout.splitlines():
        fields = split_nmcli_row(row)
        if len(fields) < 3 or fields[2] not in ("802-11-wireless", "wifi"):
            continue
        name, profile_uuid = fields[0], fields[1]
        detail = run(["nmcli", "--escape", "no", "--get-values", "802-11-wireless.ssid",
                      "connection", "show", "uuid", profile_uuid], timeout=10)
        if detail.returncode == 0 and detail.stdout.rstrip("\r\n") == ssid:
            profiles.append((name, profile_uuid))
    return profiles


def _key_management(security):
    normalized = security.upper()
    if "EAP" in normalized or "802.1X" in normalized:
        raise DeviceError("This kiosk Wi-Fi setup supports personal Wi-Fi passwords, not enterprise sign-in.")
    if "WPA3" in normalized and "WPA2" not in normalized:
        return "sae"
    if "WPA" in normalized:
        return "wpa-psk"
    return None


def wifi_connect(payload):
    ssid = payload.get("ssid")
    password = payload.get("password", "")
    security = payload.get("security", "")
    if not isinstance(ssid, str) or not ssid or len(ssid) > 128 or "\x00" in ssid:
        raise DeviceError("Choose a valid Wi-Fi network.")
    if not isinstance(password, str) or len(password) > 256 or "\x00" in password:
        raise DeviceError("The Wi-Fi password is invalid.")
    if not isinstance(security, str):
        raise DeviceError("The selected Wi-Fi security type is invalid.")
    device, *_ = _wifi_device()
    key_mgmt = _key_management(security)

    if key_mgmt:
        if not password:
            raise DeviceError("Enter the Wi-Fi password for this secured network.")
        # Remove profiles for this exact SSID before creating a complete one. NetworkManager
        # can otherwise reuse a profile created on the first connect with key-mgmt unset,
        # causing every later reconnect to fail with a missing-property error.
        for _name, profile_uuid in _wifi_profiles_for_ssid(ssid):
            deleted = run(["nmcli", "connection", "delete", "uuid", profile_uuid], timeout=20)
            if deleted.returncode:
                raise DeviceError((deleted.stderr or deleted.stdout or "Could not replace the saved Wi-Fi profile.").strip(), 503)
        profile_name = "Kinopsis Wi-Fi " + ssid
        created = run([
            "nmcli", "connection", "add", "type", "wifi", "ifname", device,
            "con-name", profile_name, "ssid", ssid,
            "wifi-sec.key-mgmt", key_mgmt, "wifi-sec.psk", password,
        ], timeout=20)
        if created.returncode:
            raise DeviceError((created.stderr or created.stdout or "Could not create a secured Wi-Fi profile.").strip(), 503)
        result = run(["nmcli", "--wait", "40", "connection", "up", "id", profile_name], timeout=50)
    else:
        args = ["nmcli", "--wait", "40", "device", "wifi", "connect", ssid, "ifname", device]
        result = run(args, timeout=50)
    if result.returncode:
        raise DeviceError((result.stderr or result.stdout or "NetworkManager could not connect.").strip(), 400)
    return wifi_status()


def wifi_disconnect():
    """Disconnect the UNO Q from its current Wi-Fi network without disabling Wi-Fi."""
    device, _, state, *_ = _wifi_device()
    if state == "connected":
        result = run(["nmcli", "device", "disconnect", device], timeout=20)
        if result.returncode:
            raise DeviceError((result.stderr or result.stdout or "NetworkManager could not disconnect Wi-Fi.").strip(), 503)
    return wifi_status()


def _load_config():
    try:
        config = json.loads(CONFIG.read_text(encoding="utf-8"))
        return config if isinstance(config, dict) else {}
    except FileNotFoundError:
        return {}
    except (OSError, json.JSONDecodeError):
        raise DeviceError("Kinopsis device settings could not be read.", 500)


def _save_config(config):
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    temp = CONFIG.with_suffix(".tmp")
    temp.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    os.chmod(temp, 0o600)
    temp.replace(CONFIG)


def _bluetoothctl(args, timeout=15):
    result = run(["bluetoothctl", *args], timeout=timeout)
    if result.returncode:
        raise DeviceError((result.stderr or result.stdout or "Bluetooth operation failed.").strip(), 503)
    return result.stdout.strip()


def _speaker_id():
    address = _load_config().get("speaker_device_id", "")
    return address if isinstance(address, str) and MAC.fullmatch(address) else ""


def bluetooth_status():
    address = _speaker_id()
    if not address:
        return {"configured": False, "name": SPEAKER_NAME, "connected": False}
    try:
        info = _bluetoothctl(["info", address])
    except DeviceError:
        return {"configured": True, "id": address, "name": SPEAKER_NAME, "connected": False}
    name = ""
    connected = False
    for line in info.splitlines():
        if line.strip().startswith(("Name:", "Alias:")) and not name:
            name = line.split(":", 1)[1].strip()
        if line.strip() == "Connected: yes":
            connected = True
    return {"configured": True, "id": address, "name": name or SPEAKER_NAME, "connected": connected}


def bluetooth_scan():
    """Scan actual BlueZ devices but reveal only the configured JBL model."""
    _bluetoothctl(["power", "on"])
    run(["bluetoothctl", "--timeout", "8", "scan", "on"], timeout=12)
    time.sleep(2)
    result = run(["bluetoothctl", "devices"], timeout=10)
    if result.returncode:
        raise DeviceError(result.stderr.strip() or "BlueZ could not list discovered devices.", 503)
    found = {}
    for line in result.stdout.splitlines():
        match = re.match(r"Device\s+((?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2})\s+(.+)$", line.strip())
        if match and match.group(2).strip().casefold() == SPEAKER_NAME.casefold():
            found[match.group(1).upper()] = {"id": match.group(1).upper(), "name": SPEAKER_NAME}
    return list(found.values())


def bluetooth_assign(payload):
    address = payload.get("id", "")
    if not isinstance(address, str) or not MAC.fullmatch(address):
        raise DeviceError("Select a discovered JBL Flip 5 speaker.")
    info = _bluetoothctl(["info", address.upper()])
    names = [line.split(":", 1)[1].strip() for line in info.splitlines()
             if line.strip().startswith(("Name:", "Alias:"))]
    if SPEAKER_NAME.casefold() not in [name.casefold() for name in names]:
        raise DeviceError("Only a JBL Flip 5 can be assigned as the Kinopsis speaker.")
    config = _load_config()
    config["speaker_device_id"] = address.upper()
    config["speaker_name"] = SPEAKER_NAME
    config.setdefault("audio_output", "auto")
    _save_config(config)
    return bluetooth_status()


def bluetooth_connect():
    address = _speaker_id()
    if not address:
        raise DeviceError("Scan for and assign the JBL Flip 5 speaker first.")
    _bluetoothctl(["power", "on"])
    result = run(["bluetoothctl", "connect", address], timeout=25)
    if result.returncode:
        run(["bluetoothctl", "--agent", "NoInputNoOutput", "pair", address], timeout=25)
        run(["bluetoothctl", "trust", address], timeout=10)
        result = run(["bluetoothctl", "connect", address], timeout=25)
    if result.returncode:
        raise DeviceError((result.stderr or result.stdout or "Could not connect to the assigned JBL Flip 5.").strip(), 503)
    return bluetooth_status()


def _audio_sinks():
    result = run(["wpctl", "status", "-n"], timeout=10)
    if result.returncode:
        raise DeviceError(result.stderr.strip() or "PipeWire could not list audio outputs.", 503)
    sinks, in_sinks = [], False
    for line in result.stdout.splitlines():
        if "Sinks:" in line:
            in_sinks = True
            continue
        if in_sinks and re.search(r"\b(?:Sources|Filters|Streams):", line):
            break
        if in_sinks:
            match = re.match(r"\s*\*?\s*(\d+)\.\s+(.+?)\s*(?:\[vol:.*)?$", line)
            if match:
                sinks.append((match.group(1), match.group(2).strip()))
    return sinks


def set_audio_output(payload):
    output = payload.get("output")
    if output not in ("auto", "bluetooth", "usb"):
        raise DeviceError("Choose Automatic, Bluetooth speaker, or USB speaker.")
    config = _load_config()
    if output == "auto":
        config["audio_output"] = output
        _save_config(config)
        return {"output": output, "message": "Using the system-selected audio output."}
    if output == "bluetooth":
        bluetooth_connect()
    sinks = _audio_sinks()
    if output == "bluetooth":
        address = _speaker_id().replace(":", "_").lower()
        matches = [(node, name) for node, name in sinks if "bluez_output" in name.lower() and address in name.lower()]
    else:
        matches = [(node, name) for node, name in sinks if "usb" in name.lower()]
    if not matches:
        label = "the assigned JBL Flip 5" if output == "bluetooth" else "a USB audio output"
        raise DeviceError("PipeWire does not currently show " + label + ". Connect it and try again.", 503)
    result = run(["wpctl", "set-default", matches[0][0]], timeout=10)
    if result.returncode:
        raise DeviceError(result.stderr.strip() or "Could not change the audio output.", 503)
    config["audio_output"] = output
    _save_config(config)
    return {"output": output, "message": "Audio output set to " + matches[0][1] + "."}


def get(path):
    if path == "/device-api/wifi/status":
        return wifi_status()
    if path == "/device-api/wifi/scan":
        return {"networks": wifi_scan()}
    if path == "/device-api/speaker/status":
        config = _load_config()
        return {**bluetooth_status(), "audioOutput": config.get("audio_output", "auto")}
    if path == "/device-api/speaker/scan":
        if _speaker_id():
            return {"assigned": True, "devices": []}
        return {"assigned": False, "devices": bluetooth_scan()}
    raise DeviceError("Device control endpoint not found.", 404)


def post(path, payload):
    if path == "/device-api/wifi/connect":
        return wifi_connect(payload)
    if path == "/device-api/wifi/disconnect":
        return wifi_disconnect()
    if path == "/device-api/speaker/assign":
        return bluetooth_assign(payload)
    if path == "/device-api/speaker/connect":
        return bluetooth_connect()
    if path == "/device-api/audio/output":
        return set_audio_output(payload)
    raise DeviceError("Device control endpoint not found.", 404)
