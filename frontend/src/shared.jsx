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
const optional = ["assignedTo", "preferences", "idNumber", "details", "comment", "policies"];
const passwordRule = "Use 8 or more characters with a capital letter, a small letter, a number and a symbol";
const strong = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
const today = () => new Date().toLocaleDateString("en-CA");

function check(n, label, value, v, newPassword) {
  const x = String(value ?? "").trim();
  if (!x) return optional.includes(n) || (n === "password" && newPassword === "optional") ? "" : `${label} is required`;
  if ((n === "name" || n === "guestName") && x.length < 2) return "Enter at least 2 letters";
  if (n === "phone" && (x.length < 10 || x.length > 15)) return "Phone number must be 10 to 15 digits";
  if (n === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)) return "Enter a valid email address";
  if (n === "password" && newPassword && !strong.test(x)) return passwordRule;
  if (n === "idNumber" && x.length < 5) return "Enter a valid CNIC or passport number";
  if ((n === "price" || n === "amount") && !(Number(x) > 0)) return "Enter an amount above 0";
  if (n === "rating" && !(x >= 1 && x <= 5)) return "Rating must be from 1 to 5";
  if (n === "taxRate" && !(x >= 0 && x <= 100)) return "Tax must be from 0 to 100";
  if (n === "from" && x < today()) return "Check-in date cannot be in the past";
  if (n === "to" && x < (v.from || today())) return "Check-out cannot be before check-in";
  return "";
}

// field: [name, label, type or list of options]
export function Form({ fields, initial = {}, onSave, button, newPassword, agree }) {
  const blank = Object.fromEntries(fields.map(([n, , t]) => [n, initial[n] ?? (Array.isArray(t) ? t[0]?.value ?? t[0] ?? "" : "")]));
  const [v, setV] = useState(blank);
  const [notes, setNotes] = useState({});
  const [tried, setTried] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const problem = (n, label) => check(n, label, v[n], v, newPassword);
  const submit = async (e) => {
    e.preventDefault();
    setTried(true);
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
          setV({ ...v, [n]: clean });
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

export const Table = ({ head, children }) => (
  <div className="scroll"><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
);

