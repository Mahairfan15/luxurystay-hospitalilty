import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { api, useData, Form, Table } from "./shared.jsx";
import { GuestPortal, GuestAuth } from "./guest.jsx";
import "./styles.css";

const roomStatus = ["available", "occupied", "cleaning", "maintenance"];
const pages = {
  rooms: [["number", "Room number"], ["type", "Type", ["Single", "Double", "Deluxe", "Suite"]], ["price", "Price per night", "number"], ["status", "Status", roomStatus]],
  guests: [["name", "Name"], ["phone", "Phone"], ["email", "Email", "email"], ["idNumber", "CNIC or passport"], ["preferences", "Preferences"]],
  tasks: [["room", "Room number"], ["type", "Type", ["cleaning", "maintenance", "room service", "wake-up call", "transport"]], ["details", "Details"], ["status", "Status", ["pending", "in progress", "done"]]],
  feedback: [["guestName", "Guest name"], ["rating", "Rating (1 to 5)", "number"], ["comment", "Comment"]],
  users: [["name", "Name"], ["email", "Email", "email"], ["password", "Password", "password"], ["role", "Role", ["receptionist", "manager", "housekeeping", "admin"]], ["active", "Active", ["yes", "no"]]],
};

function Crud({ path }) {
  const fields = pages[path];
  const { rows, error, run } = useData(path);
  const [edit, setEdit] = useState(null);
  const shown = fields.filter(([n]) => n !== "password");
  const save = async (v) => {
    const ok = await run(() => api(edit ? `${path}/${edit._id}` : path, edit ? "PUT" : "POST", v));
    if (ok) setEdit(null);
    return ok;
  };
  return (
    <>
      <Form key={edit?._id || "new"} fields={fields} initial={edit || {}} onSave={save} button={edit ? "Save changes" : "Add"} />
      {edit && <button onClick={() => setEdit(null)}>Stop editing</button>}
      <p className="error">{error}</p>
      <Table head={[...shown.map((f) => f[1]), ""]}>
        {rows.map((r) => (
          <tr key={r._id}>{shown.map(([n]) => <td key={n}>{r[n]}</td>)}<td><button onClick={() => setEdit(r)}>Edit</button></td></tr>
        ))}
      </Table>
    </>
  );
}

function Bookings() {
  const { rows, error, run } = useData("bookings");
  const guests = useData("guests").rows;
  const rooms = useData("rooms").rows;
  const [open, setOpen] = useState(null);
  const invoice = rows.find((b) => b._id === open);
  const options = (list, label) => [{ value: "", label: "Select" }, ...list.map((x) => ({ value: x._id, label: label(x) }))];
  const act = (b, action, body) => run(() => api(`bookings/${b._id}/${action}`, "POST", body));
  const date = (d) => d.slice(0, 10);
  if (invoice) return (
    <article>
      <h2>LuxuryStay invoice</h2>
      <p>{invoice.guest?.name}, room {invoice.room?.number}<br />{date(invoice.from)} to {date(invoice.to)}</p>
      <p>Room: {invoice.bill.nights} night(s) × {invoice.rate} = {invoice.bill.roomTotal}</p>
      {invoice.extras.map((e) => <p key={e._id}>{e.name}: {e.amount}</p>)}
      <p>Tax: {invoice.bill.tax}</p>
      <h3>Total: {invoice.bill.total}</h3>
      <button onClick={() => print()}>Print</button> <button onClick={() => setOpen(null)}>Back</button>
    </article>
  );
  return (
    <>
      <Form button="Reserve room" onSave={(v) => run(() => api("bookings", "POST", v))} fields={[
        ["guest", "Guest", options(guests, (g) => `${g.name} (${g.phone})`)],
        ["room", "Room", options(rooms, (r) => `${r.number} ${r.type}, ${r.price}`)],
        ["from", "Check-in date", "date"], ["to", "Check-out date", "date"],
      ]} />
      <p className="error">{error}</p>
      <Table head={["Guest", "Room", "From", "To", "Status", "Actions"]}>
        {rows.map((b) => (
          <tr key={b._id}>
            <td>{b.guest?.name}</td><td>{b.room?.number}</td><td>{date(b.from)}</td><td>{date(b.to)}</td><td>{b.status}</td>
            <td>
              {b.status === "reserved" && <><button onClick={() => act(b, "check-in")}>Check in</button> <button onClick={() => act(b, "cancel")}>Cancel</button></>}
              {b.status === "checked-in" && <>
                <Form button="Add charge" fields={[["name", "Service"], ["amount", "Amount", "number"]]} onSave={(v) => act(b, "extra", v)} />
                <button onClick={() => act(b, "check-out")}>Check out</button></>}
              {b.status === "checked-out" && <button onClick={() => setOpen(b._id)}>View invoice</button>}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

const titles = { admin: "Admin", manager: "Manager", receptionist: "Reception", housekeeping: "Housekeeping" };

async function stats(role) {
  if (role === "admin" || role === "manager") return api("report");
  const rooms = await api("rooms");
  const count = (list, test) => list.filter(test).length;
  if (role === "housekeeping") {
    const tasks = await api("tasks");
    return {
      "Rooms to clean": count(rooms, (r) => r.status === "cleaning"),
      "Rooms in maintenance": count(rooms, (r) => r.status === "maintenance"),
      "Pending tasks": count(tasks, (t) => t.status === "pending"),
      "Tasks in progress": count(tasks, (t) => t.status === "in progress"),
    };
  }
  const bookings = await api("bookings");
  const today = new Date().toLocaleDateString("en-CA");
  return {
    "Arrivals today": count(bookings, (b) => b.status === "reserved" && b.from.startsWith(today)),
    "Departures today": count(bookings, (b) => b.status === "checked-in" && b.to.startsWith(today)),
    "Guests checked in": count(bookings, (b) => b.status === "checked-in"),
    "Available rooms": count(rooms, (r) => r.status === "available"),
  };
}

function Dashboard({ role }) {
  const [data, setData] = useState({});
  const [error, setError] = useState("");
  useEffect(() => { stats(role).then(setData).catch((e) => setError(e.message)); }, [role]);
  return <><p className="error">{error}</p><dl>{Object.entries(data).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></>;
}

const menu = {
  admin: ["dashboard", "bookings", "rooms", "guests", "tasks", "feedback", "users"],
  manager: ["dashboard", "bookings", "rooms", "guests", "tasks", "feedback"],
  receptionist: ["dashboard", "bookings", "rooms", "guests", "tasks", "feedback"],
  housekeeping: ["dashboard", "tasks", "rooms"],
};

function App() {
  const [role, setRole] = useState(sessionStorage.role);
  const [page, setPage] = useState(menu[role]?.[0]);
  const [error, setError] = useState("");
  const guest = !location.pathname.startsWith("/staff");
  const login = async (v) => {
    try {
      const u = await api("login", "POST", v);
      Object.assign(sessionStorage, { token: u.token, role: u.role, name: u.name });
      setRole(u.role); setPage(menu[u.role][0]);
    } catch (e) { setError(e.message); }
  };
  if (role === "guest") return <GuestPortal />;
  if (!role) return (
    <div className="login">
      <div className="photo" role="img" aria-label="LuxuryStay hotel" />
      <main>
        <img src="/logo.svg" alt="" width="72" />
        <h1>Welcome to LuxuryStay</h1>
        <p>{guest ? "Guest sign in" : "Staff sign in"}</p>
        {guest ? <GuestAuth onLogin={() => setRole("guest")} /> : <>
        <Form fields={[["email", "Email", "email"], ["password", "Password", "password"]]} onSave={login} button="Log in" />
        <p className="error">{error}</p>
        </>}
      </main>
    </div>
  );
  return (
    <div className={role}>
      <nav>
        <strong><img src="/logo.svg" alt="" width="34" />LuxuryStay <span className="badge">{titles[role]}</span></strong>
        {menu[role].map((p) => <button key={p} aria-current={p === page ? "page" : undefined} onClick={() => setPage(p)}>{p}</button>)}
        <span className="who">{sessionStorage.name}</span>
        <button onClick={() => { sessionStorage.clear(); setRole(undefined); setError(""); }}>Log out</button>
      </nav>
      <main>
        <h1>{page === "dashboard" ? `${titles[role]} dashboard` : page}</h1>
        {page === "dashboard" ? <Dashboard role={role} /> : page === "bookings" ? <Bookings /> : <Crud key={page} path={page} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
