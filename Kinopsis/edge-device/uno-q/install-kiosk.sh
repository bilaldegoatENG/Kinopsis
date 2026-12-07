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

if [ "$(id -u)" -eq 0 ]; then
  install -d -o "$user_name" -g "$user_name" "$home_dir/physio-web"
else
  mkdir -p "$home_dir/physio-web"
fi

# Bluetooth and NetworkManager desktop toasts cover the kiosk when a device connects.
# Kinopsis provides its own in-app status, so keep the dedicated kiosk desktop quiet.
if command -v xfconf-query >/dev/null 2>&1; then
  xfconf-query -c xfce4-notifyd -p /do-not-disturb --create -t bool -s true >/dev/null 2>&1 || true
fi

install -m 755 "$(dirname "$0")/serve.py" "$home_dir/serve.py"
install -m 644 "$(dirname "$0")/device_api.py" "$home_dir/device_api.py"
chown "$user_name":"$user_name" "$home_dir/serve.py"
chown "$user_name":"$user_name" "$home_dir/device_api.py"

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
cat > "$bin_dir/start-kinopsis-kiosk.sh" <<'KIOSK_SCRIPT'
#!/bin/sh
set -eu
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
exec "$browser" --kiosk --no-first-run --noerrdialogs --disable-session-crashed-bubble "$url"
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
chown "$user_name":"$user_name" "$bin_dir/start-kinopsis-kiosk.sh" "$autostart_dir"/*.desktop
echo "Kinopsis kiosk auto-login and startup are installed. Reboot the UNO Q to check them."
