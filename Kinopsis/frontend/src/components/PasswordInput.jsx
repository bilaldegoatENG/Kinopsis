import { useState } from "react";

/**
 * Password box with a show/hide button inside it, so people can check what they typed.
 * Takes the same props as an <input>; `invalid` adds the red border.
 */
export default function PasswordInput({ invalid = false, className = "", ...props }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="password-input">
      <input {...props} type={shown ? "text" : "password"} className={`input ${invalid ? "invalid" : ""} ${className}`}
        autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button type="button" className="icon-btn password-toggle" onClick={() => setShown((s) => !s)}
        aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown} title={shown ? "Hide password" : "Show password"}>
        {shown ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 3l18 18" /><path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c5.5 0 9.5 5.5 10 7-.3.8-1.4 2.6-3.2 4.2M6.5 6.6C4.3 8 2.6 10.4 2 12c.5 1.5 4.5 7 10 7 1.8 0 3.4-.6 4.8-1.4" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12c.5-1.5 4.5-7 10-7s9.5 5.5 10 7c-.5 1.5-4.5 7-10 7S2.5 13.5 2 12z" /><circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </div>
  );
}
