export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Password rule shared with the backend (AuthDtos / UserDtos). Returns an error message or null. */
export function passwordError(pw) {
  if (pw.length < 8 || pw.length > 72) return "Password must be 8-72 characters";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Password must contain at least one letter and one number";
  return null;
}

/** Username rule shared with the backend (UsernameRules): 3-50 of a-z, 0-9 and . _ - between them. */
export const USERNAME_RE = /^[a-z0-9](?:[a-z0-9]|[._-](?=[a-z0-9]))*$/;

export function usernameError(raw) {
  const u = (raw || "").trim().toLowerCase();
  if (!u) return "Enter a username";
  if (u.length < 3 || u.length > 50 || !USERNAME_RE.test(u)) {
    return "Use 3-50 lowercase letters, numbers, and . _ - (not at the start or end, not two in a row)";
  }
  return null;
}

/**
 * Light check before submitting; the server does the real validation (per country, stored as
 * +<country><number>). Accepts digits with spaces, dashes, brackets and an optional leading +.
 */
export function phoneError(raw) {
  const p = (raw || "").trim();
  if (!p) return "Enter a phone number";
  if (!/^\+?[\d\s().-]{6,20}$/.test(p) || p.replace(/\D/g, "").length < 6) return "Enter a valid phone number";
  return null;
}

/** Optional phone: empty is fine, otherwise it must look like a number (the server checks it fully). */
export function optionalPhoneError(raw) {
  return (raw || "").trim() ? phoneError(raw) : null;
}

/** Required email: every account needs one for its sign-in details and password reset codes. */
export function emailError(raw) {
  const e = (raw || "").trim();
  if (!e) return "Enter an email address";
  return EMAIL_RE.test(e) ? null : "Enter a valid email address";
}

/** Optional email: empty is fine, otherwise it must look like an address. */
export function optionalEmailError(raw) {
  const e = (raw || "").trim();
  return e && !EMAIL_RE.test(e) ? "Enter a valid email address, or leave it empty" : null;
}
