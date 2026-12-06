# Kinopsis kiosk on the UNO Q

The repository contains the kiosk-only startup screen, the touch keyboard, a local static-file server, and a repeatable desktop startup installer. The splash is opened only by the local kiosk launcher; normal website navigation does not show it. It remains visible for five seconds and then opens patient sign-in.

## Patient access and data flow

Build the kiosk bundle with the deployed Kinopsis API URL. Kiosk sign-in uses `POST /api/auth/kiosk-login`, which accepts active `PATIENT` accounts only. The server checks the account at sign-in time, so a newly created and activated patient can sign in as soon as the cloud account exists; there is no patient allow-list or manual pairing. Email matching is case-insensitive. Administrators and physiotherapists continue using the website sign-in.

Exercise programs, session history, and completed-session uploads use the signed-in patient's cloud account. The existing offline queue stores sessions under that patient's account ID and uploads them when connectivity returns while that patient is signed in. First sign-in requires internet access. The older `sync_agent.py` is a single-patient local-database bridge and is not the multi-patient kiosk data path; do not configure it for kiosk patient accounts.

Kiosk mode is enabled by the local splash redirect (`/?kiosk=1`) and lasts for the browser session. It activates the touch keyboard when an editable field receives focus. The public website and its ordinary sign-in do not enable the keyboard or splash.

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

The installer enables local static serving on `127.0.0.1:4173`, replaces the earlier `physio-web.service` if it exists, configures LightDM auto-login for the desktop user, and adds the Chromium kiosk launcher to XFCE autostart. If it finds a matching Arduino App Lab desktop autostart entry, it adds a per-user hidden override instead of deleting the original. It asks for sudo only to write LightDM and systemd configuration. Reboot only after the new site files and local server have been installed.

## Verify on the physical board

- Confirm LightDM auto-login and Chromium startup work on the UNO Q image.
- Confirm the splash fits the 7-inch screen and the on-screen keyboard accepts touchscreen input.
- Confirm camera access, patient login, prescriptions, and session upload on the real network.
- Test network loss and recovery with two patient accounts to verify offline sessions remain separated by patient.
- Confirm Chromium does not restore an older window or expose desktop UI after restart.
