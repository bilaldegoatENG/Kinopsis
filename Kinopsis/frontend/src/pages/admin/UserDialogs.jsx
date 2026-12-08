import { useEffect, useState } from "react";
import { errorMessage, fieldErrors } from "../../api/client";
import { adminApi, recoveryApi } from "../../api/services";
import { ROLE_LABELS } from "../../lib/clinicalLabels";
import { optionalEmailError, passwordError, phoneError, usernameError } from "../../lib/validation";
import Dialog from "../../components/Dialog";
import UsernameField from "../../components/UsernameField";
import { ErrorState, Field, SkeletonList } from "../../components/ui";

const fullName = (u) => `${u.firstName} ${u.lastName}`;
/** "raghid1elmiari@gmail.com" -> "r•••••••••••••@gmail.com": enough to recognise, not to copy. */
const maskEmail = (email) => {
  const at = email.indexOf("@");
  return at > 0 ? `${email[0]}${"•".repeat(Math.max(at - 1, 3))}${email.slice(at)}` : email;
};
const IDLE = { busy: false, error: null, fields: {} };

function failure(err) {
  const fields = fieldErrors(err);
  return { busy: false, error: Object.keys(fields).length ? null : errorMessage(err), fields };
}

/** Edit name, username, phone and email of any account. */
export function EditUserDialog({ user, onClose, onSaved }) {
  const [form, setForm] = useState({
    firstName: user.firstName, lastName: user.lastName, username: user.username, phone: user.phone ?? "", email: user.email ?? "",
  });
  const [state, setState] = useState(IDLE);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    const fields = {};
    if (!form.firstName.trim()) fields.firstName = "First name is required";
    if (!form.lastName.trim()) fields.lastName = "Last name is required";
    const u = usernameError(form.username);
    if (u) fields.username = u;
    const p = phoneError(form.phone);
    if (p) fields.phone = p;
    const m = optionalEmailError(form.email);
    if (m) fields.email = m;
    if (Object.keys(fields).length) return setState({ busy: false, error: null, fields });
    setState({ ...IDLE, busy: true });
    try {
      const saved = await adminApi.updateUser(user.id, {
        firstName: form.firstName.trim(), lastName: form.lastName.trim(), username: form.username.trim(),
        phone: form.phone.trim(), email: form.email.trim() || null,
      });
      onSaved(saved, saved.username !== user.username);
    } catch (err) {
      setState(failure(err));
    }
  }

  return (
    <Dialog open title={`Edit ${fullName(user)}`} onClose={onClose} size="wide">
      <form onSubmit={submit} noValidate>
        <div className="grid cols-2 row-tight">
          <Field label="First name" htmlFor="eu-first" error={state.fields.firstName}><input id="eu-first" className="input" value={form.firstName} onChange={set("firstName")} /></Field>
          <Field label="Last name" htmlFor="eu-last" error={state.fields.lastName}><input id="eu-last" className="input" value={form.lastName} onChange={set("lastName")} /></Field>
          <UsernameField id="eu-user" value={form.username} onChange={(v) => setForm((f) => ({ ...f, username: v }))} excludeUserId={user.id} error={state.fields.username} />
          <Field label="Phone number" htmlFor="eu-phone" error={state.fields.phone}><input id="eu-phone" type="tel" className="input" autoComplete="off" value={form.phone} onChange={set("phone")} /></Field>
          <Field label="Email (optional)" htmlFor="eu-email" error={state.fields.email}><input id="eu-email" type="email" className="input" autoComplete="off" value={form.email} onChange={set("email")} /></Field>
        </div>
        {form.username.trim().toLowerCase() !== user.username && (
          <div className="alert info mb-12">Changing the username signs {user.firstName} out on all devices. Tell them their new username.</div>
        )}
        {state.error && <div className="alert error mb-12" role="alert">{state.error}</div>}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn" disabled={state.busy}>{state.busy ? "Saving…" : "Save changes"}</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Set a new password for someone, or have one generated. The result is shown once. */
export function ResetPasswordDialog({ user, onClose, onDone }) {
  const [mode, setMode] = useState("generate"); // generate | manual
  const [password, setPassword] = useState("");
  const [requireChange, setRequireChange] = useState(true);
  const [sendEmail, setSendEmail] = useState(true);
  const [mailOn, setMailOn] = useState(false); // whether the server can send email at all
  const [state, setState] = useState(IDLE);
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    recoveryApi.channels()
      .then((c) => !cancelled && setMailOn(!!c.email))
      .catch(() => {}); // no email option; the password is still shown to copy
    return () => {
      cancelled = true;
    };
  }, []);

  const canEmail = mode === "generate" && mailOn && !!user.email;

  async function submit(e) {
    e.preventDefault();
    if (mode === "manual") {
      const rule = passwordError(password);
      if (rule) return setState({ busy: false, error: null, fields: { password: rule } });
    }
    setState({ ...IDLE, busy: true });
    try {
      const r = await adminApi.resetPassword(user.id, {
        password: mode === "manual" ? password : null, requireChange, sendEmail: canEmail && sendEmail,
      });
      setResult({ ...r, password: r.temporaryPassword || null, emailTried: canEmail && sendEmail });
      setPassword("");
      setState(IDLE);
      onDone();
    } catch (err) {
      setState(failure(err));
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(result.password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (result) {
    return (
      <Dialog open title="Password reset" onClose={onClose}>
        <p>{fullName(user)} has been signed out on all devices. Their old password no longer works.</p>
        {result.emailSent && (
          <div className="alert success mb-12" role="status">✓ Emailed to {maskEmail(user.email)} with their username.</div>
        )}
        {result.emailTried && !result.emailSent && (
          <div className="alert warning mb-12" role="alert">The email could not be sent. Give them the password below yourself.</div>
        )}
        {result.password ? (
          <>
            <p className="mb-12">Temporary password, shown only now:</p>
            <div className="input-with-action mb-12">
              <output className="input secret-value" aria-label="Temporary password">{result.password}</output>
              <button type="button" className="btn secondary" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
            </div>
          </>
        ) : (
          <p>The password you typed is now their password.</p>
        )}
        <p className="small muted">
          {result.emailSent ? "If it doesn't arrive, give" : "Give"} it to them in person or by phone, together with their username <strong>{user.username}</strong>.
          {result.mustChangePassword ? " They must choose their own password when they next sign in." : ""}
        </p>
        <div className="dialog-actions"><button type="button" className="btn" onClick={onClose}>Done</button></div>
      </Dialog>
    );
  }

  return (
    <Dialog open title={`Reset password for ${fullName(user)}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <p className="mb-12">Their current password stops working at once and they are signed out on all devices.</p>
        <fieldset className="channel-options">
          <legend>New password</legend>
          <label className="channel-option">
            <input type="radio" name="pw-mode" checked={mode === "generate"} onChange={() => setMode("generate")} />
            <span className="account-text"><strong>Generate a temporary password</strong><span>12 characters, shown to you once</span></span>
          </label>
          <label className="channel-option">
            <input type="radio" name="pw-mode" checked={mode === "manual"} onChange={() => setMode("manual")} />
            <span className="account-text"><strong>Type a password</strong><span>At least 8 characters, with a letter and a number</span></span>
          </label>
        </fieldset>
        {mode === "manual" && (
          <Field label="Password" htmlFor="rp-pw" error={state.fields.password}>
            <input id="rp-pw" type="text" className="input" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
        {canEmail && (
          <label className="switch mb-12">
            <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
            Email it to them at {maskEmail(user.email)}
          </label>
        )}
        {mode === "generate" && mailOn && !user.email && (
          <p className="small muted mb-12">No email on file, so it can't be emailed. Add one with Edit, or give them the password yourself.</p>
        )}
        <label className="switch mb-12">
          <input type="checkbox" checked={requireChange} onChange={(e) => setRequireChange(e.target.checked)} />
          Ask them to choose their own password at next sign-in (recommended)
        </label>
        {state.error && <div className="alert error mb-12" role="alert">{state.error}</div>}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn" disabled={state.busy}>{state.busy ? "Resetting…" : "Reset password"}</button>
        </div>
      </form>
    </Dialog>
  );
}

const COUNT_LABELS = [
  ["assessments", "assessment(s)"],
  ["prescriptions", "prescription(s)"],
  ["sessions", "exercise session(s)"],
  ["performances", "performance entries"],
  ["reports", "report(s)"],
  ["notes", "clinical note(s)"],
  ["videos", "video(s)"],
];

/**
 * Permanent deletion in three deliberate steps: read what will be erased, type the exact
 * username, then confirm once more. The server checks the same rules again.
 */
export function DeleteUserDialog({ user, onClose, onDeleted }) {
  const [preview, setPreview] = useState({ loading: true, data: null, error: null });
  const [typed, setTyped] = useState("");
  const [step, setStep] = useState("review"); // review | confirm
  const [state, setState] = useState(IDLE);

  useEffect(() => {
    let cancelled = false;
    adminApi.deletionPreview(user.id)
      .then((data) => !cancelled && setPreview({ loading: false, data, error: null }))
      .catch((err) => !cancelled && setPreview({ loading: false, data: null, error: errorMessage(err) }));
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  const p = preview.data;
  const matches = p && typed.trim().toLowerCase() === p.username;
  const records = p ? COUNT_LABELS.filter(([k]) => p[k] > 0) : [];

  async function remove() {
    setState({ ...IDLE, busy: true });
    try {
      await adminApi.deleteUser(user.id, typed.trim());
      onDeleted();
    } catch (err) {
      setState(failure(err));
      setStep("review");
    }
  }

  return (
    <Dialog open title="Delete account permanently" onClose={onClose} tone="danger">
      {preview.loading && <SkeletonList />}
      {preview.error && <ErrorState message={preview.error} />}
      {p && p.blockers.length > 0 && (
        <>
          <div className="alert warning mb-12" role="alert">
            <strong>{p.fullName} cannot be deleted:</strong>
            <ul className="dialog-list">{p.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          </div>
          <div className="dialog-actions"><button type="button" className="btn" onClick={onClose}>Close</button></div>
        </>
      )}
      {p && p.blockers.length === 0 && step === "review" && (
        <form onSubmit={(e) => {
          e.preventDefault();
          if (matches) return setStep("confirm");
          // Say what is missing instead of leaving a greyed-out button.
          const hint = typed.trim()
            ? `That does not match. Type the username ${p.username} exactly (not the person's name).`
            : `Type the username ${p.username} in the box first.`;
          setState({ ...IDLE, fields: { confirmUsername: hint } });
        }} noValidate>
          <div className="alert error mb-12">
            This permanently deletes <strong>{p.fullName}</strong> ({ROLE_LABELS[p.role] || p.role}, username <strong>{p.username}</strong>).
            It cannot be undone. Deactivating the account instead keeps their records.
          </div>
          <p className="mb-12">{records.length ? "Also erased with the account:" : "The account has no clinical records."}</p>
          {records.length > 0 && (
            <ul className="dialog-list">{records.map(([k, label]) => <li key={k}>{p[k]} {label}</li>)}</ul>
          )}
          <p className="small muted mb-12">Their sign-in sessions, notifications and reset codes are removed too. Audit entries are kept, without their name.</p>
          <Field label={`Type ${p.username} to continue`} htmlFor="del-confirm" error={state.fields.confirmUsername}>
            <input id="del-confirm" className={`input ${state.fields.confirmUsername ? "invalid" : ""}`} autoComplete="off" autoCapitalize="none"
              autoCorrect="off" spellCheck={false} autoFocus
              value={typed} onChange={(e) => { setTyped(e.target.value); if (state.fields.confirmUsername) setState(IDLE); }} />
          </Field>
          {state.error && <div className="alert error mb-12" role="alert">{state.error}</div>}
          <div className="dialog-actions">
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn danger">Continue</button>
          </div>
        </form>
      )}
      {p && p.blockers.length === 0 && step === "confirm" && (
        <div>
          <p className="mb-12"><strong>Last check:</strong> delete {p.fullName} and all of their records for good?</p>
          <div className="dialog-actions">
            {/* Focus starts on the safe choice. */}
            <button type="button" className="btn ghost" onClick={() => setStep("review")} disabled={state.busy} autoFocus>Go back</button>
            <button type="button" className="btn danger" onClick={remove} disabled={state.busy}>
              {state.busy ? "Deleting…" : "Delete permanently"}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
