import { useEffect, useState } from "react";

export async function api(path, method = "GET", body) {
  const res = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + sessionStorage.token },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (res.status === 401 && !path.endsWith("login")) { sessionStorage.clear(); location.reload(); }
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

// field: [name, label, type or list of options]
export function Form({ fields, initial = {}, onSave, button }) {
  const blank = Object.fromEntries(fields.map(([n, , t]) => [n, initial[n] ?? (Array.isArray(t) ? t[0] : "")]));
  const [v, setV] = useState(blank);
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await onSave(v)) setV(blank); }}>
      {fields.map(([n, label, t = "text"]) => {
        const props = { value: v[n], onChange: (e) => setV({ ...v, [n]: e.target.value }) };
        return (
          <label key={n}>{label}
            {Array.isArray(t)
              ? <select {...props}>{t.map((o) => <option key={o.value ?? o} value={o.value ?? o}>{o.label ?? o}</option>)}</select>
              : <input type={t} {...props} />}
          </label>
        );
      })}
      <button>{button}</button>
    </form>
  );
}

export const Table = ({ head, children }) => (
  <div className="scroll"><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
);

