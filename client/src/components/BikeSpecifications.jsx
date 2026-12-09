import { useEffect, useId, useMemo, useState } from "react";
import { fetchBikeAttributes } from "../lib/api.js";
import { Card } from "./ui.jsx";

const SECTIONS = [
  ["details", "Bike details"],
  ["components", "Components"],
  ["geometry", "Geometry"]
];

export function bikeTypeKey(type) {
  const key = (type || "unknown").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (key === "hardtail") return "hardtail";
  if (key === "fullsus" || key === "fullsuspension") return "fullsuspension";
  if (key === "mountain" || key === "mountainbike" || key === "mtb") return "mountain";
  return key || "unknown";
}

export function bikeMatchesSpecificationType(bike, type) {
  const key = bikeTypeKey(bike.type);
  return type === "all" || (type === "mountain-group"
    ? ["hardtail", "fullsuspension", "mountain"].includes(key)
    : `type:${key}` === type);
}

export function summarizeSpecifications(bikes, results, definitions) {
  const summaries = [];
  for (const section of ["details", "components"]) {
    for (const field of definitions[section]) {
      if (section === "details" && !["brand", "frame_material", "wheel_size"].includes(field.id)) continue;
      const groups = new Map();
      for (const bike of bikes) {
        const value = results[bike.gid]?.data?.values?.[section]?.[field.id]?.trim();
        if (!value) continue;
        const maker = section === "components" ? /\b(shimano|sram)\b/i.exec(value)?.[1] : null;
        const label = maker ? (maker.toLowerCase() === "sram" ? "SRAM" : "Shimano") : value.replace(/\s+/g, " ");
        const key = label.toLowerCase();
        const group = groups.get(key) || { label, count: 0 };
        group.count += 1;
        groups.set(key, group);
      }
      if (groups.size > 1) {
        summaries.push({ section, id: field.id, label: field.label, groups: [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)) });
      }
    }
  }
  return summaries;
}

function BikeSpecificationsSummary({ bikes, results, definitions }) {
  const summaries = summarizeSpecifications(bikes, results, definitions);
  return <section className="bike-specifications-summary" aria-labelledby="bike-specifications-summary-heading">
    <h3 id="bike-specifications-summary-heading">At a glance</h3>
    <p className="hint">Counts use all {bikes.length} selected {bikes.length === 1 ? "bike" : "bikes"}; missing or unavailable values are not counted. Shimano and SRAM component models are grouped by manufacturer; other values are grouped as entered.</p>
    {summaries.length ? <div className="bike-specifications-summary-grid">
      {summaries.map(summary => <div className="bike-specifications-summary-item" key={`${summary.section}-${summary.id}`}>
        <h4>{summary.label} <span className="muted small">· {summary.section === "details" ? "Bike details" : "Components"}</span></h4>
        <ul>{summary.groups.map(group => <li key={group.label}><span>{group.label}</span><strong className="num">{group.count} of {bikes.length}</strong></li>)}</ul>
      </div>)}
    </div> : <p className="muted">No differing recorded values to summarize.</p>}
  </section>;
}

export function BikeSpecificationsTable({ bikes, results }) {
  const loaded = Object.values(results).map(result => result.data).filter(Boolean);
  const definitions = loaded[0]?.definitions;
  return <>
    {definitions && <BikeSpecificationsSummary bikes={bikes} results={results} definitions={definitions} />}
    <div className="table-wrap">
      <table className="data bike-specifications-table">
        <caption className="sr-only">Bike details, components and geometry by bike</caption>
        <thead><tr><th scope="col">Specification</th>{bikes.map(bike => (
          <th scope="col" key={bike.gid}>
            <a href={`#/garage/${encodeURIComponent(bike.gid)}`}>{bike.name}</a>
            <div className="muted small">{bike.type || "unknown"}{bike.isRetired ? " · Retired" : ""}</div>
          </th>
        ))}</tr></thead>
        {definitions && SECTIONS.map(([section, title]) => (
          <FragmentSection key={section} title={title} section={section} fields={definitions[section]} bikes={bikes} results={results} />
        ))}
      </table>
    </div>
  </>;
}

function FragmentSection({ title, section, fields, bikes, results }) {
  const [open, setOpen] = useState(true);
  const id = useId();
  return <>
    <tbody>
      <tr><th className="bike-specifications-section" scope="rowgroup" colSpan={bikes.length + 1}>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
          <span aria-hidden="true">{open ? "▾" : "▸"}</span> {title}
        </button>
      </th></tr>
    </tbody>
    <tbody id={id} hidden={!open}>
      {fields.map(field => <tr key={field.id}>
        <th scope="row">{field.label}</th>
        {bikes.map(bike => <td key={bike.gid}>{results[bike.gid]?.error ? "Unavailable" : results[bike.gid]?.data?.values?.[section]?.[field.id] || "—"}</td>)}
      </tr>)}
    </tbody>
  </>;
}

export default function BikeSpecifications({ bikes }) {
  const [type, setType] = useState("all");
  const [results, setResults] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const ids = JSON.stringify(bikes.map(bike => bike.gid));

  useEffect(() => {
    let active = true;
    setResults(null);
    Promise.all(JSON.parse(ids).map(async gid => {
      try {
        return [gid, { data: await fetchBikeAttributes(gid) }];
      } catch (error) {
        return [gid, { error: error.message || "Request failed" }];
      }
    })).then(entries => {
      if (active) setResults(Object.fromEntries(entries));
    });
    return () => { active = false; };
  }, [ids, attempt]);

  const types = useMemo(() => {
    const options = new Map();
    for (const bike of bikes) {
      const key = bikeTypeKey(bike.type);
      if (!options.has(key)) options.set(key, bike.type || "Unknown");
    }
    return [...options].sort((a, b) => a[1].localeCompare(b[1]));
  }, [bikes]);
  const activeType = type === "all" || type === "mountain-group" || types.some(([key]) => `type:${key}` === type) ? type : "all";
  const selected = bikes.filter(bike => bikeMatchesSpecificationType(bike, activeType));
  const errors = bikes.filter(bike => results?.[bike.gid]?.error);

  return <Card title="Bike specifications" id="bike-specifications" right={<label className="toolbar">Bike type
    <select value={activeType} onChange={event => setType(event.target.value)}>
      <option value="all">All</option>
      <option value="mountain-group">Mountain Bike (all)</option>
      {types.map(([key, label]) => <option key={key} value={`type:${key}`}>{label}</option>)}
    </select>
  </label>}>
    <p className="hint">Current and retired bikes in the global filters. Mountain Bike includes hardtails and full suspension. Edit specifications on each bike's detail page.</p>
    {errors.length > 0 && <p role="alert">Could not load specifications for {errors.map(bike => `${bike.name}: ${results[bike.gid].error}`).join("; ")}. <button type="button" className="btn sm" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>}
    {!results ? <p className="muted">Loading bike specifications…</p>
      : !selected.length ? <p className="muted">No bikes match this type.</p>
        : errors.length === bikes.length ? <p className="muted">Bike specifications are unavailable.</p>
          : <BikeSpecificationsTable bikes={selected} results={results} />}
  </Card>;
}
