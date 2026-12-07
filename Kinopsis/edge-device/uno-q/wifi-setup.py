#!/usr/bin/env python3
"""Small native Wi-Fi chooser backed by NetworkManager (nmcli), for the UNO Q startup."""
import subprocess


def run(args, timeout=30):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False)


def split_nmcli_row(row):
    """Split nmcli's escaped colon-separated output, preserving colons in SSIDs."""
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


def dialog(*args):
    return run(["zenity", *args])


def notice(title, message, error=False):
    dialog("--error" if error else "--info", "--title=" + title, "--text=" + message, "--width=420")


def wifi_device():
    result = run(["nmcli", "--terse", "--escape", "yes", "--fields", "DEVICE,TYPE,STATE", "device", "status"])
    for row in result.stdout.splitlines():
        fields = split_nmcli_row(row)
        if len(fields) >= 3 and fields[1] == "wifi":
            return fields[0], fields[2]
    return None, "unavailable"


def current_ssid(device):
    result = run(["nmcli", "--terse", "--escape", "yes", "--fields", "IN-USE,SSID", "device", "wifi", "list"])
    for row in result.stdout.splitlines():
        fields = split_nmcli_row(row)
        if len(fields) >= 2 and fields[0] == "*":
            return fields[1]
    return "connected network"


def connectivity():
    result = run(["nmcli", "networking", "connectivity", "check"], timeout=20)
    state = result.stdout.strip().lower()
    return state if result.returncode == 0 else "unknown"


def scan_networks():
    result = run(["nmcli", "--terse", "--escape", "yes", "--fields", "SSID,SIGNAL,SECURITY",
                  "device", "wifi", "list", "--rescan", "yes"], timeout=40)
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "NetworkManager could not scan for Wi-Fi networks.")
    networks = {}
    for row in result.stdout.splitlines():
        fields = split_nmcli_row(row)
        if len(fields) < 3 or not fields[0]:
            continue
        ssid, signal, security = fields[:3]
        strength = int(signal) if signal.isdigit() else 0
        old_strength = int(networks[ssid][0]) if ssid in networks and networks[ssid][0].isdigit() else 0
        if ssid not in networks or strength > old_strength:
            networks[ssid] = (signal, security)
    return sorted(networks.items(), key=lambda item: (-(int(item[1][0]) if item[1][0].isdigit() else 0), item[0].casefold()))


def choose_network(networks):
    args = ["--list", "--title=Kinopsis Wi-Fi setup",
            "--text=Choose a nearby network found by NetworkManager. Cancel to return.",
            "--width=650", "--height=520", "--print-column=1",
            "--column=Network", "--column=Signal", "--column=Security"]
    for ssid, (signal, security) in networks:
        args.extend([ssid, signal + "%", security or "Open"])
    result = dialog(*args)
    return result.stdout.strip() if result.returncode == 0 else None


def connect(ssid, security):
    password = None
    if security and security != "--":
        keyboard = None
        try:
            keyboard = subprocess.Popen(["onboard", "--show"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            result = dialog("--password", "--title=Connect to Wi-Fi", "--text=Password for “%s”" % ssid,
                            "--width=420")
            if result.returncode != 0:
                return False
            password = result.stdout.rstrip("\n")
        except FileNotFoundError:
            notice("Touch keyboard unavailable", "The on-screen keyboard is missing, so a Wi-Fi password cannot be entered.", True)
            return False
        finally:
            if keyboard and keyboard.poll() is None:
                keyboard.terminate()
    args = ["nmcli", "--wait", "30", "device", "wifi", "connect", ssid]
    if password is not None:
        args.extend(["password", password])
    try:
        result = run(args, timeout=40)
    finally:
        password = None
    if result.returncode == 0:
        state = connectivity()
        status = "Internet check: %s." % state
        notice("Wi-Fi connected", "Connected to “%s”.\n%s\n\nContinue to Kinopsis." % (ssid, status))
        return True
    notice("Wi-Fi connection failed", (result.stderr or result.stdout or "NetworkManager could not connect.").strip(), True)
    return False


def main():
    result = run(["nmcli", "networking", "on"])
    if result.returncode != 0:
        notice("Wi-Fi setup unavailable", "NetworkManager (nmcli) is not available. Kinopsis will continue without network setup.", True)
        return 0
    run(["nmcli", "radio", "wifi", "on"])
    device, state = wifi_device()
    if not device:
        notice("Wi-Fi setup unavailable", "NetworkManager reports no Wi-Fi adapter. Kinopsis will continue offline.", True)
        return 0

    while True:
        active = state == "connected"
        connected = current_ssid(device) if active else None
        connectivity_state = connectivity() if active else "none"
        choices = (["Continue with current Wi-Fi: %s (%s)" % (connected, connectivity_state),
                    "Choose another Wi-Fi network", "Start offline (disconnect network)"] if active else
                   ["Choose a Wi-Fi network", "Continue offline"])
        selected = dialog("--list", "--title=Kinopsis network setup",
                          "--text=NetworkManager status: %s. Choose a real network or continue offline." %
                          ("connected to %s; internet %s" % (connected, connectivity_state) if active else "not connected"),
                          "--width=560", "--height=300", "--print-column=1", "--column=Option", *choices)
        if selected.returncode != 0:
            return 0
        choice = selected.stdout.strip()
        if choice == choices[0] and active:
            return 0
        if choice in ("Continue offline", "Start offline (disconnect network)"):
            if choice.startswith("Start offline"):
                offline = run(["nmcli", "networking", "off"])
                if offline.returncode != 0:
                    notice("Could not switch offline", offline.stderr.strip() or "NetworkManager could not disconnect.", True)
            return 0
        try:
            networks = scan_networks()
        except (OSError, subprocess.TimeoutExpired, RuntimeError) as exc:
            notice("Wi-Fi scan failed", str(exc), True)
            state = "disconnected"
            continue
        if not networks:
            notice("No Wi-Fi networks found", "NetworkManager's scan found no visible networks. Check the router and try again.", True)
            state = "disconnected"
            continue
        ssid = choose_network(networks)
        if not ssid:
            continue
        security = next((s for n, (_, s) in networks if n == ssid), "")
        if connect(ssid, security):
            return 0
        _, state = wifi_device()


if __name__ == "__main__":
    raise SystemExit(main())
