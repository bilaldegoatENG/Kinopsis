# Deploying Kinopsis (Vercel + Supabase + a Java host)

The architecture stays as it is: React frontend, Spring Boot API, relational database.
Production splits it across three services:

| Part | Where | Why |
|---|---|---|
| React frontend (`frontend/`) | **Vercel** | Static Vite build; camera + MediaPipe run in the patient's browser |
| Spring Boot API (`backend/`) | **Render** (or Railway / Fly.io / any Docker host) | Vercel cannot run a long-lived Java server. `backend/Dockerfile` + `render.yaml` are ready |
| Database | **Supabase PostgreSQL** | Flyway creates and upgrades the schema on API startup (`db/migration/postgresql`) |

Authentication stays with the existing JWT + rotating refresh tokens (BCrypt password
hashes in `users`). Supabase Auth is **not** used: switching would mean replacing the
whole auth layer and every password hash. Supabase Storage is not needed either, because
video never leaves the patient's device (only derived metrics are stored).

## 1. Supabase

1. Create a project at supabase.com. Note the **database password**.
2. Project → **Connect** → *Session pooler* (IPv4, port 5432). Note host and user
   (`aws-0-<region>.pooler.supabase.com`, `postgres.<project-ref>`). Don't use the
   transaction pooler (port 6543): Hibernate relies on prepared statements.
3. Nothing to run by hand. When the API starts with `SPRING_PROFILES_ACTIVE=postgres`,
   Flyway applies:
   - `V1__baseline_schema.sql`: users, exercises, prescriptions, sessions, events, session reports, refresh tokens, plus the Shoulder Raise exercise
   - `V3__physiotherapist_dashboard.sql`: patient details, full prescriptions, notes, patient reports
   - `V3_1__row_level_security.sql`: RLS on every table, privileges revoked from `anon`/`authenticated`
4. Security model: the browser never talks to Supabase. The **anon/publishable key and the
   service-role key are not used anywhere** and must never be put in `VITE_*` variables.
   RLS with no policies means Supabase's public Data API returns nothing even if someone
   has the anon key. Per-patient authorisation (patients see only their own data;
   physiotherapists only their linked patients) is enforced by the API on every request
   and covered by integration tests.
5. Any **future** table must also get `ALTER TABLE … ENABLE ROW LEVEL SECURITY` in its migration.

## 2. Backend on Render

### Replacing the currently deployed source repository

The GitHub repository is `raghid-elmiari/Kinopsis`, and the application is nested inside its `Kinopsis/` directory. To keep the existing production URL and Supabase database, update the existing Render service's connected repository to `raghid-elmiari/Kinopsis`, branch `main`, and root directory `Kinopsis/backend`. Keep its current `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `JWT_SECRET`, and other production environment values; do not create a new database or rotate the JWT secret as part of the source switch. The Dockerfile path is `./Dockerfile` relative to that root directory.

If managing Render through a Blueprint instead, select the custom Blueprint path `Kinopsis/render.yaml`. Review Render's proposed changes before applying them so it updates the existing API service rather than provisioning a second production database or API service.

In `CORS_ALLOWED_ORIGINS`, retain the current Vercel production domain and add `http://localhost:4173,http://127.0.0.1:4173` for the local UNO Q kiosk.

Vercel's existing frontend project should use the same repository and `main` branch with Root Directory `Kinopsis/frontend`. Keep its current production domain and set `VITE_API_BASE_URL` to the existing Render URL ending in `/api`. Do not deploy the repository-root `frontend-backup-2026-12-04/` snapshot.

1. Push the project to GitHub. In Render: **New → Blueprint** and select the repo
   (`render.yaml`), or **New → Web Service → Docker** with root directory `backend`.
2. Environment variables:

| Variable | Value |
|---|---|
| `SPRING_PROFILES_ACTIVE` | `postgres` |
| `DB_HOST` / `DB_PORT` / `DB_NAME` | session pooler host / `5432` / `postgres` |
| `DB_USER` / `DB_PASSWORD` | `postgres.<project-ref>` / database password |
| `JWT_SECRET` | `openssl rand -base64 48` (Render can generate it) |
| `CORS_ALLOWED_ORIGINS` | `https://<your-app>.vercel.app` (add custom domains, comma-separated) |
| `SEED_DEMO_DATA` | `false` |

3. Deploy and check `https://<backend>/api/health` returns `{"status":"ok"}`.
4. Render's free plan sleeps after inactivity; the first request then takes ~1 minute.

## 3. Frontend on Vercel

1. Vercel → **Add New → Project** → import the repo, **Root Directory `Kinopsis/frontend`**. For the existing production project, change its Git repository and root directory instead of creating a second project, so the current domain is retained.
   `frontend/vercel.json` sets the build (`npm run build`), output (`dist`), SPA routing and
   security headers.
2. Environment variable: `VITE_API_BASE_URL=https://<backend>/api`.
3. Deploy. Then put the Vercel URL into the backend's `CORS_ALLOWED_ORIGINS` and redeploy
   the backend.
4. The camera needs HTTPS, which Vercel provides.

## 4. First administrator account

There is no self-registration: nobody can create their own account, and every account is
created by an administrator under **Users**. Create the first administrator once in
Supabase → SQL editor (pick a strong password; it is stored as a bcrypt hash):

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
INSERT INTO users (first_name, last_name, username, phone, email, password_hash, role, status)
VALUES ('Clinic', 'Admin', 'clinic.admin', '+9613123456', NULL,
        crypt('choose-a-strong-password', gen_salt('bf', 10)), 'ADMIN', 'ACTIVE');
```

The username must be lowercase and unique; the phone must be in international form (`+` and
digits) and unique; the email is optional. Sign in with the username, then create physiotherapist and patient accounts under **Users** and
assign patients to physiotherapists under **Assignments**.

## 5. Existing data / migration plan

* Local development currently uses the H2 file database (`backend/data/physio.mv.db`).
  It contains development/demo data, so production starts from the clean Supabase schema.
* A MySQL database that already has V1 + V2 is upgraded in place by `mysql/V3` (columns
  added, existing prescriptions mapped to `ACTIVE`/`DISCONTINUED`, nothing deleted).
* To move real MySQL data to Supabase: start the API once against Supabase so Flyway
  creates the schema, then copy table contents in dependency order (users → exercises →
  devices → exercise_assignments → sessions → session_events → session_reports →
  therapist_notes → patient_reports), e.g. with `pgloader` in data-only mode, and reset
  each identity sequence: `SELECT setval(pg_get_serial_sequence('users','id'), max(id)) FROM users;`

## 6. Checklist

- [ ] `/api/health` OK on the backend URL
- [ ] Login works from the Vercel URL (if not: check CORS and `VITE_API_BASE_URL`)
- [ ] Physiotherapist account created and sees the dashboard
- [ ] A patient's live session works on a phone over HTTPS (camera permission)
- [ ] Supabase → Advisors → Security shows no "RLS disabled" warnings

## Note on the PostgreSQL migrations (November 2026)

`V3_1__row_level_security.sql` used to loop over every table, including Flyway's own
`flyway_schema_history`, which Flyway locks while migrating; on a fresh PostgreSQL/Supabase
database the migration waited forever. The loop now skips that table (its privileges are still
revoked). Because the old version could never complete, no database has it recorded; if you
did apply it some other way, run `flyway repair` once to accept the new checksum.
`V4_1__row_level_security_new_tables.sql` applies the same lock-down to the tables added in V4.
Verified on PostgreSQL 16: V1 → V4.1 apply on an empty database and Hibernate schema
validation passes.

## Email delivery (optional)

When an administrator or physiotherapist creates an account, the new user can receive an email
with sign-in details. Password recovery codes also use this configuration when email is selected.
For Render Free, use the Resend HTTPS API: Render blocks outbound SMTP ports 25, 465 and 587 on
Free web services, but HTTPS API requests use port 443. Resend currently offers a free transactional
tier with usage limits. Add a sender domain to Resend and publish the DNS records it provides before
sending to users. Set these backend variables in Render:

| Variable | Value |
|---|---|
| `RESEND_API_KEY` | API key created in the Resend dashboard |
| `RESEND_FROM` | Sender address on a domain verified with Resend, e.g. `Kinopsis <noreply@example.com>` |
| `APP_PUBLIC_URL` | Your deployed website URL, e.g. `https://kinopsis.vercel.app` |

When `RESEND_API_KEY` is set, account welcome, administrator password-reset and one-time recovery
emails use Resend's HTTPS API. This takes precedence over SMTP. The sender domain must be verified
in Resend; the `onboarding@resend.dev` test sender is restricted and is not suitable for arbitrary
patient addresses. `RESEND_FROM` is separate from `MAIL_FROM`, so an existing Gmail SMTP sender is
not mistakenly used as an unverified Resend sender.

SMTP remains supported for local development and hosts/plans that allow outbound SMTP. Set these
backend variables only if using SMTP:

| Variable | Example |
|---|---|
| `MAIL_HOST` | `smtp.gmail.com` |
| `MAIL_PORT` | `587` |
| `GMAIL_USERNAME` | the Gmail account used to send messages |
| `GMAIL_APP_PASSWORD` | a Gmail App Password (Google account > Security > App passwords) |
| `MAIL_FROM` | the sender address (defaults to `GMAIL_USERNAME`) |
| `APP_PUBLIC_URL` | your Vercel address, e.g. `https://physio.vercel.app` |

`MAIL_USERNAME` and `MAIL_PASSWORD` remain supported as aliases. Configure secrets only in the
hosting provider; never commit an app password or API key. If neither Resend nor SMTP is configured,
no email is sent and the app reports that email delivery is unavailable.

## Usernames, phone numbers and existing accounts (V6)

Migration V6 adds usernames and makes the phone number required in the app:

* Every existing account gets a username made from its name (`minna.zeidan`, then
  `minna.zeidan2`, ...). People sign in with it from now on; administrators see it under
  **Users** and can change it there. Older clients that still send an email address (the kiosk
  sync agent) keep working.
* Existing phone numbers are converted to international form (`+961...`). Numbers typed
  without a country code are read as `PHONE_DEFAULT_REGION` (default `LB`). A number that
  cannot be read is kept as typed and flagged **Check phone** under **Users**; accounts without a
  phone show **No phone**. If two accounts had the same number, the later one is cleared (the
  cleared value is in the audit log as `PHONE_CLEARED_BY_MIGRATION`).
* Email becomes optional. Existing email addresses are kept.

## Password reset codes by SMS or email (optional)

"Forgot your password?" on the website sends a 6-digit code, valid for 5 minutes and usable once,
by SMS or by email. A channel is only offered when it is configured; with neither, the page tells
people to contact their clinic, and an administrator can reset the password under **Users**.

* Email uses the mail settings above.
* SMS uses Twilio. Set on the backend:

| Variable | Value |
|---|---|
| `SMS_PROVIDER` | `twilio` |
| `TWILIO_ACCOUNT_SID` | from the Twilio console (`AC...`) |
| `TWILIO_AUTH_TOKEN` | from the Twilio console |
| `TWILIO_FROM_NUMBER` | a Twilio number able to send SMS to your country, e.g. `+1...`, **or** |
| `TWILIO_MESSAGING_SERVICE_SID` | a Messaging Service (`MG...`), recommended for alphanumeric sender IDs |

`SMS_PROVIDER=log` writes codes to the server log instead of sending them. It is for local
development only and the server refuses to start with it under the `postgres` profile.
`RECOVERY_SECRET` (optional) is the key used to hash codes; it defaults to `JWT_SECRET`.

Accounts created by staff, or whose password an administrator reset, must choose their own
password at their next sign-in **on the website or app** before anything else works. This also
applies to an account used by the kiosk: sign in with it once on the website first.
