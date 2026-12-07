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
  echo "NetworkManager (nmcli) is required for the real Wi-Fi chooser; install aborted." >&2
  exit 1
fi
if ! command -v zenity >/dev/null 2>&1 || ! command -v onboard >/dev/null 2>&1; then
  "$sudo_cmd" apt-get update
  "$sudo_cmd" apt-get install -y zenity onboard
fi

if [ "$(id -u)" -eq 0 ]; then
  install -d -o "$user_name" -g "$user_name" "$home_dir/physio-web"
else
  mkdir -p "$home_dir/physio-web"
fi
install -m 755 "$(dirname "$0")/serve.py" "$home_dir/serve.py"
chown "$user_name":"$user_name" "$home_dir/serve.py"

"$sudo_cmd" install -d -m 755 /etc/lightdm/lightdm.conf.d
printf '[Seat:*]\nautologin-user=%s\nautologin-user-timeout=0\n' "$user_name" |
  "$sudo_cmd" tee /etc/lightdm/lightdm.conf.d/99-kinopsis-autologin.conf >/dev/null

"$sudo_cmd" install -m 644 "$(dirname "$0")/systemd/kinopsis-web.service" /etc/systemd/system/kinopsis-web.service
"$sudo_cmd" systemctl daemon-reload
# The earlier board image used physio-web.service on the same port.
"$sudo_cmd" systemctl disable --now physio-web.service >/dev/null 2>&1 || true
# The old bridge pairs one cloud patient to the local demo database. The kiosk now signs
# each patient into the cloud directly and keeps offline sessions in per-patient queues.
# Stop the legacy background bridge so it cannot sync the wrong patient's data.
"$sudo_cmd" systemctl disable --now physio-sync.service >/dev/null 2>&1 || true
"$sudo_cmd" systemctl enable --now kinopsis-web.service

bin_dir="$home_dir/.local/bin"
autostart_dir="$home_dir/.config/autostart"
mkdir -p "$bin_dir" "$autostart_dir"
install -m 755 "$(dirname "$0")/wifi-setup.py" "$bin_dir/kinopsis-wifi-setup.py"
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
if [ -x "$HOME/.local/bin/kinopsis-wifi-setup.py" ]; then
  /usr/bin/python3 "$HOME/.local/bin/kinopsis-wifi-setup.py" || true
fi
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
