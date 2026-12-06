import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { useAuth } from "../context/AuthContext";
import { Field } from "../components/ui";
import { getSavedAccounts, removeSavedAccount } from "../api/client";
import AuthShell from "../components/AuthShell";
import PasswordInput from "../components/PasswordInput";
import { isKioskMode } from "../lib/kioskMode";

function displayName(a) {
  const name = `${a.firstName || ""} ${a.lastName || ""}`.trim();
  return name || a.username;
}

/** People who have signed in on this device. Picking one asks only for their password. */
function AccountPicker({ accounts, onPick, onRemove, onOther }) {
  return (
    <div className="account-picker">
      <ul className="account-list">
        {accounts.map((a) => (
          <li key={a.username}>
            <button type="button" className="account-row" onClick={() => onPick(a)}>
              <span className="account-avatar" aria-hidden="true">{displayName(a)[0].toUpperCase()}</span>
              <span className="account-text">
                <strong>{displayName(a)}</strong>
                <span>{a.username}</span>
              </span>
            </button>
            <button type="button" className="icon-btn account-remove" onClick={() => onRemove(a)} aria-label={`Remove ${a.username} from this device`} title="Remove from this device">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="btn secondary block" onClick={onOther}>Use another account</button>
    </div>
  );
}

export default function Login() {
  const kioskMode = isKioskMode();
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [accounts, setAccounts] = useState(() => kioskMode ? [] : getSavedAccounts());
  // null = choosing from the saved list; otherwise the account being signed in to ({} = a new one)
  const [chosen, setChosen] = useState(() => (!kioskMode && getSavedAccounts().length ? null : {}));
  const [form, setForm] = useState({ username: "", password: "" });
  const [save, setSave] = useState(!kioskMode);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const knownAccount = chosen && chosen.username;

  function pick(account) {
    setChosen(account);
    setForm({ username: account.username, password: "" });
    setErrors({});
    setMessage(null);
  }

  function chooseOther() {
    setChosen({});
    setForm({ username: "", password: "" });
    setSave(true);
    setErrors({});
    setMessage(null);
  }

  function backToList() {
    setChosen(null);
    setForm({ username: "", password: "" });
    setErrors({});
    setMessage(null);
  }

  function remove(account) {
    removeSavedAccount(account.username);
    const next = getSavedAccounts();
    setAccounts(next);
    if (!next.length) chooseOther();
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const v = {};
    if (!form.username.trim()) v.username = "Enter your username";
    if (!form.password) v.password = "Enter your password";
    setErrors(v);
    setMessage(null);
    if (Object.keys(v).length) return;
    setBusy(true);
    const res = await login(form.username, form.password, kioskMode ? false : knownAccount ? true : save, kioskMode);
    setBusy(false);
    if (res.ok) navigate(location.state?.from || "/dashboard", { replace: true });
    else {
      setMessage(res.message);
      setErrors(res.fieldErrors || {});
    }
  }

  // Password recovery is a website page; the Android app and the shared kiosk send people to the website.
  const footer = Capacitor.isNativePlatform() || kioskMode ? null : (
    <p className="auth-foot">
      <Link to="/forgot-password" state={{ username: form.username }}>Forgot your password?</Link>
    </p>
  );

  if (!kioskMode && chosen === null) {
    return (
      <AuthShell title="Who's signing in?" subtitle="Choose your account, then enter your password." footer={footer}>
        <AccountPicker accounts={accounts} onPick={pick} onRemove={remove} onOther={chooseOther} />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={knownAccount ? `Hello, ${chosen.firstName || "there"}` : "Sign in"}
      subtitle={knownAccount ? "Enter your password to continue." : "Pick up your program where you left off."}
      footer={footer}
    >
      <form onSubmit={handleSubmit} method="post" action="/login" noValidate>
        {knownAccount ? (
          <div className="account-chosen">
            <span className="account-avatar" aria-hidden="true">{displayName(chosen)[0].toUpperCase()}</span>
            <span className="account-text">
              <strong>{displayName(chosen)}</strong>
              <span>{chosen.username}</span>
            </span>
            <button type="button" className="btn ghost sm" onClick={backToList}>Not you?</button>
            {/* Lets password managers match the saved password to this account. */}
            <input type="hidden" name="username" autoComplete="username" value={form.username} />
          </div>
        ) : (
          <Field label="Username" htmlFor="username" error={errors.username}>
            <input id="username" name="username" className={`input ${errors.username ? "invalid" : ""}`} type="text" autoComplete="username"
              inputMode={kioskMode ? "none" : undefined} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={form.username} onChange={set("username")} />
          </Field>
        )}
        <Field label="Password" htmlFor="password" error={errors.password}>
          <PasswordInput id="password" name="password" invalid={!!errors.password} inputMode={kioskMode ? "none" : undefined} autoComplete="current-password" value={form.password} onChange={set("password")} autoFocus={!!knownAccount} />
        </Field>
        {!kioskMode && !knownAccount && (
          <>
            <label className="switch remember-me">
              <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
              Save this account on this device
            </label>
          </>
        )}
        {message && <div className="alert error mb-14" role="alert">{message}</div>}
        <button type="submit" className="btn block lg" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        {!knownAccount && accounts.length > 0 && (
          <button type="button" className="btn ghost block mt-8" onClick={backToList}>Back to saved accounts</button>
        )}
      </form>
    </AuthShell>
  );
}
