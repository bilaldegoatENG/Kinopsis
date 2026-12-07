import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

// Centralised light/dark theme.
//   preference: "light" | "dark" | "system" (follow the OS), persisted in localStorage
//   theme:      the resolved "light" | "dark" actually shown
// The theme is applied as <html data-theme="…">; every colour in index.css is a token that
// switches on that attribute. index.html applies the same logic before first paint, so this
// key and the resolution rule must stay identical to the inline script there.
// localStorage (not platform/storage) on purpose: it is synchronous and available to that
// pre-paint script, in the browser and in the Capacitor WebView alike.

export const THEME_STORAGE_KEY = "physio.theme";
export const KIOSK_THEME_STORAGE_KEY = "kinopsis.kiosk.theme";
const PREFERENCES = ["light", "dark", "system"];
const THEME_COLOR = { light: "#0d7466", dark: "#0a1210" };

const ThemeContext = createContext(null);

function readPreference() {
  const kiosk = isKioskPage();
  try {
    const v = localStorage.getItem(kiosk ? KIOSK_THEME_STORAGE_KEY : THEME_STORAGE_KEY);
    if (PREFERENCES.includes(v)) return v;
    return kiosk ? "light" : "system";
  } catch {
    return kiosk ? "light" : "system";
  }
}

function isKioskPage() {
  try {
    return new URLSearchParams(window.location.search).get("kiosk") === "1" || window.sessionStorage.getItem("kinopsis.kiosk") === "1";
  } catch {
    return new URLSearchParams(window.location.search).get("kiosk") === "1";
  }
}

function systemTheme() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme, animate) {
  const root = document.documentElement;
  // Always sync the browser UI colour: index.html sets data-theme before paint but not this.
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
  if (root.getAttribute("data-theme") === theme) return;
  if (animate) {
    root.classList.add("theme-switching");
    window.setTimeout(() => root.classList.remove("theme-switching"), 300);
  }
  root.setAttribute("data-theme", theme);
}

export function ThemeProvider({ children }) {
  const [preference, setPreferenceState] = useState(readPreference);
  const [system, setSystem] = useState(systemTheme);
  const theme = preference === "system" ? system : preference;

  // Follow OS changes while the preference is "system".
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return undefined;
    const onChange = (e) => setSystem(e.matches ? "dark" : "light");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    applyTheme(theme, true);
  }, [theme]);

  // Keep several open tabs in sync.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === THEME_STORAGE_KEY || e.key === KIOSK_THEME_STORAGE_KEY) setPreferenceState(readPreference());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setPreference = useCallback((next) => {
    if (!PREFERENCES.includes(next)) return;
    setPreferenceState(next);
    try {
      localStorage.setItem(isKioskPage() ? KIOSK_THEME_STORAGE_KEY : THEME_STORAGE_KEY, next);
    } catch {
      // storage blocked (private mode): the choice still applies for this visit
    }
  }, []);

  const toggle = useCallback(() => setPreference(theme === "dark" ? "light" : "dark"), [theme, setPreference]);

  const value = useMemo(() => ({ theme, preference, setPreference, toggle }), [theme, preference, setPreference, toggle]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// eslint-disable-next-line react/only-export-components
export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}
