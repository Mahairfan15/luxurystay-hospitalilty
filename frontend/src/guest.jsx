import { useState } from "react";
import { api, useData, Form, Table } from "./shared.jsx";

export function GuestAuth({ onLogin }) {
  const [isNew, setNew] = useState(false);
  const [error, setError] = useState(() => sessionStorage.notice || "");
  const [done, setDone] = useState("");
  const send = async (v) => {
    try {
      if (isNew) {
        await api("guest/signup", "POST", v);
        sessionStorage.removeItem("notice");
        setError(""); setNew(false); setDone("Account created. Please log in.");
        return true;
      }
      const u = await api("guest/login", "POST", v);
      Object.assign(sessionStorage, { token: u.token, role: u.role, name: u.name });
      onLogin();
    } catch (e) { setError(e.message); }
  };
  const login = [["email", "Email", "email"], ["password", "Password", "password"]];
  return (
    <>
      <Form key={String(isNew)} fields={isNew ? [["name", "Full name"], ["phone", "Phone"], ...login] : login}
        onSave={send} newPassword={isNew ? "required" : undefined}
        agree={isNew ? "I agree that LuxuryStay may store my details to manage my stay." : undefined} button={isNew ? "Create account" : "Log in"} />
      {done && <p role="status">{done}</p>}
      <p className="error">{error}</p>
      <button onClick={() => { setNew(!isNew); setError(""); setDone(""); }}>{isNew ? "I already have an account" : "Create a guest account"}</button>
    </>
  );
}

const day = (d) => d.slice(0, 10);

function Stays() {
  const { rows, error, run } = useData("guest/bookings");
  const rooms = useData("guest/rooms").rows;
  const options = [{ value: "", label: "Select" }, ...rooms.map((r) => ({ value: r._id, label: `${r.type}, room ${r.number}, ${r.price} per night. ${r.availability}` }))];
  return (
    <>
      <h2>Same-day walk-in</h2>
      <p>Arriving today? Pick a room that is free now, then check in at reception.</p>
      <Form button="Book for today" fields={[["room", "Room free now", [{ value: "", label: "Select" }, ...options.slice(1).filter((o) => o.label.endsWith("Available now"))]], ["to", "Check-out date", "date"]]}
        onSave={(v) => run(() => api("guest/bookings", "POST", { ...v, from: new Date().toLocaleDateString("en-CA") }))} />
      <h2>Book for later</h2>
      <Form button="Book room" fields={[["room", "Room", options], ["from", "Check-in date", "date"], ["to", "Check-out date", "date"]]}
        onSave={(v) => run(() => api("guest/bookings", "POST", v))} />
      <p className="error">{error}</p>
      <h2>My bookings</h2>
      <Table head={["Confirmation no.", "Room", "From", "To", "Status", "Bill"]}>
        {rows.map((b) => (
          <tr key={b._id}>
            <td>{b._id.slice(-6).toUpperCase()}</td><td>{b.room?.number} {b.room?.type}</td><td>{day(b.from)}</td><td>{day(b.to)}</td><td>{b.status}</td>
            <td>
              {b.status === "reserved" && <button onClick={() => run(() => api(`guest/bookings/${b._id}/cancel`, "POST"))}>Cancel</button>}
              {b.status === "checked-out" && <details><summary>Total {b.bill.total}</summary>
                Room: {b.bill.roomTotal}<br />{b.extras.map((e) => <span key={e._id}>{e.name}: {e.amount}<br /></span>)}Tax: {b.bill.tax}</details>}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function Services() {
  const { rows, error, run } = useData("guest/requests");
  const [sent, setSent] = useState("");
  const [problem, setProblem] = useState("");
  return (
    <>
      <h2>Request a service</h2>
      <Form button="Send request" fields={[["type", "Service", ["room service", "wake-up call", "transport", "maintenance"]], ["details", "Details"]]}
        onSave={(v) => run(() => api("guest/requests", "POST", v))} />
      <p className="error">{error}</p>
      <Table head={["Service", "Details", "Status"]}>
        {rows.map((t) => <tr key={t._id}><td>{t.type}</td><td>{t.details}</td><td>{t.status}</td></tr>)}
      </Table>
      <h2>Rate your stay</h2>
      <Form button="Send feedback" fields={[["rating", "Rating (1 to 5)", ["5", "4", "3", "2", "1"]], ["comment", "Comment"]]}
        onSave={async (v) => {
          try { await api("guest/feedback", "POST", v); setProblem(""); setSent("Thank you for your feedback."); return true; }
          catch (e) { setSent(""); setProblem(e.message); return false; }
        }} />
      <p>{sent}</p><p className="error">{problem}</p>
    </>
  );
}

export function GuestPortal() {
  const [page, setPage] = useState("my stay");
  return (
    <div className="shell guest">
      <nav>
        <strong><img src="/logo.svg" alt="" width="34" />LuxuryStay <span className="badge">Guest</span></strong>
        {["my stay", "services"].map((p) => <button key={p} aria-current={p === page ? "page" : undefined} onClick={() => setPage(p)}>{p}</button>)}
        <span className="who">{sessionStorage.name}</span>
        <button onClick={() => { sessionStorage.clear(); location.reload(); }}>Log out</button>
      </nav>
      <main>{page === "my stay" ? <Stays /> : <Services />}</main>
    </div>
  );
}
