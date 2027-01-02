import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState } from "react";
import { api, useData, useFree, freeOptions, Form, Table } from "./shared.jsx";
import { GuestPortal, GuestAuth } from "./guest.jsx";
import "./styles.css";

const roomStatus = ["available", "occupied", "cleaning", "maintenance"];
const pages = {
  rooms: [["number", "Room number"], ["type", "Type", ["Single", "Double", "Deluxe", "Suite"]], ["price", "Price per night", "number"], ["status", "Status", roomStatus]],
  guests: [["name", "Name"], ["phone", "Phone"], ["email", "Email", "email"], ["idNumber", "CNIC or passport"], ["preferences", "Preferences"], ["password", "Password for guest login", "password"]],
  tasks: [["room", "Room number"], ["type", "Type", ["cleaning", "maintenance", "room service", "wake-up call", "transport"]], ["details", "Details"], ["assignedTo", "Assigned to", []], ["status", "Status", ["pending", "in progress", "done"]]],
  feedback: [["guestName", "Guest name"], ["rating", "Rating (1 to 5)", "number"], ["comment", "Comment"]],
  users: [["name", "Name"], ["email", "Email", "email"], ["password", "Password", "password"], ["role", "Role", ["receptionist", "manager", "housekeeping", "maintenance", "admin"]], ["active", "Active", ["yes", "no"]]],
};

function Modal({ title, onClose, error, children }) {
  const box = useRef();
  useEffect(() => { if (!box.current.open) box.current.showModal(); }, []);
  return (
    <dialog ref={box} onClose={onClose}>
      <header><h2>{title}</h2><button onClick={onClose} aria-label="Close">✕</button></header>
      {children}
      <p className="error">{error}</p>
    </dialog>
  );
}

function Toolbar({ q, setQ, filter, setFilter, choices, suggestions, addLabel, onAdd }) {
  return (
    <div className="toolbar">
      <input type="search" list="hints" placeholder="Search…" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      <datalist id="hints">{[...new Set(suggestions.filter(Boolean))].map((x) => <option key={x} value={x} />)}</datalist>
      {choices && <select aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
        <option value="">All</option>{choices.map((c) => <option key={c}>{c}</option>)}
      </select>}
      {addLabel && <button className="add" onClick={onAdd}>+ {addLabel}</button>}
    </div>
  );
}

const names = { rooms: "room", guests: "guest", tasks: "task", feedback: "feedback", users: "staff member" };
const filterBy = { rooms: "status", tasks: "status", users: "role", feedback: "rating" };
const canDelete = { rooms: ["admin", "manager"], guests: ["admin", "manager", "receptionist"], tasks: ["admin", "manager", "receptionist"], feedback: ["admin", "manager"], users: ["admin"] };

function Crud({ path }) {
  const { rows, error, run } = useData(path);
  const staff = useData(path === "tasks" ? "staff" : "rooms").rows;
  const fields = pages[path].map((f) => f[0] !== "assignedTo" ? f :
    [f[0], f[1], [{ value: "", label: "Unassigned" }, ...staff.filter((u) => u.role === "housekeeping" || u.role === "maintenance").map((u) => ({ value: `${u.name} (${u.role})`, label: `${u.name} (${u.role})` }))]]);
  const [free, setFree] = useState({});
  useEffect(() => { if (path === "rooms") api("availability").then(setFree).catch(() => {}); }, [rows]);
  const [edit, setEdit] = useState(null); // null: closed, {}: new record
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");
  const role = sessionStorage.role;
  const worker = path === "tasks" && (role === "housekeeping" || role === "maintenance");
  const assigner = role === "manager" || role === "receptionist";
  const formFields = !edit || path !== "tasks" ? fields
    : role === "housekeeping" ? fields.filter(([n]) => n === "room" || n === "details")
    : fields.filter(([n]) => n !== "assignedTo" || assigner);
  const shown = fields.filter(([n]) => n !== "password");
  const key = filterBy[path];
  const visible = rows.filter((r) =>
    (!filter || String(r[key]) === filter) &&
    shown.some(([n]) => String(r[n] ?? "").toLowerCase().includes(q.toLowerCase())));
  const canWrite = path !== "rooms" || canDelete.rooms.includes(role);
  const save = async (v) => {
    const ok = await run(() => api(edit._id ? `${path}/${edit._id}` : path, edit._id ? "PUT" : "POST", v));
    if (ok) setEdit(null);
    return ok;
  };
  const remove = (r) => confirm("Delete this " + names[path] + "? This cannot be undone.") && run(() => api(`${path}/${r._id}`, "DELETE"));
  return (
    <>
      <Toolbar q={q} setQ={setQ} filter={filter} setFilter={setFilter}
        choices={key && (key === "rating" ? ["5", "4", "3", "2", "1"] : fields.find((f) => f[0] === key)[2])}
        suggestions={rows.map((r) => r[shown[0][0]])} addLabel={worker ? role === "housekeeping" && "Report a problem" : path !== "feedback" && "Add " + names[path]} onAdd={() => setEdit({})} />
      {!canWrite && <p>Use Edit to change a room’s status.</p>}
      <p className="error">{!edit && error}</p>
      <Table head={[...shown.map((f) => f[1]), ...(path === "rooms" ? ["Availability"] : []), "Actions"]}>
        {visible.map((r) => (
          <tr key={r._id}>{shown.map(([n]) => <td key={n}>{n === "assignedTo" ? r[n] || "Unassigned" : r[n]}</td>)}
            {path === "rooms" && <td>{free[r._id]}</td>}
            <td className="actions">{path !== "feedback" && !worker && <button onClick={() => setEdit(r)}>Edit</button>}
              {worker && r.status !== "done" && <button onClick={() => run(() => api("tasks/" + r._id, "PUT", { status: "done" }))}>Mark done</button>}
              {canDelete[path].includes(role) && <button className="danger" onClick={() => remove(r)}>Delete</button>}</td></tr>
        ))}
      </Table>
      {!visible.length && <p>Nothing to show.</p>}
      {edit && <Modal title={(edit._id ? "Edit " : "Add ") + names[path]} onClose={() => setEdit(null)} error={error}>
        <Form fields={formFields} initial={edit} onSave={save} button="Save" newPassword={path === "users" || path === "guests" ? (edit._id ? "optional" : "required") : undefined} />
      </Modal>}
    </>
  );
}

function Bookings() {
  const { rows, error, run } = useData("bookings");
  const guestList = useData("guests");
  const roomList = useData("rooms");
  const guests = guestList.rows;
  const rooms = roomList.rows;
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const [walkIn, setWalkIn] = useState(false);
  const [added, setAdded] = useState("");
  const [dates, setDates] = useState({});
  const day0 = new Date().toLocaleDateString("en-CA");
  const freeLater = useFree("free", dates.from, dates.to);
  const freeNow = useFree("free", walkIn ? day0 : "", dates.to);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");
  const visible = rows.filter((b) => (!filter || b.status === filter) &&
    `${b.guest?.name} ${b.room?.number}`.toLowerCase().includes(q.toLowerCase()));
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
      <Toolbar q={q} setQ={setQ} filter={filter} setFilter={setFilter} choices={["reserved", "checked-in", "checked-out", "cancelled"]}
        suggestions={rows.map((b) => b.guest?.name)} addLabel="New reservation" onAdd={() => setAdding(true)} />
      <button className="add walk" onClick={() => setWalkIn(true)}>Same-day walk-in</button>
      {walkIn && <Modal title="Same-day registration" onClose={() => setWalkIn(false)} error={error}>
        <Form button="Register and check in" newPassword="required" onChange={setDates} fields={[["name", "Guest name"], ["phone", "Phone"], ["idNumber", "CNIC or passport"],
          ["email", "Email", "email"], ["password", "Password for guest login", "password"], ["to", "Check-out date", "date"],
          ["room", "Available room", freeOptions(freeNow, day0)]]}
          onSave={async (v) => { const ok = await run(() => api("walk-in", "POST", v)); if (ok) { setWalkIn(false); guestList.run(() => {}); roomList.run(() => {}); } return ok; }} />
      </Modal>}
      {adding && <Modal title="New reservation" onClose={() => setAdding(false)} error={error}>
      <Form button="Reserve room" onChange={setDates} onSave={async (v) => { const ok = await run(() => api("bookings", "POST", v)); if (ok) setAdding(false); return ok; }} fields={[
        ["guest", "Guest", options(guests, (g) => `${g.name} (${g.phone})`)],
        ["from", "Check-in date", "date"], ["to", "Check-out date", "date"],
        ["room", "Room", freeOptions(freeLater, dates.from)],
      ]} />
      </Modal>}
      <p className="error">{!adding && !walkIn && error}</p>
      <Table head={["Guest", "Room", "From", "To", "Status", "Actions"]}>
        {visible.map((b) => (
          <tr key={b._id}>
            <td>{b.guest?.name}</td><td>{b.room?.number}</td><td>{date(b.from)}</td><td>{date(b.to)}</td><td>{b.status}</td>
            <td>
              {b.status === "reserved" && <><button onClick={() => act(b, "check-in")}>Check in</button> <button onClick={() => act(b, "cancel")}>Cancel</button></>}
              {b.status === "checked-in" && <>
                <Form button="Add charge" fields={[["name", "Service"], ["amount", "Amount", "number"]]} onSave={async (v) => { const ok = await act(b, "extra", v); setAdded(ok ? b._id : ""); return ok; }} />
                {added === b._id && <p role="status">✓ Charge added</p>}
                {b.extras.map((e) => <p key={e._id}>{e.name}: {e.amount}</p>)}
                <button onClick={() => act(b, "check-out")}>Check out</button></>}
              {b.status === "checked-out" && <button onClick={() => setOpen(b._id)}>View invoice</button>}
              {b.status === "cancelled" && <button className="danger" onClick={() => confirm("Delete this cancelled reservation?") && run(() => api("bookings/" + b._id, "DELETE"))}>Delete</button>}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

const titles = { maintenance: "Maintenance", admin: "Admin", manager: "Manager", receptionist: "Reception", housekeeping: "Housekeeping" };

async function stats(role) {
  if (role === "admin" || role === "manager") return api("report");
  const rooms = await api("rooms");
  const count = (list, test) => list.filter(test).length;
  if (role === "maintenance") {
    const tasks = await api("tasks");
    return {
      "Rooms in maintenance": count(rooms, (r) => r.status === "maintenance"),
      "Open repairs": count(tasks, (t) => t.status !== "done"),
      "Completed repairs": count(tasks, (t) => t.status === "done"),
    };
  }
  if (role === "housekeeping") {
    const tasks = await api("tasks");
    return {
      "Rooms I cleaned": new Set(tasks.filter((t) => t.type === "cleaning" && t.status === "done").map((t) => t.room)).size,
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

function Dashboard({ role, go }) {
  const [data, setData] = useState({});
  const [error, setError] = useState("");
  const rooms = useData("rooms").rows;
  useEffect(() => { stats(role).then(setData).catch((e) => setError(e.message)); }, [role]);
  return (
    <>
      <section className="hero">
        <div><h2>Welcome, {sessionStorage.name}</h2>
          <p>{new Date().toDateString()}</p>
          {menu[role].slice(1, 4).map((p) => <button key={p} onClick={() => go(p)}>Open {p}</button>)}
        </div>
        <img src="/hotel.svg" alt="" />
      </section>
      <p className="error">{error}</p>
      <dl>{Object.entries(data).map(([k, v], i) => <div key={k} style={{ animationDelay: i * 0.1 + "s" }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {role !== "housekeeping" && <section className="bars">
        <h2>Room status</h2>
        {roomStatus.map((st) => {
          const n = rooms.filter((r) => r.status === st).length;
          return <p key={st}><span>{st}</span><i><b style={{ width: (rooms.length ? (n / rooms.length) * 100 : 0) + "%" }} /></i>{n}</p>;
        })}
      </section>}
    </>
  );
}

function Rooms() {
  const { rows, error, run } = useData("inventory");
  const settings = useData("settings").rows;
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const [type, setType] = useState("");
  const [sort, setSort] = useState("number");
  const role = sessionStorage.role;
  const states = ["available", "occupied", "reserved", "cleaning", "maintenance"];
  const types = (settings.roomTypes || "").split(",").map((t) => t.trim()).filter(Boolean);
  const ordered = [...rows].sort((a, b) => sort === "latest" ? b._id.localeCompare(a._id) : a.number.localeCompare(b.number, undefined, { numeric: true }));
  const visible = ordered.filter((r) => (!state || r.state === state) && (!type || r.type === type) && `${r.number} ${r.type} ${r.guest}`.toLowerCase().includes(q.toLowerCase()));
  const manage = role === "admin" || role === "manager";
  const fields = edit && [
    ["number", "Room number"], ["type", "Type", types], ["price", "Price per night", "number"],
    ["status", "Status", edit.status === "occupied" ? ["occupied"] : ["available", "cleaning", "maintenance"]],
  ];
  const save = async (v) => {
    const ok = await run(() => api(edit._id ? "rooms/" + edit._id : "rooms", edit._id ? "PUT" : "POST", v));
    if (ok) setEdit(null);
    return ok;
  };
  return (
    <>
      <div className="counts">
        {["", ...states].map((s) => (
          <button key={s} className={s} aria-pressed={state === s} onClick={() => setState(s)}>
            <b>{rows.filter((r) => !s || r.state === s).length}</b>{s || "all rooms"}
          </button>
        ))}
      </div>
      <div className="toolbar">
        <input type="search" placeholder="Search room or guest…" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Room type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>{types.map((t) => <option key={t}>{t}</option>)}
        </select>
        <select aria-label="Sort rooms" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="number">Room number (ascending)</option><option value="latest">Latest added</option>
        </select>
        {manage && <button className="add" onClick={() => setEdit({})}>+ Add room</button>}
      </div>
      <p className="error">{!edit && error}</p>
      <div className="grid">
        {visible.map((r) => (
          <div key={r._id} className={"room " + r.state}>
            <b>{r.number}</b><span>{r.type}, {r.price}</span><em>{r.state}</em>
            {r.guest && <span>{r.guest}, out {r.until}</span>}
            <small>{r.availability}</small>
            <p>
              {manage && <button onClick={() => setEdit(r)}>Edit</button>}{" "}
              {role === "admin" && <button className="danger" onClick={() => confirm("Delete room " + r.number + "?") && run(() => api("rooms/" + r._id, "DELETE"))}>Delete</button>}
            </p>
          </div>
        ))}
      </div>
      {!visible.length && <p>No rooms match.</p>}
      {edit && <Modal title={edit._id ? "Edit room " + edit.number : "Add room"} onClose={() => setEdit(null)} error={error}>
        <Form fields={fields} initial={edit} onSave={save} button="Save" />
      </Modal>}
    </>
  );
}

function Settings() {
  const { rows, error, run } = useData("settings");
  const [done, setDone] = useState("");
  if (!rows._id) return <p className="error">{error}</p>;
  return (
    <>
      <Form button="Save settings" initial={rows} fields={[["taxRate", "Tax %", "number"], ["roomTypes", "Room types (separate with commas)"], ["policies", "Hotel policies"]]}
        onSave={async (v) => { const ok = await run(() => api("settings", "PUT", v)); setDone(ok ? "Settings saved." : ""); return false; }} />
      <p>{done}</p><p className="error">{error}</p>
    </>
  );
}

const menu = {
  maintenance: ["dashboard", "tasks", "rooms"],
  admin: ["dashboard", "reservations", "rooms", "guests", "tasks", "feedback", "users", "settings"],
  manager: ["dashboard", "reservations", "rooms", "guests", "tasks", "feedback"],
  receptionist: ["dashboard", "reservations", "rooms", "guests", "tasks", "feedback"],
  housekeeping: ["dashboard", "tasks", "rooms"],
};

function App() {
  const [role, setRole] = useState(sessionStorage.role);
  const [page, setPage] = useState(location.hash.slice(1) || menu[role]?.[0]);
  useEffect(() => {
    const go = () => setPage(location.hash.slice(1) || menu[sessionStorage.role]?.[0]);
    addEventListener("hashchange", go);
    return () => removeEventListener("hashchange", go);
  }, []);
  const [error, setError] = useState(() => sessionStorage.notice || "");
  const login = (u) => {
    sessionStorage.removeItem("notice");
    history.replaceState(null, "", "/");
    setRole(u.role); setPage(menu[u.role]?.[0]);
  };
  useEffect(() => {
    if (!role) return;
    history.pushState(null, "", location.href);
    const stay = () => { if (!location.hash) history.pushState(null, "", location.pathname); };
    addEventListener("popstate", stay);
    return () => removeEventListener("popstate", stay);
  }, [role]);
  if (role === "guest") return <GuestPortal />;
  if (!role) return (
    <div className="login">
      <div className="photo" role="img" aria-label="LuxuryStay hotel" />
      <main>
        <img src="/logo.svg" alt="" width="72" />
        <h1>Welcome to LuxuryStay</h1>
        <p>Sign in</p>
        <GuestAuth onLogin={login} />
      </main>
    </div>
  );
  return (
    <div className={"shell " + role}>
      <nav>
        <strong><img src="/logo.svg" alt="" width="34" />LuxuryStay <span className="badge">{titles[role]}</span></strong>
        {menu[role].map((p) => <button key={p} aria-current={p === page ? "page" : undefined} onClick={() => { location.hash = p; }}>{p}</button>)}
        <span className="who">{sessionStorage.name}</span>
        <button onClick={() => { sessionStorage.clear(); history.replaceState(null, "", location.pathname); setPage(undefined); setRole(undefined); setError(""); }}>Log out</button>
      </nav>
      <main>
        <h1>{page === "dashboard" ? `${titles[role]} dashboard` : page}</h1>
        {!menu[role].includes(page) ? <p className="error">Access denied. Your role does not have permission to view this page.</p>
          : page === "dashboard" ? <Dashboard role={role} go={(p) => { location.hash = p; }} /> : page === "reservations" ? <Bookings />
          : page === "rooms" ? <Rooms /> : page === "settings" ? <Settings /> : <Crud key={page} path={page} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
