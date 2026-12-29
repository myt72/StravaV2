import { useMemo, useState } from "react";
import { useAppData } from "../context/AppData.jsx";
import { summarizeAxs } from "../lib/axs.js";
import { comma, formatDuration } from "../lib/format.js";

function GearBars({ gears }) {
  const total = gears.reduce((sum, g) => sum + g.seconds, 0);
  if (!total) return null;
  return (
    <ul className="list small axs-gears" aria-label="Time in each rear gear, easiest first">
      {gears.map(g => {
        const teeth = Array.isArray(g.teeth) ? g.teeth : [g.teeth].filter(Boolean);
        const share = (g.seconds / total) * 100;
        return (
          <li key={`${g.gear}-${teeth.join("-")}`} className="axs-gear">
            <span>Gear {g.gear}{teeth.length > 0 && <span className="muted"> · {teeth.join("/")}T</span>}</span>
            <span className="axs-bar" aria-hidden="true"><span style={{ width: `${share}%` }} /></span>
            <span className="num">{formatDuration(g.seconds)} · {Math.round(share)}%</span>
          </li>
        );
      })}
    </ul>
  );
}

function Stat({ label, children }) {
  return <div className="stat-row"><span className="muted">{label}</span><span className="num">{children}</span></div>;
}

export function AxsRideSummary({ activity }) {
  const { raw } = useAppData();
  const entry = raw?.axs?.rides?.[activity.id];
  if (!raw?.axs?.bikes?.includes(activity.gear_id)) return null;
  return (
    <div>
      <h3 style={{ marginBottom: 6 }}>AXS shifting</h3>
      {entry?.status === "ok" ? (
        <>
          <Stat label="Shifts">{comma(entry.shifts)}</Stat>
          <GearBars gears={entry.gears} />
        </>
      ) : (
        <p className="muted small">{
          entry?.status === "no_data" ? "The Garmin file has no AXS gear data."
            : entry?.status === "unmatched" ? "No matching Garmin recording was found."
              : entry?.status === "ambiguous" ? "Several Garmin recordings match. Choose one on Data & Admin."
                : "AXS data has not been imported for this ride."
        }</p>
      )}
    </div>
  );
}

const perHour = t => (t.seconds ? comma(Math.round(t.shifts / (t.seconds / 3600))) : "—");
const perRide = t => (t.withData ? comma(Math.round(t.shifts / t.withData)) : "—");

export default function AxsShifting({ activities, gid }) {
  const { raw, filtered, gearName } = useAppData();
  const [selectedBike, setBike] = useState("all");
  const [year, setYear] = useState("all");
  const axs = raw?.axs;
  const bike = gid || selectedBike;
  const rides = activities || filtered.activities;
  const summary = useMemo(() => summarizeAxs(rides, axs, { bike, year }), [rides, axs, bike, year]);

  if (!axs?.bikes?.length) {
    return <p className="muted small">Choose your AXS bikes and run the backfill on <a href="#/admin">Data &amp; Admin</a>.</p>;
  }
  return (
    <div>
      <div className="toolbar">
        {!gid && (
          <label>Bike <select value={bike} onChange={e => setBike(e.target.value)}>
            <option value="all">All AXS bikes</option>
            {axs.bikes.map(id => <option key={id} value={id}>{gearName(id)}</option>)}
          </select></label>
        )}
        <label>Year <select value={year} onChange={e => setYear(e.target.value)}>
          <option value="all">All years</option>
          {summary.years.map(y => <option key={y.year} value={y.year}>{y.year}</option>)}
        </select></label>
      </div>
      <p className="hint">AXS data on {comma(summary.withData)} of {comma(summary.rides)} rides.</p>
      {summary.withData > 0 && (
        <>
          <Stat label="Shifts">{comma(summary.shifts)}</Stat>
          <Stat label="Shifts per ride">{perRide(summary)}</Stat>
          <Stat label="Shifts per hour">{perHour(summary)}</Stat>
          <GearBars gears={summary.gears} />
        </>
      )}
      {summary.years.length > 0 && (
        <div className="table-wrap">
          <table className="data">
            <caption className="sr-only">AXS shifting by year</caption>
            <thead><tr>
              <th scope="col">Year</th><th scope="col" className="r">Rides with data</th><th scope="col" className="r">Shifts</th>
              <th scope="col" className="r">Per ride</th><th scope="col" className="r">Per hour</th>
            </tr></thead>
            <tbody>{summary.years.map(y => (
              <tr key={y.year}>
                <td>{y.year}</td><td className="r num">{comma(y.withData)} / {comma(y.rides)}</td>
                <td className="r num">{y.withData ? comma(y.shifts) : "—"}</td>
                <td className="r num">{perRide(y)}</td><td className="r num">{perHour(y)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
