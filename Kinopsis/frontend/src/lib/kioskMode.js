const KIOSK_KEY = "kinopsis.kiosk";

/** Kiosk mode is opt-in through the local splash URL and stays enabled for the browser session. */
export function isKioskMode() {
  try {
    if (new URLSearchParams(window.location.search).get("kiosk") === "1") {
      window.sessionStorage.setItem(KIOSK_KEY, "1");
      return true;
    }
    return window.sessionStorage.getItem(KIOSK_KEY) === "1";
  } catch {
    return new URLSearchParams(window.location.search).get("kiosk") === "1";
  }
}
