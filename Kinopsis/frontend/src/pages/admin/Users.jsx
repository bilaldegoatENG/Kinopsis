import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { errorMessage, fieldErrors } from "../../api/client";
import { adminApi } from "../../api/services";
import { useAuth } from "../../context/AuthContext";
import { useApi } from "../../lib/useApi";
import { formatDate } from "../../lib/format";
import { ROLE_LABELS } from "../../lib/clinicalLabels";
import { emailError, optionalPhoneError, passwordError, usernameError } from "../../lib/validation";
import { EmptyState, ErrorState, Field, SkeletonList } from "../../components/ui";
import UsernameField from "../../components/UsernameField";
import { DeleteUserDialog, EditUserDialog, ResetPasswordDialog } from "./UserDialogs";

export default function Users() {
  const [params, setParams] = useSearchParams();
  const [filters, setFilters] = useState({ role: "", status: "", search: "" });
  const users = useApi(() => adminApi.users(filters), [filters.role, filters.status, filters.search]);
  const therapists = useApi(() => adminApi.users({ role: "THERAPIST", status: "ACTIVE" }), []);
  const permissions = useApi(() => adminApi.permissions(), []);
  const [message, setMessage] = useState(null);
  const [dialog, setDialog] = useState(null); // { kind: "edit" | "password" | "delete", user }
  const { user: me } = useAuth();
  const closeDialog = () => setDialog(null);
  const showCreate = params.get("add") === "1";

  async function run(action, success) {
    setMessage(null);
    try {
      await action();
      setMessage({ tone: "success", text: success });
      users.reload();
    } catch (err) {
      setMessage({ tone: "error", text: errorMessage(err) });
    }
  }

  async function changeRole(u, role) {
    if (role === u.role) return;
    let confirmHistory = false;
    if (u.role === "PATIENT") {
      // Double check before a patient with clinical records becomes staff: warn, then ask again.
      let records;
      try {
        records = await adminApi.clinicalRecords(u.id);
      } catch (err) {
        const outdated = err?.response?.status === 404;
        setMessage({ tone: "error", text: outdated
          ? "The server is running an older version of the app. Restart the server and try again."
          : errorMessage(err) });
        return users.reload();
      }
      const total = records.assessments + records.prescriptions + records.sessions;
      if (total > 0) {
        const warning = `Warning: ${u.firstName} ${u.lastName} has clinical records as a patient:\n`
          + `• ${records.assessments} assessment(s)\n• ${records.prescriptions} prescription(s)\n• ${records.sessions} exercise session(s)\n\n`
          + `If you make them ${ROLE_LABELS[role]}, they stop being a patient: they leave their physiotherapist's caseload and their program stops. `
          + "The records are kept but no longer followed up.\n\nContinue?";
        if (!window.confirm(warning)) return users.reload();
        if (!window.confirm(`Please confirm again: change ${u.firstName} ${u.lastName} from Patient to ${ROLE_LABELS[role]}?`)) return users.reload();
        confirmHistory = true;
      }
    }
    const reason = window.prompt(`Change ${u.firstName} ${u.lastName} from ${ROLE_LABELS[u.role]} to ${ROLE_LABELS[role]}?\nThey will be signed out on all devices.\n\nReason (optional):`, "");
    if (reason === null) return users.reload();
    run(() => adminApi.changeRole(u.id, role, reason || null, confirmHistory), `${u.firstName} is now ${ROLE_LABELS[role]}.`);
  }

  function toggleStatus(u) {
    const to = u.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
    const question = to === "DISABLED"
      ? `Deactivate ${u.firstName} ${u.lastName}? They are signed out at once and cannot sign in. Their records are kept.`
      : `Reactivate ${u.firstName} ${u.lastName}?`;
    if (!window.confirm(question)) return;
    run(() => adminApi.changeStatus(u.id, to, null), to === "DISABLED" ? "Account deactivated." : "Account reactivated.");
  }

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <p>Create and edit accounts, reset passwords, change roles and control access. Deactivating keeps records; deleting erases them.</p>
        </div>
        {!showCreate && <button type="button" className="btn" onClick={() => setParams({ add: "1" })}>Create user</button>}
      </div>
      <div className="stack">
        {showCreate && (
          <CreateUserForm therapists={therapists.data || []} onCancel={() => setParams({})}
            onCreated={(u) => { setParams({}); setMessage({ tone: "success", text: `Created ${ROLE_LABELS[u.role]} account for ${u.firstName} ${u.lastName} with username ${u.username}. ${u.welcomeEmailSent ? `Sign-in details were emailed to ${u.email}.` : "No email was sent: give them their username and temporary password yourself."} They will choose their own password when they first sign in.` }); users.reload(); }} />
        )}
        {message && <div className={`alert ${message.tone}`}>{message.text}</div>}
        <section className="card">
          <div className="filters">
            <input className="input" type="search" placeholder="Search name, username, phone, email or #ID" aria-label="Search users" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
            <label className="inline-field">Role
              <select className="input" value={filters.role} onChange={(e) => setFilters({ ...filters, role: e.target.value })}>
                <option value="">All roles</option>
                {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="inline-field">Status
              <select className="input" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
                <option value="">Any</option>
                <option value="ACTIVE">Active</option>
                <option value="DISABLED">Deactivated</option>
              </select>
            </label>
          </div>
          {users.loading && <SkeletonList />}
          {users.error && <ErrorState message={users.error} onRetry={users.reload} />}
          {users.data?.length === 0 && <EmptyState title="No users match" />}
          {users.data?.length > 0 && (
            <div className="table-wrap">
              <table className="table responsive">
                <thead><tr><th>Name</th><th>Username</th><th>Contact</th><th>Role</th><th>Therapist / patients</th><th>Status</th><th>Created</th><th /></tr></thead>
                <tbody>
                  {users.data.map((u) => {
                    const self = u.id === me?.id;
                    return (
                      <tr key={u.id}>
                        <td className="primary">{u.firstName} {u.lastName} <span className="muted small">#{u.id}</span>{self && <span className="badge ml-6">You</span>}</td>
                        <td data-label="Username">
                          {u.username}
                          {u.mustChangePassword && <span className="badge ml-6" title="Signs in with a temporary password and must choose their own">Temporary password</span>}
                        </td>
                        <td data-label="Contact">
                          {u.phone ? <span>{u.phone}</span> : <span className="badge warning">No phone</span>}
                          {u.phoneNeedsUpdate && <span className="badge warning ml-6" title="Saved before phone numbers were checked; please correct it">Check phone</span>}
                          {u.email && <div className="small muted">{u.email}</div>}
                        </td>
                        <td data-label="Role">
                          <select className="input" style={{ minHeight: 34, padding: "4px 8px" }} aria-label={`Role of ${u.firstName} ${u.lastName}`} value={u.role} disabled={self} onChange={(e) => changeRole(u, e.target.value)}>
                            {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                          </select>
                        </td>
                        <td data-label="Assignment">{u.role === "PATIENT" ? (u.therapistName ?? <span className="badge warning">Unassigned</span>) : u.role === "THERAPIST" ? `${u.patientCount} patient(s)` : "—"}</td>
                        <td data-label="Status"><span className={`badge ${u.status === "ACTIVE" ? "success" : "danger"}`}>{u.status === "ACTIVE" ? "Active" : "Deactivated"}</span></td>
                        <td data-label="Created">{formatDate(u.createdAt)}</td>
                        <td>
                          <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
                            <button type="button" className="btn sm ghost" onClick={() => setDialog({ kind: "edit", user: u })} aria-label={`Edit ${u.firstName} ${u.lastName}`}>Edit</button>
                            <button type="button" className="btn sm ghost" disabled={self} onClick={() => setDialog({ kind: "password", user: u })}
                              title={self ? "Change your own password in Profile" : undefined} aria-label={`Reset password of ${u.firstName} ${u.lastName}`}>Reset password</button>
                            <button type="button" className={`btn sm ${u.status === "ACTIVE" ? "ghost danger-text" : "secondary"}`} disabled={self} onClick={() => toggleStatus(u)}>
                              {u.status === "ACTIVE" ? "Deactivate" : "Reactivate"}
                            </button>
                            <button type="button" className="btn sm ghost danger-text" disabled={self} onClick={() => setDialog({ kind: "delete", user: u })}
                              aria-label={`Delete ${u.firstName} ${u.lastName} permanently`}>Delete</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {dialog?.kind === "edit" && (
          <EditUserDialog user={dialog.user} onClose={closeDialog}
            onSaved={(u, renamed) => { closeDialog(); setMessage({ tone: "success", text: `Saved ${u.firstName} ${u.lastName}.${renamed ? ` Their new username is ${u.username}; they have been signed out.` : ""}` }); users.reload(); }} />
        )}
        {dialog?.kind === "password" && (
          <ResetPasswordDialog user={dialog.user} onClose={closeDialog} onDone={() => users.reload()} />
        )}
        {dialog?.kind === "delete" && (
          <DeleteUserDialog user={dialog.user} onClose={closeDialog}
            onDeleted={() => { const u = dialog.user; closeDialog(); setMessage({ tone: "success", text: `${u.firstName} ${u.lastName}'s account and records were permanently deleted.` }); users.reload(); therapists.reload(); }} />
        )}
        <section className="card">
          <h2>Roles and permissions</h2>
          {permissions.data && (
            <div className="permission-grid">
              {permissions.data.map((r) => (
                <div key={r.role}>
                  <h3>{ROLE_LABELS[r.role]}</h3>
                  <p className="small muted">{r.description}</p>
                  <ul>{r.allowed.map((a) => <li key={a}>{a}</li>)}</ul>
                  {r.denied.length > 0 && <><p className="small" style={{ margin: "8px 0 4px", fontWeight: 600 }}>Never allowed</p><ul className="denied">{r.denied.map((a) => <li key={a}>{a}</li>)}</ul></>}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function CreateUserForm({ therapists, onCreated, onCancel }) {
  const [form, setForm] = useState({ firstName: "", lastName: "", username: "", phone: "", email: "", temporaryPassword: "", role: "PATIENT", therapistId: "", dateOfBirth: "" });
  const [state, setState] = useState({ busy: false, error: null, fields: {} });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    const fields = {};
    if (!form.firstName.trim()) fields.firstName = "Required";
    if (!form.lastName.trim()) fields.lastName = "Required";
    if (form.username.trim()) {
      const u = usernameError(form.username);
      if (u) fields.username = u;
    }
    const phone = optionalPhoneError(form.phone);
    if (phone) fields.phone = phone;
    const email = emailError(form.email);
    if (email) fields.email = email;
    const pw = passwordError(form.temporaryPassword);
    if (pw) fields.temporaryPassword = pw;
    if (form.role === "PATIENT" && !form.dateOfBirth) fields.dateOfBirth = "Date of birth is required for a patient";
    else if (form.role === "PATIENT" && form.dateOfBirth >= new Date().toISOString().slice(0, 10)) fields.dateOfBirth = "Date of birth must be in the past";
    if (Object.keys(fields).length) return setState({ busy: false, error: null, fields });
    setState({ busy: true, error: null, fields: {} });
    try {
      const isPatient = form.role === "PATIENT";
      const created = await adminApi.createUser({
        ...form,
        username: form.username.trim() || null,
        phone: form.phone.trim(),
        email: form.email.trim() || null,
        therapistId: isPatient && form.therapistId ? Number(form.therapistId) : null,
        dateOfBirth: isPatient ? form.dateOfBirth : null,
      });
      onCreated(created);
    } catch (err) {
      const f = fieldErrors(err);
      setState({ busy: false, error: Object.keys(f).length ? null : errorMessage(err), fields: f });
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate>
      <h2>Create user</h2>
      <div className="grid cols-3 row-tight">
        <Field label="First name" htmlFor="u-first" error={state.fields.firstName}><input id="u-first" className="input" value={form.firstName} onChange={set("firstName")} /></Field>
        <Field label="Last name" htmlFor="u-last" error={state.fields.lastName}><input id="u-last" className="input" value={form.lastName} onChange={set("lastName")} /></Field>
        <UsernameField id="u-user" value={form.username} onChange={(v) => setForm((f) => ({ ...f, username: v }))}
          firstName={form.firstName} lastName={form.lastName} suggest error={state.fields.username} />
        <Field label="Phone number (optional)" htmlFor="u-phone" error={state.fields.phone} help="Optional. Local numbers are read as Lebanese; add +country code otherwise.">
          <input id="u-phone" type="tel" className="input" autoComplete="off" value={form.phone} onChange={set("phone")} />
        </Field>
        <Field label="Email" htmlFor="u-email" error={state.fields.email} help="Required. Sign-in details and password reset codes are sent here.">
          <input id="u-email" type="email" className="input" autoComplete="off" value={form.email} onChange={set("email")} />
        </Field>
        <Field label="Temporary password" htmlFor="u-pw" error={state.fields.temporaryPassword} help="Share it securely; they must replace it when they first sign in."><input id="u-pw" type="text" className="input" autoComplete="new-password" value={form.temporaryPassword} onChange={set("temporaryPassword")} /></Field>
        <Field label="Role" htmlFor="u-role" error={state.fields.role}>
          <select id="u-role" className="input" value={form.role} onChange={set("role")}>
            {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        {form.role === "PATIENT" && (
          <Field label="Date of birth" htmlFor="u-dob" error={state.fields.dateOfBirth}>
            <input id="u-dob" type="date" className="input" value={form.dateOfBirth} onChange={set("dateOfBirth")} />
          </Field>
        )}
        {form.role === "PATIENT" && (
          <Field label="Physiotherapist" htmlFor="u-ther" help="Optional; can be assigned later.">
            <select id="u-ther" className="input" value={form.therapistId} onChange={set("therapistId")}>
              <option value="">Not assigned yet</option>
              {therapists.map((t) => <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>)}
            </select>
          </Field>
        )}
      </div>
      {state.error && <div className="alert error mb-12">{state.error}</div>}
      <div className="row">
        <button type="submit" className="btn" disabled={state.busy}>{state.busy ? "Creating…" : "Create account"}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
