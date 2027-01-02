import { useEffect, useState } from "react";

export async function api(path, method = "GET", body) {
  let res, data;
  try {
    res = await fetch("/api/" + path, {
      method,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + sessionStorage.token },
      body: body && JSON.stringify(body),
    });
    data = await res.json();
  } catch {
    throw new Error("Cannot reach the server. Please try again in a moment.");
  }
  if (res.status === 401 && !path.endsWith("login")) { sessionStorage.clear(); sessionStorage.notice = data.message; location.reload(); }
  if (!res.ok) throw new Error(data.message);
  return data;
}

export function useData(path) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const load = () => api(path).then(setRows).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [path]);
  const run = async (fn) => {
    try { setError(""); await fn(); await load(); return true; }
    catch (e) { setError(e.message); return false; }
  };
  return { rows, error, run };
}

// characters blocked while typing
const letters = [/[^\p{L} .'-]/gu, "Only letters are allowed"];
const digits = [/\D/g, "Only numbers are allowed"];
const blocks = { name: letters, guestName: letters, phone: digits, number: digits, room_no: digits,
  idNumber: [/[^A-Za-z0-9-]/g, "Only letters, numbers and dashes are allowed"] };
// adds the CNIC dashes while typing; passports are upper-cased
const cnic = (s) => {
  if (!/^\d/.test(s)) return s.replace(/-/g, "").toUpperCase().slice(0, 9);
  const d = s.replace(/\D/g, "").slice(0, 13);
  return [d.slice(0, 5), d.slice(5, 12), d.slice(12)].filter(Boolean).join("-");
};
const optional = ["assignedTo", "preferences", "idNumber", "details", "comment", "policies"];
const passwordRule = "Use 8 or more characters with a capital letter, a small letter, a number and a symbol";
const strong = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
const today = () => new Date().toLocaleDateString("en-CA");

function check(n, label, value, v, newPassword) {
  const x = String(value ?? "").trim();
  if (!x) return optional.includes(n) || (n === "password" && newPassword === "optional") ? "" : `${label} is required`;
  if ((n === "name" || n === "guestName") && x.length < 2) return "Enter at least 2 letters";
  if (n === "phone" && !/^03\d{9}$/.test(x)) return "Phone number must look like 03001234567";
  if (n === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)) return "Enter a valid email address";
  if (n === "password" && newPassword && !strong.test(x)) return passwordRule;
  if (n === "idNumber" && !/^(\d{5}-\d{7}-\d|[A-Z]{2}\d{7})$/.test(x)) return "Enter CNIC as 12345-1234567-1 or passport as AB1234567";
  if (n === "preferences" && !/^[\p{L}\d ,.'-]{0,100}$/u.test(x)) return "Up to 100 letters, numbers, spaces, commas and full stops";
  if ((n === "price" || n === "amount") && !(Number(x) > 0)) return "Enter an amount above 0";
  if (n === "rating" && !(x >= 1 && x <= 5)) return "Rating must be from 1 to 5";
  if (n === "taxRate" && !(x >= 0 && x <= 100)) return "Tax must be from 0 to 100";
  if (n === "from" && x < today()) return "Check-in date cannot be in the past";
  if (n === "to" && x < (v.from || today())) return "Check-out cannot be before check-in";
  return "";
}

// field: [name, label, type or list of options]
export function Form({ fields, initial = {}, onSave, button, newPassword, agree, onChange }) {
  const blank = Object.fromEntries(fields.map(([n, , t]) => [n, initial[n] ?? (Array.isArray(t) ? t[0]?.value ?? t[0] ?? "" : "")]));
  const [v, setV] = useState(blank);
  const [notes, setNotes] = useState({});
  const [tried, setTried] = useState(false);
  const [agreed, setAgreed] = useState(false);
  useEffect(() => { onChange?.(v); }, [v.from, v.to]);
  const problem = (n, label) => check(n, label, v[n], v, newPassword);
  const submit = async (e) => {
    e.preventDefault();
    setTried(true);
    if (fields.some(([n, , t]) => Array.isArray(t) && n === "room" && v.room && !t.some((o) => o.value === v.room)))
      return setV({ ...v, room: "" });
    if (fields.some(([n, label]) => problem(n, label)) || (agree && !agreed)) return;
    if (await onSave(agree ? { ...v, consent: true } : v)) { setV(blank); setTried(false); }
  };
  return (
    <form noValidate onSubmit={submit}>
      {fields.map(([n, label, t = "text"]) => {
        const [blocked, message] = blocks[n === "room" && !Array.isArray(t) ? "room_no" : n] || [];
        const live = n === "password" && newPassword && v[n];
        const error = notes[n] || (tried || live ? problem(n, label) : "");
        const props = { value: v[n], "aria-invalid": !!error, onChange: (e) => {
          const typed = e.target.value;
          const clean = blocked ? typed.replace(blocked, "") : typed;
          setNotes({ ...notes, [n]: clean === typed ? "" : message });
          setV({ ...v, [n]: n === "idNumber" ? cnic(clean) : clean });
        } };
        return (
          <label key={n}>{label}
            {Array.isArray(t)
              ? <select {...props}>{t.map((o) => <option key={o.value ?? o} value={o.value ?? o}>{o.label ?? o}</option>)}</select>
              : <input type={t} {...props} />}
            {error && <small className="error" role="alert">{error}</small>}
          </label>
        );
      })}
      {agree && <label className="check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{agree}</span></label>}
      {agree && tried && !agreed && <small className="error" role="alert">Please tick the box to continue</small>}
      <button>{button}</button>
    </form>
  );
}

export function useFree(path, from, to = "") {
  const [rooms, setRooms] = useState([]);
  useEffect(() => {
    let live = true;
    setRooms([]);
    if (from) api(`${path}?from=${from}&to=${to}`).then((r) => live && setRooms(r)).catch(() => {});
    return () => { live = false; };
  }, [from, to]);
  return rooms;
}
export const freeOptions = (rooms, from) => [
  { value: "", label: !from ? "Choose the check-in date first" : rooms.length ? "Select" : "No rooms free for these dates" },
  ...rooms.map((r) => ({ value: r._id, label: `${r.number} ${r.type}, ${r.price} per night` })),
];

export const Table = ({ head, children }) => (
  <div className="scroll"><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
);

