import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { errorMessage, fieldErrors } from "../api/client";
import { recoveryApi } from "../api/services";
import { Field, Spinner } from "../components/ui";
import AuthShell from "../components/AuthShell";
import PasswordInput from "../components/PasswordInput";
import { passwordError } from "../lib/validation";
import { isKioskMode } from "../lib/kioskMode";

const CHANNEL_LABELS = {
  SMS: { title: "Text message (SMS)", hint: "To the phone number on your account" },
  EMAIL: { title: "Email", hint: "To the email address on your account, if you have one" },
};

/**
 * Three steps: ask for a code by SMS or email, enter the
 * 6-digit code, choose a new password. The server answers the same way whether or not the
 * username exists, so this page never says whether an account was found.
 */
export default function ForgotPassword() {
  const kioskMode = isKioskMode();
  const location = useLocation();
  const [channels, setChannels] = useState({ loading: true, sms: false, email: false, error: null });
  const [step, setStep] = useState("request"); // request | verify | reset | done
  const [username, setUsername] = useState(location.state?.username || "");
  const [channel, setChannel] = useState("");
  const [code, setCode] = useState("");
  const [resetToken, setResetToken] = useState(null);
  const [pw, setPw] = useState({ newPassword: "", confirm: "" });
  const [state, setState] = useState({ busy: false, error: null, info: null, fields: {} });
  const [cooldown, setCooldown] = useState(0);
  const [validMinutes, setValidMinutes] = useState(5);

  useEffect(() => {
    let cancelled = false;
    recoveryApi.channels()
      .then((c) => {
        if (cancelled) return;
        setChannels({ loading: false, sms: !!c.sms, email: !!c.email, error: null });
        setChannel(c.sms ? "SMS" : c.email ? "EMAIL" : "");
      })
      .catch((err) => !cancelled && setChannels({ loading: false, sms: false, email: false, error: errorMessage(err) }));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function requestCode(e) {
    e?.preventDefault();
    const fields = {};
    if (!username.trim()) fields.username = "Enter your username";
    if (!channel) fields.channel = "Choose how to receive the code";
    if (Object.keys(fields).length) return setState({ busy: false, error: null, info: null, fields });
    setState({ busy: true, error: null, info: null, fields: {} });
    try {
      const r = await recoveryApi.request(username.trim(), channel);
      setValidMinutes(r.codeValidMinutes || 5);
      setCooldown(r.resendAfterSeconds || 60);
      setCode("");
      setStep("verify");
      setState({ busy: false, error: null, info: r.message, fields: {} });
    } catch (err) {
      const fields = fieldErrors(err);
      setState({ busy: false, error: fields.channel ? null : errorMessage(err), info: null, fields });
    }
  }

  async function verifyCode(e) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setState({ ...state, error: null, fields: { code: "Enter the 6-digit code" } });
    setState({ busy: true, error: null, info: null, fields: {} });
    try {
      const r = await recoveryApi.verify(username.trim(), code);
      setResetToken(r.resetToken);
      setStep("reset");
      setState({ busy: false, error: null, info: null, fields: {} });
    } catch (err) {
      const fields = fieldErrors(err);
      setState({ busy: false, error: fields.code ? null : errorMessage(err), info: null, fields });
    }
  }

  async function resetPassword(e) {
    e.preventDefault();
    const fields = {};
    const rule = passwordError(pw.newPassword);
    if (rule) fields.newPassword = rule;
    if (pw.confirm !== pw.newPassword) fields.confirm = "Passwords do not match";
    if (Object.keys(fields).length) return setState({ busy: false, error: null, info: null, fields });
    setState({ busy: true, error: null, info: null, fields: {} });
    try {
      await recoveryApi.reset(resetToken, pw.newPassword);
      setPw({ newPassword: "", confirm: "" });
      setResetToken(null);
      setStep("done");
      setState({ busy: false, error: null, info: null, fields: {} });
    } catch (err) {
      // An expired reset link means starting again from the code.
      const expired = err?.response?.status === 400 && !Object.keys(fieldErrors(err)).length;
      setState({ busy: false, error: errorMessage(err), info: null, fields: fieldErrors(err) });
      if (expired) setStep("request");
    }
  }

  function startOver() {
    setStep("request");
    setCode("");
    setResetToken(null);
    setState({ busy: false, error: null, info: null, fields: {} });
  }

  const footer = (
    <p className="auth-foot"><Link to="/login">Back to sign in</Link></p>
  );
  const stepIndex = { request: 0, verify: 1, reset: 2, done: 3 }[step];
  const progress = (
    <ol className="steps" aria-label={`Step ${Math.min(stepIndex + 1, 3)} of 3`}>
      {[0, 1, 2].map((i) => <li key={i} className={i <= stepIndex ? "done" : ""} />)}
    </ol>
  );

  if (channels.loading) {
    return <AuthShell title="Reset your password" footer={footer}><Spinner /></AuthShell>;
  }

  if (!channels.sms && !channels.email) {
    return (
      <AuthShell title="Reset your password" footer={footer}>
        <div className="alert warning" role="status">
          {channels.error || "Password reset by code is not available right now. Please contact your clinic: an administrator can set a new temporary password for you."}
        </div>
      </AuthShell>
    );
  }

  if (step === "done") {
    return (
      <AuthShell title="Password changed" subtitle="Your new password is ready. You have been signed out everywhere else." footer={null}>
        {progress}
        <div className="alert success mb-14" role="status">You can now sign in with your new password.</div>
        <Link to="/login" className="btn block lg">Sign in</Link>
      </AuthShell>
    );
  }

  if (step === "reset") {
    return (
      <AuthShell title="Choose a new password" subtitle="It replaces your old password straight away." footer={footer}>
        {progress}
        <form onSubmit={resetPassword} noValidate>
          <Field label="New password" htmlFor="fp-new" error={state.fields.newPassword} help="At least 8 characters, with a letter and a number.">
            <PasswordInput id="fp-new" invalid={!!state.fields.newPassword} inputMode={kioskMode ? "none" : undefined} autoComplete="new-password" autoFocus
              value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
          </Field>
          <Field label="Confirm new password" htmlFor="fp-conf" error={pw.confirm !== pw.newPassword ? state.fields.confirm : null}
            help={pw.confirm && pw.confirm === pw.newPassword ? "✓ Passwords match" : undefined}>
            <PasswordInput id="fp-conf" invalid={!!state.fields.confirm && pw.confirm !== pw.newPassword} inputMode={kioskMode ? "none" : undefined} autoComplete="new-password"
              value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
          </Field>
          {state.error && <div className="alert error mb-14" role="alert">{state.error}</div>}
          <button type="submit" className="btn block lg" disabled={state.busy}>{state.busy ? "Saving…" : "Save new password"}</button>
        </form>
      </AuthShell>
    );
  }

  if (step === "verify") {
    const where = channel === "SMS" ? "by text message" : "by email";
    return (
      <AuthShell title="Enter your code" subtitle={`If the details match an account, we sent a 6-digit code ${where}. It expires in ${validMinutes} minutes.`} footer={footer}>
        {progress}
        <form onSubmit={verifyCode} noValidate>
          <Field label="Verification code" htmlFor="fp-code" error={state.fields.code}>
            <input id="fp-code" className={`input code-input ${state.fields.code ? "invalid" : ""}`} inputMode={kioskMode ? "none" : "numeric"} autoComplete="one-time-code"
              maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
          </Field>
          {state.info && !state.error && <div className="alert info mb-14" role="status">{state.info}</div>}
          {state.error && <div className="alert error mb-14" role="alert">{state.error}</div>}
          <button type="submit" className="btn block lg" disabled={state.busy}>{state.busy ? "Checking…" : "Continue"}</button>
          <div className="row mt-8" style={{ justifyContent: "space-between" }}>
            <button type="button" className="btn ghost sm" onClick={() => requestCode()} disabled={state.busy || cooldown > 0}>
              {cooldown > 0 ? `Send a new code in ${cooldown}s` : "Send a new code"}
            </button>
            <button type="button" className="btn ghost sm" onClick={startOver}>Use another method</button>
          </div>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Reset your password" subtitle="We'll send you a one-time code to confirm it's you." footer={footer}>
      {progress}
      <form onSubmit={requestCode} noValidate>
        <Field label="Username" htmlFor="fp-user" error={state.fields.username}>
          <input id="fp-user" className={`input ${state.fields.username ? "invalid" : ""}`} inputMode={kioskMode ? "none" : undefined} autoComplete="username" autoCapitalize="none"
            autoCorrect="off" spellCheck={false} autoFocus={!username} value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <fieldset className="channel-options">
          <legend>Send the code by</legend>
          {["SMS", "EMAIL"].filter((c) => (c === "SMS" ? channels.sms : channels.email)).map((c) => (
            <label key={c} className="channel-option">
              <input type="radio" name="channel" value={c} checked={channel === c} onChange={() => setChannel(c)} />
              <span className="account-text">
                <strong>{CHANNEL_LABELS[c].title}</strong>
                <span>{CHANNEL_LABELS[c].hint}</span>
              </span>
            </label>
          ))}
          {state.fields.channel && <span className="danger-text small" role="alert">{state.fields.channel}</span>}
        </fieldset>
        {state.error && <div className="alert error mb-14" role="alert">{state.error}</div>}
        <button type="submit" className="btn block lg" disabled={state.busy}>{state.busy ? "Sending…" : "Send code"}</button>
      </form>
    </AuthShell>
  );
}
