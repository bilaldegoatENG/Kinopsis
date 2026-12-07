# Kinopsis kiosk on the UNO Q

The repository contains the kiosk-only startup screen, the touch keyboard, a local static-file server, a native NetworkManager Wi-Fi chooser, and a repeatable desktop startup installer. On boot, the chooser checks the actual NetworkManager state, lists nearby networks from `nmcli`, can connect to one, or lets the user continue offline. The kiosk splash then remains visible for five seconds and opens patient sign-in. No simulated network list is used.

## Patient access and data flow

Build the kiosk bundle with the deployed Kinopsis API URL. Kiosk sign-in uses `POST /api/auth/kiosk-login`, which accepts active `PATIENT` accounts only. The server checks the account at sign-in time, so a newly created and activated patient can sign in as soon as the cloud account exists; there is no patient allow-list or manual pairing. Email matching is case-insensitive. Administrators and physiotherapists continue using the website sign-in.

Exercise programs, session history, and completed-session uploads use the signed-in patient's cloud account. This is the multi-patient data path: each active patient is checked against the cloud at sign-in, including newly created patients, and session data stays attached to the signed-in patient's account. The offline queue also stores sessions under that account ID and uploads them when connectivity returns. A first sign-in and account recovery require internet access. The older `sync_agent.py` is a legacy single-patient bridge to the local demo database; the kiosk installer disables its old `physio-sync.service` so it cannot attach one patient's records to another kiosk user. Password recovery is requested by the kiosk login page and handled by the cloud, not by the sync daemon.

Kiosk mode is enabled by the local splash redirect (`/?kiosk=1`) and lasts for the browser session. It defaults to the light theme with its own saved preference and includes the same theme toggle as the website. It activates the touch keyboard when an editable field receives focus, including the password-recovery screens. The kiosk login exposes the cloud password-recovery flow; the public website does not show the startup splash or enable the touch keyboard.

## Build on the development computer

From the repository root, set the deployed backend's `/api` URL in the build command. The kiosk page runs from the UNO Q locally, but its API calls go to the cloud so each patient's login, prescriptions, and session history remain attached to that account. Add both `http://localhost:4173` and `http://127.0.0.1:4173` to the backend's `CORS_ALLOWED_ORIGINS` alongside the public website URL. Then build from `Kinopsis/frontend`:

```powershell
$env:VITE_API_BASE_URL = "https://YOUR-BACKEND/api"
npm run build
```

Or from the repository root, run `powershell -ExecutionPolicy Bypass -File edge-device/uno-q/build-kiosk.ps1 -ApiBaseUrl https://YOUR-BACKEND/api`.

The API URL is public configuration, not a secret. Do not put passwords, signing keys, or database credentials in the frontend environment.

## Install on the UNO Q when it is available

Copy the contents of `frontend/dist` to `/home/arduino/physio-web/`. Make the complete `edge-device/uno-q` folder available on the board (clone the repository or copy the folder); the installer copies `serve.py` into the user's home directory, creates the web root if needed, and configures its services. Run it from the desktop account:

```sh
bash edge-device/uno-q/install-kiosk.sh
```

The installer requires NetworkManager (`nmcli`) and installs `zenity` plus the Onboard touch keyboard if needed. It enables local static serving on `127.0.0.1:4173`, replaces the earlier `physio-web.service` if it exists, disables the old single-patient `physio-sync.service`, configures LightDM auto-login for the desktop user, and adds the Chromium kiosk launcher to XFCE autostart. The launcher runs the native Wi-Fi chooser before Chromium; Onboard appears while entering a secured network password, and the kiosk's own touch keyboard handles patient sign-in/recovery. If it finds a matching Arduino App Lab desktop autostart entry, it adds a per-user hidden override instead of deleting the original. It asks for sudo only to install the Wi-Fi dialog dependencies and write LightDM/systemd configuration. Reboot after copying the new site files and running the installer.

## Verify on the physical board

- Confirm LightDM auto-login and Chromium startup work on the UNO Q image.
- Confirm the splash fits the 7-inch screen and the on-screen keyboard accepts touchscreen input.
- Confirm camera access, patient login, prescriptions, and session upload on the real network.
- Test network loss and recovery with two patient accounts to verify offline sessions remain separated by patient.
- Confirm Chromium does not restore an older window or expose desktop UI after restart.
