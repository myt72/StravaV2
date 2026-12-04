import { useMemo, useState } from "react";
import { useUnits } from "../context/Units.jsx";
import { buildBikeMilestoneHistory, formatMilestoneTime, rankBikeMilestones } from "../lib/bikeMilestones.js";
import { comma, formatDate } from "../lib/format.js";
import { Card } from "./ui.jsx";
import "../styles/bike-milestones.css";

export default function BikeMilestones({ activities, gearName }) {
  const units = useUnits();
  const [metric, setMetric] = useState("distance");
  const [targets, setTargets] = useState({});
  const history = useMemo(() => buildBikeMilestoneHistory(activities), [activities]);
  const bikes = useMemo(() => history.bikes.map(bike => {
    const convert = totals => ({ distance: units.distance(totals.distance), elevation: units.elevation(totals.elevation), count: totals.count });
    return { ...bike, name: gearName(bike.gid), totals: convert(bike.totals), points: bike.points.map(point => ({ ...point, totals: convert(point.totals) })) };
  }), [history, units, gearName]);
  const definitions = [
    { key: "distance", label: `Distance (${units.distUnit})` },
    { key: "elevation", label: `Elevation (${units.elevUnit})` },
    { key: "count", label: "Activities" }
  ];
  const maxes = Object.fromEntries(definitions.map(({ key }) => [key, bikes.reduce((max, bike) => Math.max(max, bike.totals[key]), 0)]));
  const defaults = Object.fromEntries(definitions.map(({ key }) => [key, maxes[key] ? (key === "count" ? Math.max(1, Math.floor(maxes[key] / 2)) : Math.max(Number((maxes[key] / 2).toPrecision(3)), Number.MIN_VALUE)) : 0]));
  const values = Object.fromEntries(definitions.map(({ key }) => [key, targets[key] ?? String(defaults[key])]));
  const target = Number(values[metric]);
  const valid = values[metric].trim() !== "" && Number.isFinite(target) && target > 0 && (metric !== "count" || Number.isInteger(target));
  const rows = valid ? rankBikeMilestones(bikes, metric, target) : [];
  const reached = rows.filter(row => row.days !== null);
  const pending = rows.filter(row => row.days === null);
  const longestDays = reached.reduce((max, row) => Math.max(max, row.days), 0);
  const fmt = value => metric === "distance" ? units.fmtDistanceValue(value, 1) : metric === "elevation" ? units.fmtElevationValue(value, 0) : `${comma(value)} ${value === 1 ? "activity" : "activities"}`;
  const update = (key, value) => { setTargets(previous => ({ ...previous, [key]: value })); setMetric(key); };

  return <Card title="Bike milestone race">
    <p className="hint">Compare all recorded activities on each bike, independently of global filters. Time runs from the first recorded activity to the activity that reached the target, including inactive days.</p>
    {!bikes.length ? <p className="muted">No dated bike activities are available.</p> : <>
      <div className="bike-milestone-controls">
        {definitions.map(({ key, label }) => <div key={key} className="bike-milestone-control">
          <button type="button" className="btn sm" aria-pressed={metric === key} onClick={() => setMetric(key)}>{label}</button>
          <input type="range" min="0" max={maxes[key] || 1} step={key === "count" ? "1" : "any"} value={Math.min(maxes[key] || 1, Math.max(0, Number(values[key]) || 0))}
            aria-label={`${label} milestone slider`} disabled={!maxes[key]} onChange={event => update(key, event.target.value)} />
          <label className="small">Target <input type="number" min="0" step={key === "count" ? "1" : "any"} value={values[key]}
            aria-label={`${label} milestone target`} onFocus={() => setMetric(key)} onChange={event => update(key, event.target.value)} /></label>
        </div>)}
      </div>
      <div className="toolbar">
        <label>Use a bike’s {definitions.find(item => item.key === metric).label.toLowerCase()} total
          <select aria-label="Use bike total as milestone" value="" onChange={event => {
            const bike = bikes.find(item => String(item.gid) === event.target.value);
            if (bike) update(metric, String(bike.totals[metric]));
          }}>
            <option value="">Choose a bike</option>
            {bikes.filter(bike => bike.totals[metric] > 0).sort((a, b) => b.totals[metric] - a.totals[metric]).map(bike => <option key={bike.gid} value={bike.gid}>{bike.name} · {fmt(bike.totals[metric])}</option>)}
          </select>
        </label>
      </div>
      <p className="hint">Bike totals in the menu are rounded for display; choosing one uses its exact recorded total.</p>
      {!valid ? <p className="notice" role="status">Enter a positive {metric === "count" ? "whole number of activities" : "milestone"}.</p> : <>
        <p className="hint" aria-live="polite">{comma(reached.length)} of {comma(bikes.length)} bikes reached {fmt(target)}. Shorter bars are faster; ties are ordered by the date reached.</p>
        {reached.length ? <div className="table-wrap">
          <table className="data bike-milestone-table">
            <caption className="sr-only">Bikes ranked by time to milestone</caption>
            <thead><tr><th scope="col">Bike</th><th scope="col">Time to milestone</th><th scope="col">Behind fastest</th><th scope="col">Activities</th><th scope="col">First activity</th><th scope="col">Reached</th><th scope="col">Comparison</th></tr></thead>
            <tbody>{reached.map(row => <tr key={row.gid}>
              <th scope="row">{row.name}</th>
              <td className="num">{formatMilestoneTime(row.first, row.reached)} {row.days >= 28 && <span className="muted small">({comma(row.days)} days)</span>}</td>
              <td className="num">{row.days === reached[0].days ? "—" : `${comma(row.days - reached[0].days)} days`}</td><td className="num">{comma(row.activitiesToReach)}</td>
              <td>{formatDate(row.first)}</td><td>{formatDate(row.reached)}</td>
              <td><div className="bar-track" role="img" aria-label={`${row.name}: ${comma(row.days)} days`}><div className="bar-fill" style={{ width: `${longestDays ? Math.max(1, row.days / longestDays * 100) : 1}%` }} /></div></td>
            </tr>)}</tbody>
          </table>
        </div> : <p className="muted">No bikes have reached this milestone.</p>}
        {pending.length > 0 && <details className="bike-milestone-pending">
          <summary>{comma(pending.length)} {pending.length === 1 ? "bike has" : "bikes have"} not reached this milestone</summary>
          <ul>{pending.map(row => <li key={row.gid}>{row.name}: {fmt(row.totals[metric])} ({Math.min(100, row.totals[metric] / target * 100).toFixed(1)}%)</li>)}</ul>
        </details>}
      </>}
    </>}
    <p className="hint">{history.undated > 0 && <>{comma(history.undated)} bike {history.undated === 1 ? "activity has" : "activities have"} no valid date and cannot be included. </>}Missing distance or elevation is counted as zero. Targets are reached on an activity date, not interpolated within a ride.</p>
  </Card>;
}
