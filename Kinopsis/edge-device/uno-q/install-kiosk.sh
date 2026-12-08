#!/bin/sh
# Install the repeatable UNO Q startup path. Run from a desktop terminal as arduino.
set -eu

user_name="${SUDO_USER:-${USER:-arduino}}"
home_dir="$(getent passwd "$user_name" | cut -d: -f6)"
if [ -z "$home_dir" ] || [ ! -d "$home_dir" ]; then
  echo "Could not find the home directory for $user_name" >&2
  exit 1
fi

if [ "$(id -u)" -eq 0 ]; then sudo_cmd=""; else sudo_cmd="sudo"; fi

if ! command -v nmcli >/dev/null 2>&1; then
  echo "NetworkManager (nmcli) is required for in-app Wi-Fi controls; install aborted." >&2
  exit 1
fi
if ! command -v bluetoothctl >/dev/null 2>&1 || ! command -v wpctl >/dev/null 2>&1 ||
   ! dpkg-query -W -f='${Status}' libspa-0.2-bluetooth 2>/dev/null | grep -q 'install ok installed'; then
  "$sudo_cmd" apt-get update
  "$sudo_cmd" apt-get install -y bluez pipewire-bin libspa-0.2-bluetooth wireplumber
fi
# Voice coaching uses the browser's speechSynthesis. On Linux, Chromium speaks only through
# speech-dispatcher (started with --enable-speech-dispatcher below) and an installed voice.
# espeak-ng runs fully on the board, so voice feedback also works offline.
if ! dpkg-query -W -f='${Status}' speech-dispatcher-espeak-ng 2>/dev/null | grep -q 'install ok installed'; then
  "$sudo_cmd" apt-get update
  "$sudo_cmd" apt-get install -y speech-dispatcher speech-dispatcher-espeak-ng speech-dispatcher-audio-plugins espeak-ng
fi
# Offline sign-in checks a typed password against the BCrypt hashes synced from the cloud.
if ! python3 -c 'import bcrypt' >/dev/null 2>&1; then
  "$sudo_cmd" apt-get update
  "$sudo_cmd" apt-get install -y python3-bcrypt
fi

if [ "$(id -u)" -eq 0 ]; then
  install -d -o "$user_name" -g "$user_name" "$home_dir/physio-web"
else
  mkdir -p "$home_dir/physio-web"
fi

install -m 755 "$(dirname "$0")/serve.py" "$home_dir/serve.py"
install -m 644 "$(dirname "$0")/device_api.py" "$home_dir/device_api.py"
install -m 644 "$(dirname "$0")/kiosk_sync.py" "$home_dir/kiosk_sync.py"
chown "$user_name":"$user_name" "$home_dir/serve.py"
chown "$user_name":"$user_name" "$home_dir/device_api.py"
chown "$user_name":"$user_name" "$home_dir/kiosk_sync.py"

device_config="$home_dir/.config/kinopsis/device.json"
mkdir -p "$(dirname "$device_config")"
if [ ! -f "$device_config" ]; then
  printf '{\n  "speaker_device_id": "",\n  "speaker_name": "JBL Flip 5",\n  "audio_output": "auto"\n}\n' > "$device_config"
fi
chown "$user_name":"$user_name" "$device_config"
chmod 600 "$device_config"

"$sudo_cmd" install -d -m 755 /etc/lightdm/lightdm.conf.d
printf '[Seat:*]\nautologin-user=%s\nautologin-user-timeout=0\n' "$user_name" |
  "$sudo_cmd" tee /etc/lightdm/lightdm.conf.d/99-kinopsis-autologin.conf >/dev/null

"$sudo_cmd" install -m 644 "$(dirname "$0")/systemd/kinopsis-web.service" /etc/systemd/system/kinopsis-web.service
"$sudo_cmd" install -d -m 755 /etc/polkit-1/rules.d
sed "s/__KINOPSIS_USER__/$user_name/g" "$(dirname "$0")/49-kinopsis-network-control.rules" |
  "$sudo_cmd" tee /etc/polkit-1/rules.d/49-kinopsis-network-control.rules >/dev/null
"$sudo_cmd" chmod 644 /etc/polkit-1/rules.d/49-kinopsis-network-control.rules
"$sudo_cmd" systemctl daemon-reload
# The earlier board image used physio-web.service on the same port.
"$sudo_cmd" systemctl disable --now physio-web.service >/dev/null 2>&1 || true
# The old bridge pairs one cloud patient to the local demo database. The kiosk now signs
# each patient into the cloud directly and keeps offline sessions in per-patient queues.
# Stop the legacy background bridge so it cannot sync the wrong patient's data.
"$sudo_cmd" systemctl disable --now physio-sync.service >/dev/null 2>&1 || true
"$sudo_cmd" systemctl enable kinopsis-web.service
"$sudo_cmd" systemctl restart kinopsis-web.service

bin_dir="$home_dir/.local/bin"
autostart_dir="$home_dir/.config/autostart"
mkdir -p "$bin_dir" "$autostart_dir"
rm -f "$bin_dir/kinopsis-wifi-setup.py"
# Bluetooth (speaker connected/disconnected) and NetworkManager desktop pop-ups cover the
# kiosk. Kinopsis connects the JBL speaker itself (bluetoothctl) and shows Wi-Fi and speaker
# status in its own panel, so the kiosk session does not run Blueman's tray applet, which is
# what shows the speaker connected/disconnected bubbles.
if [ -f /etc/xdg/autostart/blueman.desktop ]; then
  printf '[Desktop Entry]\nHidden=true\n' > "$autostart_dir/blueman.desktop"
fi
cat > "$bin_dir/kinopsis-quiet-desktop.sh" <<'QUIET_SCRIPT'
#!/bin/sh
if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ] && [ -S "/run/user/$(id -u)/bus" ]; then
  export DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(id -u)/bus"
fi
# Stop Blueman's applet if it is already running (its autostart entry is hidden for kiosks).
pkill -u "$(id -u)" -x blueman-applet >/dev/null 2>&1 || true
pkill -u "$(id -u)" -x blueman-tray >/dev/null 2>&1 || true
# XFCE notification daemon (if present): do-not-disturb hides normal pop-ups.
xfconf-query -c xfce4-notifyd -p /do-not-disturb --create -t bool -s true >/dev/null 2>&1 || true
# nm-applet: stop "connection established / disconnected" notifications. The board has no
# gsettings command, so use GLib from Python (installed with Blueman) when the schema exists.
python3 - >/dev/null 2>&1 <<'NM_SETTINGS' || true
from gi.repository import Gio
source = Gio.SettingsSchemaSource.get_default()
if source and source.lookup("org.gnome.nm-applet", True):
    settings = Gio.Settings.new("org.gnome.nm-applet")
    settings.set_boolean("disable-connected-notifications", True)
    settings.set_boolean("disable-disconnected-notifications", True)
    Gio.Settings.sync()
NM_SETTINGS
exit 0
QUIET_SCRIPT
chmod 755 "$bin_dir/kinopsis-quiet-desktop.sh"
if [ "$(id -u)" -ne 0 ]; then "$bin_dir/kinopsis-quiet-desktop.sh" || true; fi

cat > "$bin_dir/start-kinopsis-kiosk.sh" <<'KIOSK_SCRIPT'
#!/bin/sh
set -eu
"$HOME/.local/bin/kinopsis-quiet-desktop.sh" || true
url="http://127.0.0.1:4173/kiosk-splash.html"
tries=0
while [ "$tries" -lt 120 ]; do
  if python3 -c 'import urllib.request; urllib.request.urlopen("http://127.0.0.1:4173/kiosk-splash.html", timeout=2)' >/dev/null 2>&1; then break; fi
  tries=$((tries + 1))
  sleep 1
done
[ "$tries" -lt 120 ] || exit 1
browser=""
for candidate in chromium chromium-browser; do
  if command -v "$candidate" >/dev/null 2>&1; then browser=$(command -v "$candidate"); break; fi
done
[ -n "$browser" ] || { echo "Chromium is not installed" >&2; exit 1; }
exec "$browser" --kiosk --no-first-run --noerrdialogs --disable-session-crashed-bubble \
  --enable-speech-dispatcher --autoplay-policy=no-user-gesture-required "$url"
KIOSK_SCRIPT
chmod 755 "$bin_dir/start-kinopsis-kiosk.sh"

# Hide an App Lab desktop autostart entry, when the installed UNO Q image provides one.
for entry in /etc/xdg/autostart/*.desktop "$autostart_dir"/*.desktop; do
  [ -f "$entry" ] || continue
  if grep -Eiq '^(Name|Exec)=.*(arduino[^[:space:]]*app|app.?lab)' "$entry"; then
    printf '[Desktop Entry]\nHidden=true\n' > "$autostart_dir/$(basename "$entry")"
  fi
done

cat > "$autostart_dir/kinopsis-kiosk.desktop" <<AUTOSTART
[Desktop Entry]
Type=Application
Name=Kinopsis Kiosk
Comment=Open Kinopsis when the UNO Q desktop starts
Exec=$bin_dir/start-kinopsis-kiosk.sh
Terminal=false
X-GNOME-Autostart-enabled=true
AUTOSTART
chmod 644 "$autostart_dir/kinopsis-kiosk.desktop"
chown "$user_name":"$user_name" "$bin_dir/start-kinopsis-kiosk.sh" "$bin_dir/kinopsis-quiet-desktop.sh" "$autostart_dir"/*.desktop
echo "Kinopsis kiosk auto-login and startup are installed. Reboot the UNO Q to check them."
if [ ! -f "$home_dir/.config/kinopsis/cloud-device.json" ]; then
  echo "Offline sign-in: this kiosk is not registered yet. Run once (needs an admin account):"
  echo "  python3 $home_dir/kiosk_sync.py --register"
fi
