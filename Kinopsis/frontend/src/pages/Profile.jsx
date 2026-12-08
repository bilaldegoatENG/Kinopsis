import { useState } from "react";
import { errorMessage, fieldErrors } from "../api/client";
import { profileApi } from "../api/services";
import { useAuth } from "../context/AuthContext";
import { useApi } from "../lib/useApi";
import { formatDate } from "../lib/format";
import { optionalEmailError, passwordError, phoneError } from "../lib/validation";
import { ErrorState, Field, SkeletonPage } from "../components/ui";
import { ThemeSelector } from "../components/ThemeToggle";
import PasswordInput from "../components/PasswordInput";

export default function Profile() {
  const { updateUser, logout, applyAuth } = useAuth();
  const profile = useApi(() => profileApi.me(), []);
  const [edited, setForm] = useState(null); // null until the user edits: show the loaded values
  const form = edited ?? {
    firstName: profile.data?.firstName ?? "",
    lastName: profile.data?.lastName ?? "",
    phone: profile.data?.phone ?? "",
    email: profile.data?.email ?? "",
  };
  const canEditName = profile.data?.canEditName !== false;
  const [saveState, setSaveState] = useState({ busy: false, message: null, error: null, fields: {} });
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [pwState, setPwState] = useState({ busy: false, message: null, error: null, fields: {} });

  async function saveProfile(e) {
    e.preventDefault();
    const fields = {};
    if (canEditName && !form.firstName.trim()) fields.firstName = "First name is required";
    if (canEditName && !form.lastName.trim()) fields.lastName = "Last name is required";
    const phone = phoneError(form.phone);
    if (phone) fields.phone = phone;
    const email = optionalEmailError(form.email);
    if (email) fields.email = email;
    if (Object.keys(fields).length) return setSaveState({ busy: false, message: null, error: null, fields });
    setSaveState({ busy: true, message: null, error: null, fields: {} });
    try {
      // Patients' names are managed by their clinic: only send them when they can be changed.
      const body = { phone: form.phone.trim(), email: form.email.trim() || null };
      if (canEditName) Object.assign(body, { firstName: form.firstName.trim(), lastName: form.lastName.trim() });
      const updated = await profileApi.update(body);
      updateUser({ firstName: updated.firstName, lastName: updated.lastName, email: updated.email });
      setForm({ firstName: updated.firstName, lastName: updated.lastName, phone: updated.phone ?? "", email: updated.email ?? "" });
      setSaveState({ busy: false, message: "Profile saved.", error: null, fields: {} });
    } catch (err) {
      const f = fieldErrors(err);
      setSaveState({ busy: false, message: null, error: Object.keys(f).length ? null : errorMessage(err), fields: f });
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    const fields = {};
    if (!pw.currentPassword) fields.currentPassword = "Enter your current password";
    const rule = passwordError(pw.newPassword);
    if (rule) fields.newPassword = rule;
    if (pw.confirm !== pw.newPassword) fields.confirm = "Passwords do not match";
    if (Object.keys(fields).length) return setPwState({ busy: false, message: null, error: null, fields });
    setPwState({ busy: true, message: null, error: null, fields: {} });
    try {
      // The server signs out every session, this one included, and returns a fresh one.
      applyAuth(await profileApi.changePassword(pw.currentPassword, pw.newPassword));
      setPw({ currentPassword: "", newPassword: "", confirm: "" });
      setPwState({ busy: false, message: "Password changed. Other devices have been signed out.", error: null, fields: {} });
    } catch (err) {
      const f = fieldErrors(err);
      setPwState({ busy: false, message: null, error: Object.keys(f).length ? null : errorMessage(err), fields: f });
    }
  }

  if (profile.loading) return <main className="page"><SkeletonPage /></main>;
  if (profile.error) return <main className="page"><ErrorState message={profile.error} onRetry={profile.reload} /></main>;
  const p = profile.data;

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Profile</h1>
          <p>{p.username} · {p.role.toLowerCase()} · member since {formatDate(p.createdAt)}</p>
        </div>
        <button type="button" className="btn secondary" onClick={logout}>Log out</button>
      </div>
      <div className="grid cols-2">
        <form className="card" onSubmit={saveProfile} noValidate>
          <h2>Personal details</h2>
          <Field label="Username" htmlFor="p-user" help="Used to sign in. Ask your clinic if it needs to change.">
            <input id="p-user" className="input" value={p.username} readOnly disabled />
          </Field>
          <Field label="First name" htmlFor="p-first" error={saveState.fields.firstName} help={canEditName ? null : "Your name is managed by your clinic."}>
            <input id="p-first" className="input" value={form.firstName} disabled={!canEditName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
          </Field>
          <Field label="Last name" htmlFor="p-last" error={saveState.fields.lastName}>
            <input id="p-last" className="input" value={form.lastName} disabled={!canEditName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
          </Field>
          <Field label="Phone number" htmlFor="p-phone" error={saveState.fields.phone} help="Used for password reset codes. Include the country code if outside Lebanon, e.g. +44 7700 900123.">
            <input id="p-phone" type="tel" autoComplete="tel" className={`input ${saveState.fields.phone ? "invalid" : ""}`} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label="Email (optional)" htmlFor="p-email" error={saveState.fields.email} help="Optional. Lets you receive reset codes and messages by email.">
            <input id="p-email" type="email" autoComplete="email" className={`input ${saveState.fields.email ? "invalid" : ""}`} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          {saveState.error && <div className="alert error mb-12">{saveState.error}</div>}
          {saveState.message && <div className="alert success mb-12">{saveState.message}</div>}
          <button type="submit" className="btn" disabled={saveState.busy}>{saveState.busy ? "Saving…" : "Save changes"}</button>
        </form>

        <div className="stack">
          <form className="card" onSubmit={changePassword} noValidate>
            <h2>Change password</h2>
            <Field label="Current password" htmlFor="pw-cur" error={pwState.fields.currentPassword}>
              <PasswordInput id="pw-cur" autoComplete="current-password" invalid={!!pwState.fields.currentPassword} value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
            </Field>
            <Field label="New password" htmlFor="pw-new" error={pwState.fields.newPassword} help="At least 8 characters, with a letter and a number.">
              <PasswordInput id="pw-new" autoComplete="new-password" invalid={!!pwState.fields.newPassword} value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
            </Field>
            <Field label="Confirm new password" htmlFor="pw-conf" error={pw.confirm !== pw.newPassword ? pwState.fields.confirm : null}
              help={pw.confirm && pw.confirm === pw.newPassword ? "✓ Passwords match" : undefined}>
              <PasswordInput id="pw-conf" autoComplete="new-password" invalid={!!pwState.fields.confirm && pw.confirm !== pw.newPassword} value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
            </Field>
            {pwState.error && <div className="alert error mb-12">{pwState.error}</div>}
            {pwState.message && <div className="alert success mb-12">{pwState.message}</div>}
            <button type="submit" className="btn" disabled={pwState.busy}>{pwState.busy ? "Changing…" : "Change password"}</button>
          </form>
          <section className="card" aria-labelledby="appearance-h">
            <h2 id="appearance-h">Appearance</h2>
            <ThemeSelector />
          </section>
          <section className="card">
            <h2>Your therapist</h2>
            {p.therapist ? (
              <p>
                {p.therapist.firstName} {p.therapist.lastName}
                {p.therapist.email && <> · <a href={`mailto:${p.therapist.email}`}>{p.therapist.email}</a></>}
                {p.therapist.phone && <> · <a href={`tel:${p.therapist.phone}`}>{p.therapist.phone}</a></>}
              </p>
            ) : (
              <p className="muted">You are not linked to a therapist yet. Your therapist can add you using your username ({p.username}).</p>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
