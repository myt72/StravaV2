import { useEffect, useState } from "react";
import { fetchBikeAttributes, saveBikeAttributes } from "../lib/api.js";
import { Card } from "./ui.jsx";

export function useBikeAttributes(gid) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    fetchBikeAttributes(gid).then(result => {
      if (active) setData(result);
    }).catch(err => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, [gid, attempt]);
  const save = async (section, values) => {
    const saved = await saveBikeAttributes(gid, section, values);
    setData(current => ({ ...current, values: { ...current.values, [section]: saved } }));
  };
  return { data, error, save, retry: () => setAttempt(n => n + 1) };
}

export function BikeAttributePanel({ title, section, attributes }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const fields = attributes.data?.definitions[section] || [];
  const values = attributes.data?.values[section] || {};
  const edit = () => {
    setDraft(Object.fromEntries(fields.map(field => [field.id, values[field.id] || ""])));
    setError("");
    setEditing(true);
  };
  const submit = async event => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await attributes.save(section, draft);
      setEditing(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card title={title} right={attributes.data && !editing && <button type="button" className="btn sm" onClick={edit}>Edit</button>}>
      {attributes.error ? <p role="alert">{attributes.error} <button type="button" className="btn sm" onClick={attributes.retry}>Retry</button></p>
        : !attributes.data ? <p className="muted">Loading bike attributes…</p>
          : editing ? (
            <form onSubmit={submit}>
              <div className="bike-attributes">
                {fields.map(field => <label key={field.id}>{field.label}
                  <input type="text" maxLength={500} value={draft[field.id] || ""} onChange={event => setDraft(current => ({ ...current, [field.id]: event.target.value }))} />
                </label>)}
              </div>
              {error && <p role="alert">{error}</p>}
              <div className="bike-attribute-actions">
                <button type="submit" className="btn sm primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
                <button type="button" className="btn sm" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
              </div>
            </form>
          ) : fields.length ? (
            <dl className="bike-attributes">
              {fields.map(field => <div key={field.id}><dt>{field.label}</dt><dd>{values[field.id] || "—"}</dd></div>)}
            </dl>
          ) : <p className="muted">No fields defined.</p>}
    </Card>
  );
}
