import { useEffect, useRef, useState } from "react";
import { accountsApi } from "../api/services";
import { usernameError } from "../lib/validation";
import { Field } from "./ui";

const DELAY_MS = 350;

/**
 * Username input for staff creating or editing an account.
 *
 * While creating, it fills in a suggestion from the first and last name (minna.zeidan, then
 * minna.zeidan2, ...) until the person types their own. Whatever is in the box is checked with
 * the server as they type. The server checks again when the form is saved, so two people
 * choosing the same name at the same moment still cannot both get it.
 */
export default function UsernameField({ id, value, onChange, firstName = "", lastName = "", suggest = false, excludeUserId, error }) {
  const [edited, setEdited] = useState(!suggest);
  const [check, setCheck] = useState(null); // { username, valid, available, message, suggestion }
  const latest = useRef(0);

  // Suggest from the name until the username is typed by hand.
  useEffect(() => {
    if (edited || !firstName.trim() || !lastName.trim()) return undefined;
    const t = setTimeout(() => {
      accountsApi.suggestUsername(firstName.trim(), lastName.trim())
        .then((r) => r?.username && onChange(r.username))
        .catch(() => {}); // the field stays editable; the save is checked anyway
    }, DELAY_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstName, lastName, edited]);

  // Live availability check.
  useEffect(() => {
    const candidate = (value || "").trim().toLowerCase();
    if (!candidate || usernameError(candidate)) return undefined;
    const ticket = ++latest.current;
    const t = setTimeout(() => {
      accountsApi.checkUsername(candidate, excludeUserId)
        .then((r) => ticket === latest.current && setCheck(r))
        .catch(() => ticket === latest.current && setCheck(null));
    }, DELAY_MS);
    return () => clearTimeout(t);
  }, [value, excludeUserId]);

  const candidate = (value || "").trim().toLowerCase();
  const localError = candidate ? usernameError(candidate) : null;
  const current = check && check.username === candidate ? check : null;
  const taken = current && current.valid && !current.available;

  let help = "Used to sign in. Lowercase letters, numbers, and . _ -";
  if (current?.available) help = `✓ ${candidate} is available`;
  const shownError = error || localError || (current && !current.valid ? current.message : null) || (taken ? current.message : null);

  return (
    <Field label="Username" htmlFor={id} error={shownError} help={help}>
      <div className="input-with-action">
        <input
          id={id}
          className={`input ${shownError ? "invalid" : ""}`}
          value={value}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={`${id}-status`}
          onChange={(e) => {
            setEdited(true);
            onChange(e.target.value.toLowerCase());
          }}
        />
        {taken && current.suggestion && (
          <button type="button" className="btn secondary sm" onClick={() => onChange(current.suggestion)}>
            Use {current.suggestion}
          </button>
        )}
      </div>
      <span id={`${id}-status`} className="sr-only" aria-live="polite">
        {current?.available ? `${candidate} is available` : taken ? `${candidate} is taken` : ""}
      </span>
    </Field>
  );
}
