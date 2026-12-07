# Kinopsis kiosk on the UNO Q

The repository contains the kiosk-only startup screen, touch keyboard, in-app network and audio controls, a local device-control service, and a repeatable desktop startup installer. The kiosk splash remains visible for five seconds, then opens Kinopsis. Wi-Fi is checked, scanned, connected, and disconnected from Device settings inside Kinopsis using the UNO Q's NetworkManager (`nmcli`); protected personal networks are saved with an explicit WPA key-management mode so reconnecting does not reuse an incomplete profile. No simulated networks are shown.

## Patient access and data flow

Build the kiosk bundle with the deployed Kinopsis API URL. Kiosk sign-in uses `POST /api/auth/kiosk-login`, which accepts active `PATIENT` accounts only. The server checks the account at sign-in time, so a newly created and activated patient can sign in as soon as the cloud account exists; there is no patient allow-list or manual pairing. Email matching is case-insensitive. Administrators and physiotherapists continue using the website sign-in.

Exercise programs, session history, and completed-session uploads use the signed-in patient's cloud account. This is the multi-patient data path: each active patient is checked against the cloud at sign-in, including newly created patients, and session data stays attached to the signed-in patient's account. The offline queue also stores sessions under that account ID and uploads them when connectivity returns. A first sign-in and account recovery require internet access. The older `sync_agent.py` is a legacy single-patient bridge to the local demo database; the kiosk installer disables its old `physio-sync.service` so it cannot attach one patient's records to another kiosk user. Password recovery is requested by the kiosk login page and handled by the cloud, not by the sync daemon.

Kiosk mode is enabled by the local splash redirect (`/?kiosk=1`) and lasts for the browser session. It defaults to the light theme with its own saved preference and includes the same theme toggle as the website. The Device button opens Wi-Fi and Speaker controls inside Kinopsis. Wi-Fi uses real NetworkManager results. Continue offline closes the settings dialog without changing Wi-Fi; Disconnect Wi-Fi explicitly disconnects the board from its current network. The Speaker tab scans real BlueZ devices but only lists JBL Flip 5 units; the chosen MAC address is saved as this kiosk's assigned speaker ID. Later connections target only that saved ID. Audio output can be Automatic, assigned Bluetooth, or USB for future audio hardware. The kiosk touch keyboard handles Wi-Fi passwords and patient sign-in/recovery.

## Build on the development computer

The kiosk page runs locally on the UNO Q. Login, account recovery, prescriptions, and session history use the deployed cloud API through the loopback server's same-origin `/api` proxy. This avoids browser CORS rejection of calls from the local kiosk address and waits up to 90 seconds for a sleeping cloud service. The build helper defaults to `/api`; the service's `KINOPSIS_API_BASE_URL` selects the cloud API endpoint.

```powershell
powershell -ExecutionPolicy Bypass -File edge-device/uno-q/build-kiosk.ps1
```

The API URL is public configuration, not a secret. Do not put passwords, signing keys, or database credentials in the frontend environment.

## Install on the UNO Q when it is available

Copy the contents of `frontend/dist` to `/home/arduino/physio-web/`. Make the complete `edge-device/uno-q` folder available on the board (clone the repository or copy the folder); the installer copies `serve.py` and `device_api.py` into the user's home directory, creates the web root and per-device settings file, and installs its services and NetworkManager permission rule. Run it from the desktop account:

```sh
bash edge-device/uno-q/install-kiosk.sh
```

The installer requires NetworkManager and installs BlueZ plus PipeWire's Bluetooth audio tools when needed. It enables local static serving plus the loopback-only device-control API and cloud proxy on `127.0.0.1:4173`, grants the kiosk user the NetworkManager actions needed to connect or disconnect from the app, disables the legacy web and single-patient sync services, configures LightDM auto-login, and adds the Chromium kiosk launcher to XFCE autostart. It silences desktop Wi-Fi and Bluetooth pop-ups: the kiosk session does not run Blueman's tray applet (the source of the speaker connected/disconnected bubbles; Kinopsis connects the JBL itself), and `~/.local/bin/kinopsis-quiet-desktop.sh`, re-run by the kiosk launcher inside the desktop session on every start, turns off nm-applet notifications and XFCE do-not-disturb where available; Kinopsis reports device state inside its own panel. For voice coaching it installs speech-dispatcher with the offline espeak-ng voice and starts Chromium with `--enable-speech-dispatcher`, which Chromium on Linux requires before `speechSynthesis` can speak. The launcher opens the splash and kiosk directly; network setup happens inside Kinopsis. If it finds an Arduino App Lab desktop autostart entry, it hides that entry with a per-user override. Reboot after copying the site files and running the installer.

For speaker enrollment, put the JBL Flip 5 in pairing mode, open **Device → Speaker → Scan for JBL Flip 5**, then assign the discovered device. Kinopsis saves its Bluetooth MAC address in `/home/arduino/.config/kinopsis/device.json` with owner-only permissions. The application filters discovery to the JBL Flip 5 model and subsequent connections use only the assigned MAC.

## Verify on the physical board

- Confirm LightDM auto-login and Chromium startup work on the UNO Q image.
- Confirm the splash fits the 7-inch screen and the on-screen keyboard accepts touchscreen input.
- Confirm camera access, patient login, prescriptions, and session upload on the real network.
- Test network loss and recovery with two patient accounts to verify offline sessions remain separated by patient.
- Confirm Chromium does not restore an older window or expose desktop UI after restart.
