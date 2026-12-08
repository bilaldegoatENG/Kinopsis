import { useEffect, useState } from "react";
import { isKioskMode } from "../lib/kioskMode";
import "./kiosk-device-settings.css";

async function deviceRequest(path, options) {
  const response = await fetch(path, { cache: "no-store", ...options });
  let body = {};
  try { body = await response.json(); } catch { /* Surface a useful response below. */ }
  if (!response.ok) throw new Error(body.error || `Device request failed (${response.status}).`);
  return body;
}

const OPEN_EVENT = "kinopsis:open-device-settings";

/** Opens the Wi-Fi/speaker dialog (used by the Device button in the app header). */
export function openDeviceSettings() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export const WifiIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 8a14 14 0 0 1 18 0M6.5 11.5a9 9 0 0 1 11 0M10 15a4 4 0 0 1 4 0M12 19h.01" /></svg>
);

export default function KioskDeviceSettings() {
  const kiosk = isKioskMode();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);
  const [tab, setTab] = useState("wifi");
  const [wifi, setWifi] = useState({ loading: false, status: null, networks: [], selected: null, password: "", error: "", info: "" });
  const [speaker, setSpeaker] = useState({ loading: false, status: null, devices: [], error: "", info: "" });
  const [sync, setSync] = useState(null);

  useEffect(() => {
    if (!open) return;
    setWifi((s) => ({ ...s, loading: true, error: "" }));
    setSpeaker((s) => ({ ...s, loading: true, error: "" }));
    Promise.all([
      deviceRequest("/device-api/wifi/status"),
      deviceRequest("/device-api/speaker/status"),
    ]).then(([network, audio]) => {
      setWifi((s) => ({ ...s, loading: false, status: network }));
      setSpeaker((s) => ({ ...s, loading: false, status: audio }));
    }).catch((error) => {
      setWifi((s) => ({ ...s, loading: false, error: error.message }));
      setSpeaker((s) => ({ ...s, loading: false, error: error.message }));
    });
  }, [open]);

  // Offline sign-in: how many patients this kiosk can sign in without internet, and uploads waiting.
  useEffect(() => {
    if (!open) return;
    deviceRequest("/device-api/sync/status").then(setSync).catch(() => setSync(null));
  }, [open]);

  if (!kiosk) return null;

  async function syncNow() {
    try {
      setSync(await deviceRequest("/device-api/sync/now", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }));
      setTimeout(() => deviceRequest("/device-api/sync/status").then(setSync).catch(() => {}), 8000);
    } catch {
      // the status line keeps showing the last known state
    }
  }

  function syncSummary() {
    if (!sync) return "Checking…";
    if (!sync.registered) return "Not set up yet: an administrator registers this kiosk once, then every patient can sign in here without internet.";
    const parts = [`${sync.patients} patient${sync.patients === 1 ? "" : "s"} can sign in offline`];
    parts.push(sync.lastSyncAt ? `last updated ${new Date(sync.lastSyncAt).toLocaleString()}` : "not updated yet");
    if (sync.pendingUploads) parts.push(`${sync.pendingUploads} session${sync.pendingUploads === 1 ? "" : "s"} waiting to upload`);
    return parts.join(" · ");
  }

  async function scanWifi() {
    setWifi((s) => ({ ...s, loading: true, error: "", info: "Scanning nearby Wi-Fi networks…" }));
    try {
      const result = await deviceRequest("/device-api/wifi/scan");
      setWifi((s) => ({ ...s, loading: false, networks: result.networks, info: result.networks.length ? "Choose a network to connect." : "No Wi-Fi networks were found." }));
    } catch (error) {
      setWifi((s) => ({ ...s, loading: false, error: error.message, info: "" }));
    }
  }

  async function connectWifi(event) {
    event.preventDefault();
    if (!wifi.selected) return;
    setWifi((s) => ({ ...s, loading: true, error: "", info: `Connecting to ${wifi.selected.ssid}…` }));
    try {
      const status = await deviceRequest("/device-api/wifi/connect", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ssid: wifi.selected.ssid, security: wifi.selected.security, password: wifi.password }),
      });
      setWifi((s) => ({ ...s, loading: false, status, selected: null, password: "", info: `Connected to ${status.ssid || "Wi-Fi"}. Internet: ${status.internet}.` }));
    } catch (error) {
      setWifi((s) => ({ ...s, loading: false, error: error.message, info: "" }));
    }
  }

  async function disconnectWifi() {
    setWifi((s) => ({ ...s, loading: true, error: "", info: "Disconnecting from Wi-Fi…" }));
    try {
      const status = await deviceRequest("/device-api/wifi/disconnect", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      setWifi((s) => ({ ...s, loading: false, status, selected: null, password: "", info: "Disconnected from Wi-Fi. Previously signed-in patients can continue sessions; they will queue for upload until the connection returns." }));
    } catch (error) {
      setWifi((s) => ({ ...s, loading: false, error: error.message, info: "" }));
    }
  }

  async function scanSpeaker() {
    setSpeaker((s) => ({ ...s, loading: true, error: "", info: "Scanning for the configured JBL Flip 5 model…" }));
    try {
      const result = await deviceRequest("/device-api/speaker/scan");
      setSpeaker((s) => ({ ...s, loading: false, devices: result.devices, info: result.assigned ? "A speaker is already assigned to this kiosk." : result.devices.length ? "Select the speaker to assign to this kiosk." : "No JBL Flip 5 was found. Put it in pairing mode and scan again." }));
    } catch (error) {
      setSpeaker((s) => ({ ...s, loading: false, error: error.message, info: "" }));
    }
  }

  async function assignSpeaker(id) {
    setSpeaker((s) => ({ ...s, loading: true, error: "", info: "Assigning this speaker to the kiosk…" }));
    try {
      const status = await deviceRequest("/device-api/speaker/assign", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
      });
      setSpeaker((s) => ({ ...s, status, loading: false, devices: [], info: `Assigned ${status.name}. This kiosk will use only this device ID.` }));
    } catch (error) {
      setSpeaker((s) => ({ ...s, loading: false, error: error.message, info: "" }));
    }
  }

  async function connectSpeaker() {
    setSpeaker((s) => ({ ...s, loading: true, error: "", info: "Connecting to the assigned speaker…" }));
    try {
      const status = await deviceRequest("/device-api/speaker/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      setSpeaker((s) => ({ ...s, status, loading: false, info: `Connected to ${status.name}.` }));
    } catch (error) {
      setSpeaker((s) => ({ ...s, loading: false, error: error.message, info: "" }));
    }
  }

  async function chooseOutput(output) {
    setSpeaker((s) => ({ ...s, loading: true, error: "", info: "Changing audio output…" }));
    try {
      const result = await deviceRequest("/device-api/audio/output", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ output }),
      });
      setSpeaker((s) => ({ ...s, loading: false, status: { ...s.status, audioOutput: result.output }, info: result.message }));
    } catch (error) {
      setSpeaker((s) => ({ ...s, loading: false, error: error.message, info: "" }));
    }
  }

  const secureWifi = wifi.selected && !["", "--", "Open"].includes(wifi.selected.security);

  return (
    <>
      {/* Floating button for pages without the app header (sign-in, password reset). Signed-in pages
          show the same button inside the header instead, so it never covers Log out. */}
      <button type="button" className="kiosk-device-trigger" onClick={() => setOpen(true)} aria-label="Device settings" title="Wi-Fi and speaker">
        <WifiIcon />
        <span>Device</span>
      </button>
      {open && <div className="device-modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
        <section className="device-modal" role="dialog" aria-modal="true" aria-labelledby="device-title">
          <div className="device-modal-head">
            <div><h2 id="device-title">Kiosk device settings</h2><p>Manage this UNO Q’s network and speaker.</p></div>
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close device settings">×</button>
          </div>
          <div className="device-tabs" role="tablist" aria-label="Device settings">
            <button type="button" role="tab" aria-selected={tab === "wifi"} className={tab === "wifi" ? "active" : ""} onClick={() => setTab("wifi")}>Wi-Fi</button>
            <button type="button" role="tab" aria-selected={tab === "speaker"} className={tab === "speaker" ? "active" : ""} onClick={() => setTab("speaker")}>Speaker</button>
          </div>
          {tab === "wifi" ? <div className="device-panel">
            <div className="device-status"><strong>{wifi.loading && !wifi.networks.length ? "Checking…" : wifi.status?.connected ? `Connected: ${wifi.status.ssid || "Wi-Fi"}` : "Not connected"}</strong><span>{wifi.status?.internet ? `Internet: ${wifi.status.internet}` : "Check the connection or choose a network."}</span></div>
            <div className="device-actions">
              <button type="button" className="btn secondary" disabled={wifi.loading} onClick={scanWifi}>{wifi.loading ? "Please wait…" : "Scan real Wi-Fi networks"}</button>
              {wifi.status?.connected && <button type="button" className="btn ghost" disabled={wifi.loading} onClick={disconnectWifi}>Disconnect Wi-Fi</button>}
              <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Continue offline</button>
            </div>
            <p className="device-message">Continue offline keeps Wi-Fi as it is and closes these settings. Patients can sign in and exercise without internet; their sessions upload when the kiosk reconnects. Password resets need the internet. Use Disconnect Wi-Fi to turn off this connection.</p>
            <div className="device-status">
              <strong>Offline sign-in</strong>
              <span>{syncSummary()}</span>
              {sync?.lastError && <span>{sync.lastError}</span>}
            </div>
            {sync?.registered && <div className="device-actions"><button type="button" className="btn ghost" onClick={syncNow}>Update patients now</button></div>}
            {wifi.error && <div className="alert error" role="alert">{wifi.error}</div>}
            {wifi.info && <p className="device-message" role="status">{wifi.info}</p>}
            {wifi.networks.length > 0 && <div className="device-network-list" aria-label="Available Wi-Fi networks">
              {wifi.networks.map((network) => <button type="button" className={`device-network ${wifi.selected?.ssid === network.ssid ? "selected" : ""}`} key={network.ssid} onClick={() => setWifi((s) => ({ ...s, selected: network, password: "", error: "", info: "" }))}>
                <span><strong>{network.ssid}</strong><small>{network.security} · signal {network.signal}%</small></span><span aria-hidden="true">{wifi.selected?.ssid === network.ssid ? "✓" : "›"}</span>
              </button>)}
            </div>}
            {wifi.selected && <form className="device-connect-form" onSubmit={connectWifi}>
              <h3>Connect to {wifi.selected.ssid}</h3>
              {secureWifi && <label className="device-field">Wi-Fi password<input className="input" type="password" inputMode="none" autoComplete="off" value={wifi.password} onChange={(event) => setWifi((s) => ({ ...s, password: event.target.value }))} /></label>}
              <button type="submit" className="btn block lg" disabled={wifi.loading || (secureWifi && !wifi.password)}>{wifi.loading ? "Connecting…" : "Connect"}</button>
            </form>}
          </div> : <div className="device-panel">
            <div className="device-status"><strong>{speaker.status?.configured ? `${speaker.status.name} · ${speaker.status.connected ? "connected" : "not connected"}` : "No speaker assigned yet"}</strong><span>{speaker.status?.configured ? `Assigned device ID: ${speaker.status.id}` : "Only JBL Flip 5 devices can be assigned to this kiosk."}</span></div>
            {!speaker.status?.configured ? <button type="button" className="btn secondary" disabled={speaker.loading} onClick={scanSpeaker}>{speaker.loading ? "Scanning…" : "Scan for JBL Flip 5"}</button> : <button type="button" className="btn secondary" disabled={speaker.loading} onClick={connectSpeaker}>{speaker.loading ? "Connecting…" : "Connect assigned speaker"}</button>}
            {speaker.error && <div className="alert error" role="alert">{speaker.error}</div>}
            {speaker.info && <p className="device-message" role="status">{speaker.info}</p>}
            {speaker.devices.map((device) => <button type="button" className="device-network" key={device.id} disabled={speaker.loading} onClick={() => assignSpeaker(device.id)}><span><strong>{device.name}</strong><small>Bluetooth ID {device.id}</small></span><span>Assign</span></button>)}
            <div className="device-output" aria-label="Speaker output mode">
              <p>Audio output</p>
              {[{ id: "auto", label: "Automatic" }, { id: "bluetooth", label: "Assigned Bluetooth speaker" }, { id: "usb", label: "USB audio" }].map((option) => <button type="button" key={option.id} className={`btn sm ${(speaker.status?.audioOutput || "auto") === option.id ? "" : "secondary"}`} aria-pressed={(speaker.status?.audioOutput || "auto") === option.id} disabled={speaker.loading} onClick={() => chooseOutput(option.id)}>{option.label}</button>)}
            </div>
          </div>}
        </section>
      </div>}
    </>
  );
}
