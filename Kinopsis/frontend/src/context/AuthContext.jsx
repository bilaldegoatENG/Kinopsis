import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { clearTokens, errorMessage, fieldErrors, getRefreshToken, isNetworkError, onAuthChange, refreshSession, saveAccount, setTokens } from "../api/client";
import { authApi } from "../api/services";

const AuthContext = createContext(null);
const USER_KEY = "physio.user";

function cachedUser() {
  try {
    return JSON.parse(sessionStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

function cacheUser(user) {
  try {
    if (user) sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    else sessionStorage.removeItem(USER_KEY);
  } catch {
    // storage unavailable: nothing to cache
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // "restoring" until we know whether a stored refresh token still yields a session.
  const [status, setStatus] = useState(getRefreshToken() ? "restoring" : "ready");

  const applyAuth = useCallback((data) => {
    setTokens(data);
    setUser(data.user);
    cacheUser(data.user);
  }, []);

  // Restore the session after a reload using the stored refresh token.
  useEffect(() => {
    if (!getRefreshToken()) return;
    let cancelled = false;
    refreshSession()
      .then((data) => {
        if (!cancelled) applyAuth(data);
      })
      .catch((err) => {
        // Offline: keep showing the last known user so offline sessions remain possible.
        if (!cancelled && isNetworkError(err)) setUser(cachedUser());
      })
      .finally(() => {
        if (!cancelled) setStatus("ready");
      });
    return () => {
      cancelled = true;
    };
  }, [applyAuth]);

  useEffect(
    () =>
      onAuthChange((event) => {
        if (event === "signed-out") {
          setUser(null);
          cacheUser(null);
        }
        // The server says this account still has a temporary password (e.g. reset by an admin
        // while signed in): show the "choose your password" screen.
        if (event === "password-change-required") {
          setUser((u) => {
            const next = u ? { ...u, mustChangePassword: true } : u;
            cacheUser(next);
            return next;
          });
        }
      }),
    []
  );

  const login = useCallback(
    async (username, password, remember = true, kioskMode = false) => {
      try {
        const data = kioskMode
          ? await authApi.kioskLogin(username.trim(), password)
          : await authApi.login(username.trim(), password);
        applyAuth(data);
        // Remember who signs in on this device (never the password).
        if (remember) saveAccount(data.user);
        return { ok: true };
      } catch (err) {
        return { ok: false, message: errorMessage(err, "Login failed"), fieldErrors: fieldErrors(err) };
      }
    },
    [applyAuth]
  );

  const logout = useCallback(async () => {
    const refreshToken = getRefreshToken();
    clearTokens();
    setUser(null);
    cacheUser(null);
    if (refreshToken) {
      try {
        await authApi.logout(refreshToken); // revoke server-side; best effort
      } catch {
        // already signed out locally
      }
    }
  }, []);

  const updateUser = useCallback((patch) => {
    setUser((u) => {
      const next = u ? { ...u, ...patch } : u;
      cacheUser(next);
      return next;
    });
  }, []);

  // applyAuth is also used after a password change, which returns a fresh token pair
  // (every earlier session of the account is signed out by the server).
  const value = useMemo(() => ({ user, status, login, logout, updateUser, applyAuth }), [user, status, login, logout, updateUser, applyAuth]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
