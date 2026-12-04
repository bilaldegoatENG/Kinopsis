import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { errorMessage } from "../../api/client";
import { therapistApi } from "../../api/services";
import { useApi } from "../../lib/useApi";
import { Field } from "../../components/ui";

/** Hand this patient over to another physiotherapist. The patient, their records and pending reviews move with them. */
export default function TransferPatient({ patient, isAdmin, onTransferred }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const colleagues = useApi(() => (open ? therapistApi.colleagues() : Promise.resolve([])), [open]);
  const [form, setForm] = useState({ therapistId: "", reason: "" });
  const [state, setState] = useState({ busy: false, error: null });

  if (!open) {
    return <button type="button" className="btn secondary" onClick={() => setOpen(true)}>Transfer patient</button>;
  }

  const options = (colleagues.data || []).filter((t) => t.id !== patient.therapistId);
  const target = options.find((t) => String(t.id) === form.therapistId);

  async function transfer(e) {
    e.preventDefault();
    if (!target) return setState({ busy: false, error: "Choose a physiotherapist." });
    if (!window.confirm(`Transfer ${patient.firstName} ${patient.lastName} to ${target.name}?${isAdmin ? "" : " You will no longer see this patient."}`)) return;
    setState({ busy: true, error: null });
    try {
      await therapistApi.transferPatient(patient.id, target.id, form.reason.trim() || null);
      if (isAdmin) {
        setOpen(false);
        setState({ busy: false, error: null });
        onTransferred?.();
      } else {
        navigate("/patients", { replace: true, state: { message: `${patient.firstName} ${patient.lastName} was transferred to ${target.name}.` } });
      }
    } catch (err) {
      setState({ busy: false, error: errorMessage(err) });
    }
  }

  return (
    <form className="card transfer-card" onSubmit={transfer} noValidate>
      <h2>Transfer to another physiotherapist</h2>
      <Field label="Physiotherapist" htmlFor="tr-to">
        <select id="tr-to" className="input" value={form.therapistId} onChange={(e) => setForm({ ...form, therapistId: e.target.value })}>
          <option value="">{colleagues.loading ? "Loading…" : "Choose…"}</option>
          {options.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </Field>
      <Field label="Reason (optional)" htmlFor="tr-reason">
        <input id="tr-reason" className="input" maxLength={500} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      </Field>
      {state.error && <div className="alert error mb-12">{state.error}</div>}
      <div className="row">
        <button type="submit" className="btn" disabled={state.busy || !form.therapistId}>{state.busy ? "Transferring…" : "Transfer"}</button>
        <button type="button" className="btn ghost" onClick={() => { setOpen(false); setState({ busy: false, error: null }); }}>Cancel</button>
      </div>
    </form>
  );
}
