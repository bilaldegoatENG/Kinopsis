import { useEffect, useRef, useState } from "react";
import { isKioskMode } from "../lib/kioskMode";

const editable = (target) => target instanceof HTMLElement && !target.matches(":disabled, [readonly]") &&
  (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && ["text", "email", "password", "search", "tel", "url", "number"].includes(target.type)));

function updateField(field, value, start, end, inputType, data) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, value);
  try { field.setSelectionRange?.(start, end); } catch { /* Number fields have no text selection. */ }
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data }));
}

export default function TouchKeyboard() {
  const [enabled] = useState(isKioskMode);
  const [field, setField] = useState(null);
  const [shift, setShift] = useState(false);
  const [symbols, setSymbols] = useState(false);
  const pointerUsed = useRef(false);

  useEffect(() => {
    if (!enabled) return undefined;
    const onFocus = (event) => {
      const target = editable(event.target) ? event.target : null;
      setField(target);
      if (target) window.setTimeout(() => {
        const height = document.querySelector(".touch-keyboard")?.getBoundingClientRect().height ?? 220;
        const visibleHeight = window.innerHeight - height;
        const rect = target.getBoundingClientRect();
        if (rect.bottom > visibleHeight || rect.top < 0) window.scrollBy({ top: rect.top - Math.max(8, (visibleHeight - rect.height) / 2), behavior: "smooth" });
      }, 80);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [enabled]);

  useEffect(() => {
    document.body.classList.toggle("touch-keyboard-open", Boolean(enabled && field));
    return () => document.body.classList.remove("touch-keyboard-open");
  }, [enabled, field]);

  if (!enabled || !field) return null;
  const insert = (text) => {
    if (!field.isConnected) return;
    const value = field.value ?? "";
    const start = field.selectionStart ?? value.length;
    const end = field.selectionEnd ?? start;
    const valueToInsert = shift ? text.toUpperCase() : text;
    updateField(field, value.slice(0, start) + valueToInsert + value.slice(end), start + valueToInsert.length, start + valueToInsert.length, "insertText", valueToInsert);
    field.focus({ preventScroll: true });
    setShift(false);
  };
  const press = (key) => {
    if (key === "shift") return setShift((value) => !value);
    if (key === "symbols") return setSymbols((value) => !value);
    if (key === "hide") { setField(null); field.blur(); return; }
    if (key === "backspace") {
      const value = field.value ?? "";
      let start = field.selectionStart ?? value.length;
      const end = field.selectionEnd ?? start;
      if (start === end && start > 0) start -= 1;
      updateField(field, value.slice(0, start) + value.slice(end), start, start, "deleteContentBackward", null);
      field.focus({ preventScroll: true });
      return;
    }
    if (key === "enter") return field instanceof HTMLTextAreaElement ? insert("\n") : field.form?.requestSubmit();
    insert(key === "space" ? " " : key);
  };
  const key = (value, label = shift && value.length === 1 ? value.toUpperCase() : value, className = "") => (
    <button className={`touch-key ${className}`} type="button" key={value} aria-label={value === "hide" ? "Hide keyboard" : value === "backspace" ? "Backspace" : label}
      onPointerDown={(event) => { event.preventDefault(); pointerUsed.current = true; press(value); }}
      onClick={() => { if (pointerUsed.current) pointerUsed.current = false; else press(value); }}>{label}</button>
  );

  return <section className="touch-keyboard" aria-label="On-screen keyboard" data-onscreen-keyboard>
    {symbols ? <>
      <div className="touch-keyboard-row">{[..."!@#$%^&*()"].map((v) => key(v))}{key("backspace", "⌫", "touch-key-wide")}</div>
      <div className="touch-keyboard-row touch-keyboard-inset">{[..."-_=+[]{}\\|"].map((v) => key(v))}</div>
      <div className="touch-keyboard-row touch-keyboard-inset-more">{[...";:'\"<>/?`~"].map((v) => key(v))}</div>
      <div className="touch-keyboard-row">{key("symbols", "ABC", "touch-key-wide")}{key("space", "Space", "touch-key-space")}{key("enter", "Enter", "touch-key-wide")}{key("hide", "Hide", "touch-key-wide touch-key-hide")}</div>
    </> : <>
      <div className="touch-keyboard-row">{[..."1234567890"].map((v) => key(v))}{key("backspace", "⌫", "touch-key-wide")}</div>
      <div className="touch-keyboard-row touch-keyboard-inset">{[..."qwertyuiop"].map((v) => key(v))}</div>
      <div className="touch-keyboard-row touch-keyboard-inset-more">{[..."asdfghjkl"].map((v) => key(v))}</div>
      <div className="touch-keyboard-row">{key("shift", shift ? "⇧ On" : "⇧", "touch-key-wide")}{[..."zxcvbnm"].map((v) => key(v))}{key("-", "-")}{key("_", "_")}</div>
      <div className="touch-keyboard-row">{key("symbols", "?123", "touch-key-wide")}{key("@", "@")}{key(".", ".")}{key("space", "Space", "touch-key-space")}{key("enter", "Enter", "touch-key-wide")}{key("hide", "Hide", "touch-key-wide touch-key-hide")}</div>
    </>}
  </section>;
}
