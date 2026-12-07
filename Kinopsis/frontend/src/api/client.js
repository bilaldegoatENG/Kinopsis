import axios from "axios";
import { config } from "../config";
import { storage } from "../platform/storage";

// Centralized Axios instance: one place attaches the access token, refreshes it when it
// expires, and normalises errors. Pages never deal with tokens directly.
//
// Token storage: the short-lived access token lives only in memory. The refresh token lives
// for the browser or app session only (see sessionStore below), so a page reload keeps the
// user signed in but a restart asks for the password again. It is opaque, rotated on every
// use and revocable server-side.

const REFRESH_KEY = "physio.refreshToken";
const SAVED_ACCOUNTS_KEY = "physio.savedAccounts";
const MAX_SAVED_ACCOUNTS = 8;

// Sign-in lasts only while the app or browser stays open: the refresh token is held in
// sessionStorage, so after the browser is closed the user must type their password again.
// The device may remember WHICH accounts sign in here (name and username, never a password),
// so on a shared tablet each person picks their account and enters only the password.
function sessionStore() {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
let memoryRefreshToken = null;

// Older builds kept the refresh token (and one remembered email) across restarts; drop them.
storage.removeItem(REFRESH_KEY);
storage.removeItem("physio.remember");
storage.removeItem("physio.rememberedEmail");

/**
 * Accounts saved on this device, most recently used first: [{ username, firstName, lastName }].
 * Entries saved by older builds (keyed by email) are dropped: sign-in is by username now.
 */
export function getSavedAccounts() {
  try {
    const list = JSON.parse(storage.getItem(SAVED_ACCOUNTS_KEY) || "[]");
    return Array.isArray(list) ? list.filter((a) => a && typeof a.username === "string" && a.username) : [];
  } catch {
    return [];
  }
}

function writeSavedAccounts(list) {
  storage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(list.slice(0, MAX_SAVED_ACCOUNTS)));
}

export function saveAccount({ username, firstName, lastName }) {
  if (!username) return;
  const key = username.trim().toLowerCase();
  const rest = getSavedAccounts().filter((a) => a.username.toLowerCase() !== key);
  writeSavedAccounts([{ username: key, firstName: firstName || "", lastName: lastName || "" }, ...rest]);
}

export function removeSavedAccount(username) {
  const key = username.trim().toLowerCase();
  writeSavedAccounts(getSavedAccounts().filter((a) => a.username.toLowerCase() !== key));
}

const client = axios.create({
  baseURL: config.apiBaseUrl,
  // Render's free service can take a while to wake after inactivity; the kiosk's
  // same-origin proxy also waits for that cold start instead of failing immediately.
  timeout: 90000,
  headers: { "Content-Type": "application/json" },
});

let accessToken = null;
let refreshPromise = null;
const listeners = new Set();

export function onAuthChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(event) {
  for (const fn of listeners) fn(event);
}

export function setTokens({ token, refreshToken }) {
  accessToken = token || null;
  if (!refreshToken) return;
  const s = sessionStore();
  try {
    if (s) s.setItem(REFRESH_KEY, refreshToken);
    else memoryRefreshToken = refreshToken;
  } catch {
    memoryRefreshToken = refreshToken;
  }
}

export function clearTokens() {
  accessToken = null;
  memoryRefreshToken = null;
  try {
    sessionStore()?.removeItem(REFRESH_KEY);
  } catch {
    // ignore
  }
}

export function getRefreshToken() {
  let fromSession = null;
  try {
    fromSession = sessionStore()?.getItem(REFRESH_KEY) || null;
  } catch {
    fromSession = null;
  }
  return fromSession || memoryRefreshToken;
}

export function hasAccessToken() {
  return !!accessToken;
}

/** Exchanges the stored refresh token for a new token pair. Concurrent callers share one request. */
export function refreshSession() {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return Promise.reject(new Error("No refresh token"));
  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${config.apiBaseUrl}/auth/refresh`, { refreshToken }, { timeout: 15000 })
      .then(({ data }) => {
        setTokens(data);
        return data;
      })
      .catch((err) => {
        // Only a definitive rejection signs the user out; a network failure keeps the token.
        if (err.response && [400, 401, 403].includes(err.response.status)) {
          clearTokens();
          emit("signed-out");
        }
        throw err;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

client.interceptors.request.use((cfg) => {
  if (accessToken) cfg.headers.Authorization = `Bearer ${accessToken}`;
  return cfg;
});

client.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const isAuthCall = original?.url?.startsWith("/auth/");
    if (error.response?.status === 401 && original && !original._retried && !isAuthCall && getRefreshToken()) {
      original._retried = true;
      try {
        await refreshSession();
        original.headers.Authorization = `Bearer ${accessToken}`;
        return client(original);
      } catch {
        // fall through to the original 401
      }
    }
    if (error.response?.status === 401 && !isAuthCall) {
      accessToken = null;
      emit("signed-out");
    }
    // The account still has a temporary password: the app sends the user to choose their own.
    if (error.response?.status === 403 && error.response.data?.error === "PASSWORD_CHANGE_REQUIRED") {
      emit("password-change-required");
    }
    return Promise.reject(error);
  }
);

/** True when the request never got an HTTP response (offline, server down, CORS, timeout). */
export function isNetworkError(err) {
  return !!err && !err.response && (err.code === "ERR_NETWORK" || err.code === "ECONNABORTED" || err.message === "Network Error" || !!err.request);
}

/** Human-readable message for any API error. */
export function errorMessage(err, fallback = "Something went wrong. Please try again.") {
  if (isNetworkError(err)) return "Cannot reach the server. Check your connection and that the backend is running.";
  const data = err?.response?.data;
  if ([502, 503, 504].includes(err?.response?.status) && data?.error) return data.error;
  if ([502, 503, 504].includes(err?.response?.status)) return "The cloud service is waking up or temporarily unavailable. Check Wi-Fi and try again shortly.";
  if (data?.message) return data.message;
  if (err?.response?.status === 403) return "You do not have permission to do that.";
  if (err?.response?.status === 404) return "Not found.";
  return fallback;
}

/** Field-level validation errors returned by the backend ({ field: message }). */
export function fieldErrors(err) {
  return err?.response?.data?.fieldErrors || {};
}

export default client;
