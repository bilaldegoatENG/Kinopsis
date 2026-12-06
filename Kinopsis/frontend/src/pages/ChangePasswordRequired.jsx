import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { errorMessage, fieldErrors } from "../api/client";
import { profileApi } from "../api/services";
import { useAuth } from "../context/AuthContext";
import { Field } from "../components/ui";
import AuthShell from "../components/AuthShell";
import PasswordInput from "../components/PasswordInput";
import { passwordError } from "../lib/validation";

/**
 * Shown after signing in with a temporary password (new account, or reset by an administrator).
 * The server refuses everything else until a personal password is chosen.
 */
export default function ChangePasswordRequired() {
  const { user, applyAuth, logout } = useAuth();
  const navigate = useNavigate();
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [state, setState] = useState({ busy: false, error: null, fields: {} });

  async function submit(e) {
    e.preventDefault();
    const fields = {};
    if (!pw.currentPassword) fields.currentPassword = "Enter the temporary password you signed in with";
    const rule = passwordError(pw.newPassword);
    if (rule) fields.newPassword = rule;
    if (pw.confirm !== pw.newPassword) fields.confirm = "Passwords do not match";
    if (Object.keys(fields).length) return setState({ busy: false, error: null, fields });
    setState({ busy: true, error: null, fields: {} });
    try {
      const data = await profileApi.changePassword(pw.currentPassword, pw.newPassword);
      applyAuth(data); // fresh session; the old one was signed out by the server
      navigate("/dashboard", { replace: true });
    } catch (err) {
      const f = fieldErrors(err);
      setState({ busy: false, error: Object.keys(f).length ? null : errorMessage(err), fields: f });
    }
  }

  // Re-checked as they type, so a fixed typo clears the message at once.
  const confirmError = pw.confirm !== pw.newPassword ? state.fields.confirm : null;
  const confirmHelp = pw.confirm && pw.confirm === pw.newPassword ? "✓ Passwords match" : undefined;

  return (
    <AuthShell
      title={`Welcome${user?.firstName ? `, ${user.firstName}` : ""}`}
      subtitle="You signed in with a temporary password. Choose your own password to continue."
      footer={<p className="auth-foot"><button type="button" className="btn ghost sm" onClick={logout}>Sign out</button></p>}
    >
      <form onSubmit={submit} noValidate>
        {user?.username && <input type="hidden" name="username" autoComplete="username" value={user.username} />}
        <Field label="Temporary password" htmlFor="cp-cur" error={state.fields.currentPassword}>
          <PasswordInput id="cp-cur" invalid={!!state.fields.currentPassword} autoComplete="current-password" autoFocus
            value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
        </Field>
        <Field label="New password" htmlFor="cp-new" error={state.fields.newPassword} help="At least 8 characters, with a letter and a number.">
          <PasswordInput id="cp-new" invalid={!!state.fields.newPassword} autoComplete="new-password"
            value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
        </Field>
        <Field label="Confirm new password" htmlFor="cp-conf" error={confirmError} help={confirmHelp}>
          <PasswordInput id="cp-conf" invalid={!!confirmError} autoComplete="new-password"
            value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
        </Field>
        {state.error && <div className="alert error mb-14" role="alert">{state.error}</div>}
        <button type="submit" className="btn block lg" disabled={state.busy}>{state.busy ? "Saving…" : "Save and continue"}</button>
      </form>
    </AuthShell>
  );
}
