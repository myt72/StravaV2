import { useMemo } from "react";
import { useAppData } from "../context/AppData.jsx";
import { useUnits } from "../context/Units.jsx";
import { ActivityLink } from "../components/ui.jsx";
import { comma, formatDate, formatDurationGrouped, MONTHS, ordinal } from "../lib/format.js";
import { FT_PER_M } from "../lib/units.js";
import { buildYearEnd } from "../lib/yearEnd.js";
import "../styles/year-end.css";

export default function YearEnd() {
  const { raw, gearName } = useAppData();
  const units = useUnits();
  const year = new Date().getFullYear();
  const recap = useMemo(() => buildYearEnd(raw.activities, year), [raw.activities, year]);
  const format = {
    distance: value => units.fmtDistance(value),
    elevation: value => units.fmtElevation(value),
    count: value => comma(value),
    movingTime: value => formatDurationGrouped(value)
  };
  const labels = { distance: "Total distance", elevation: "Elevation gained", count: "Rides", movingTime: "Ride moving time" };
  const maxMonth = Math.max(...recap.monthly, 0);
  const recordRows = [
    ["Longest ride", recap.records.distance, a => units.fmtDistance(a.distance)],
    ["Most climbing", recap.records.elevation, a => units.fmtElevation(a.total_elevation_gain)],
    ["Most kudos", recap.records.kudos, a => `${comma(a.kudos_count)} kudos`]
  ];

  return <div className="year-end">
    <header className="year-end-head">
      <div><p className="year-end-eyebrow">YOUR YEAR IN MOTION</p><h1>{year} Year in Review</h1>
        <p>All cached activities · {year === new Date().getFullYear() ? "Year to date" : year} · independent of filters</p></div>
      <label>Units <select value={units.system} onChange={e => units.setSystem(e.target.value)}>
        <option value="imperial">Imperial</option><option value="metric">Metric</option>
      </select></label>
    </header>
    <div className="year-end-kpis">
      {Object.keys(labels).map(metric => <section className="card year-end-kpi" key={metric}>
        <h2>{labels[metric]}</h2><strong>{format[metric](recap.totals[metric])}</strong>
        {metric === "count" && <p className="year-end-total-activities">{comma(recap.totals.activities)} total activities</p>}
        <p>{recap.previous ? `${year - 1}: ${format[metric](recap.previous[metric])}` : `${year - 1}: no activities recorded`}</p>
        <span>{recap.ranks[metric] ? `${ordinal(recap.ranks[metric])} of ${recap.rankedYears[metric]} ${metric === "count" || metric === "movingTime" ? "riding" : "active"} years` : `No ${metric === "count" || metric === "movingTime" ? "rides" : "activities"} to rank`}</span>
      </section>)}
      <section className="card year-end-kpi"><h2>Everests climbed</h2>
        <strong>{(recap.totals.elevation * FT_PER_M / 29031.7).toFixed(2)}×</strong>
        <p>All activity elevation ÷ 29,031.7 ft</p><span>Vertical gain, not summits</span>
      </section>
    </div>
    <div className="year-end-grid">
      <section className="card year-end-chart"><h2>Activity distance by month</h2>
        <div className="year-end-bars" role="img" aria-label={`Monthly activity distance: ${recap.monthly.map((value, i) => `${MONTHS[i]} ${units.fmtDistance(value)}`).join(", ")}`}>
          {recap.monthly.map((value, i) => <div className="year-end-bar-column" key={MONTHS[i]} title={`${MONTHS[i]}: ${units.fmtDistance(value)}`}>
            <div className="year-end-bar-track"><div className="year-end-bar" style={{ height: `${maxMonth ? value / maxMonth * 100 : 0}%` }} /></div>
            <span>{MONTHS[i]}</span>
          </div>)}
        </div>
      </section>
      <section className="card year-end-bikes"><h2>Leading bikes <span>· rides only</span></h2>
        {["distance", "elevation", "count"].map(metric => <div className="year-end-row" key={metric}>
          <span>{metric === "count" ? "Most rides" : metric === "distance" ? "Most distance" : "Most climbing"}</span>
          <strong>{recap.leaders[metric].length ? format[metric](recap.leaders[metric][0][metric]) : "—"}</strong>
          {recap.leaders[metric].length > 0 && <small>{recap.leaders[metric].map(bike => gearName(bike.id)).join(", ")}</small>}
        </div>)}
        <p className="year-end-note">Rides without a bike are excluded.</p>
      </section>
      <section className="card year-end-records"><h2>Standout rides</h2>
        {recordRows.map(([label, activity, value]) => <div className="year-end-record" key={label}>
          <span>{label}</span>
          {activity ? <><strong>{value(activity)}</strong><div><ActivityLink activity={activity} /> <small>· {formatDate(activity.start_date)}</small></div></> : <strong>—</strong>}
        </div>)}
        <p className="year-end-note">Kudos reflect cached counts; missing counts are excluded.</p>
      </section>
      <section className="card year-end-other"><h2>Beyond the bike</h2>
        <div className="year-end-other-grid">
          {["Walk", "Swim"].map(sport => <div key={sport}><span>{sport}s</span>
            <strong>{units.fmtDistance(recap.sports[sport].distance)}</strong>
            <small>{comma(recap.sports[sport].count)} activities</small></div>)}
          <div><span>Active days</span><strong>{comma(recap.activeDays)}</strong><small>all activity types</small></div>
          <div><span>Longest streak</span><strong>{comma(recap.maxStreak)} {recap.maxStreak === 1 ? "day" : "days"}</strong><small>consecutive active days</small></div>
        </div>
      </section>
    </div>
    <p className="year-end-footer">Distance and elevation rankings include years with activities; ride rankings include years with rides. Full-year comparisons may be incomplete. Dates use your browser's local time zone.</p>
  </div>;
}
