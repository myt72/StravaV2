import { useMemo, useState } from "react";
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
  const [sportView, setSportView] = useState("overview");
  const year = new Date().getFullYear();
  const recap = useMemo(() => buildYearEnd(raw.activities, year), [raw.activities, year]);
  const monthly = useMemo(() => {
    const values = Array(12).fill(0);
    for (const activity of raw.activities || []) {
      if (!activity?.start_date) continue;
      const date = new Date(activity.start_date);
      if (!Number.isFinite(date.getTime()) || date.getFullYear() !== year) continue;
      const sport = activity.sport_type;
      if (sportView === "rides" && sport !== "Ride") continue;
      if (sportView === "swims" && sport !== "Swim") continue;
      if (sportView === "walks" && sport !== "Walk") continue;
      values[date.getMonth()] += typeof activity.distance === "number" && Number.isFinite(activity.distance) ? activity.distance : 0;
    }
    return values;
  }, [raw.activities, sportView, year]);
  const format = {
    distance: value => units.fmtDistance(value),
    elevation: value => units.fmtElevation(value),
    count: value => comma(value),
    movingTime: value => formatDurationGrouped(value)
  };
  const labels = { distance: "Total distance", elevation: "Elevation gained", count: "Rides", movingTime: "Ride moving time" };
  const maxMonth = Math.max(...monthly, 0);
  const chartWidth = 1000;
  const chartHeight = 240;
  const chartBottom = 220;
  const chartPoints = monthly.map((value, i) => ({
    x: 24 + i * ((chartWidth - 48) / 11),
    y: chartBottom - (maxMonth ? value / maxMonth : 0) * 164
  }));
  const chartLine = chartPoints.map((point, i) => `${i ? "L" : "M"} ${point.x} ${point.y}`).join(" ");
  const chartArea = `${chartLine} L ${chartPoints[11].x} ${chartBottom} L ${chartPoints[0].x} ${chartBottom} Z`;
  const peakIndex = monthly.indexOf(maxMonth);
  const peak = chartPoints[peakIndex];
  const quarters = [0, 1, 2, 3].map(index => {
    const values = monthly.slice(index * 3, index * 3 + 3);
    return { index, value: values.reduce((sum, value) => sum + value, 0), names: ["Jan - Mar", "Apr - Jun", "Jul - Sep", "Oct - Dec"][index] };
  });
  const recordRows = [
    ["Longest ride", recap.records.distance, a => units.fmtDistance(a.distance)],
    ["Most climbing", recap.records.elevation, a => units.fmtElevation(a.total_elevation_gain)],
    ["Most kudos", recap.records.kudos, a => `${comma(a.kudos_count)} kudos`]
  ];

  return <div className="year-end">
    <nav className="year-end-nav" aria-label="Year in Review navigation">
      <div className="year-end-brand"><span className="year-end-brand-mark" aria-hidden="true" /> <strong>Year in Review</strong><small>Strava recap</small></div>
      <div className="year-end-tabs" aria-label="Dashboard sections">
        {[["overview", "Overview"], ["rides", "Rides"], ["swims", "Swims"], ["walks", "Walks"]].map(([id, label]) =>
          <button type="button" key={id} className={sportView === id ? "active" : ""} aria-pressed={sportView === id} onClick={() => setSportView(id)}>{label}</button>
        )}
      </div>
      <label>Units <select value={units.system} onChange={e => units.setSystem(e.target.value)}>
        <option value="imperial">Imperial</option><option value="metric">Metric</option>
      </select></label>
    </nav>
    <section className="year-end-hero">
      <div className="year-end-year-block">
        <p>Jan 1 - Dec 31 · All cached activities</p>
        <h1>{year}</h1>
        <p className="year-end-hero-average"><strong>{format.movingTime(recap.totals.movingTime)}</strong> of ride time</p>
      </div>
      <div className="year-end-kpis">
        {Object.keys(labels).map(metric => <section className="year-end-kpi" key={metric}>
          <div className="year-end-kpi-head"><h2>{labels[metric]}</h2><span>{recap.ranks[metric] ? `${ordinal(recap.ranks[metric])} of ${recap.rankedYears[metric]}` : "No rank"}</span></div>
          <strong>{format[metric](recap.totals[metric])}</strong>
          {metric === "count" && <p className="year-end-total-activities">{comma(recap.totals.activities)} total activities</p>}
          <p>{recap.previous ? `${year - 1}: ${format[metric](recap.previous[metric])}` : `${year - 1}: no activities recorded`}</p>
        </section>)}
        <section className="year-end-kpi year-end-everest"><div className="year-end-kpi-head"><h2>Everests climbed</h2><span>Elevation</span></div>
          <strong>{(recap.totals.elevation * FT_PER_M / 29031.7).toFixed(2)}×</strong>
          <p>29,031.7 ft per Everest</p>
        </section>
      </div>
    </section>
    <div className="year-end-grid">
      <section className="year-end-chart" aria-label="Monthly activity distance">
        {maxMonth > 0 && peak && <div className="year-end-peak" style={{ left: `${peak.x / chartWidth * 100}%`, top: `${peak.y / chartHeight * 78}%` }}>Peak: {units.fmtDistance(maxMonth)}</div>}
        <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label={`Monthly activity distance: ${monthly.map((value, i) => `${MONTHS[i]} ${units.fmtDistance(value)}`).join(", ")}`} preserveAspectRatio="none">
          <defs>
            <linearGradient id="year-end-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#efff8a" stopOpacity=".42" />
              <stop offset="72%" stopColor="#aebaff" stopOpacity=".16" />
              <stop offset="100%" stopColor="#aebaff" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <path className="year-end-chart-area" d={chartArea} />
          <path className="year-end-chart-line" d={chartLine} />
          {peak && <><circle className="year-end-chart-peak-ring" cx={peak.x} cy={peak.y} r="8" /><circle className="year-end-chart-peak-dot" cx={peak.x} cy={peak.y} r="4" /></>}
        </svg>
        <div className="year-end-chart-axis">{MONTHS.map(month => <span key={month}>{month.slice(0, 3)}</span>)}</div>
      </section>
      <section className="year-end-stages" aria-label="Distance by quarter">
        {quarters.map(quarter => <div className="year-end-stage" key={quarter.index}>
          <div><span>Stage {quarter.index + 1}</span><small>{quarter.names}</small></div><strong>{units.fmtDistance(quarter.value)}</strong>
        </div>)}
      </section>
      <div className="year-end-detail-grid">
      <section className="year-end-bikes"><h2>Leading bikes <span>· rides only</span></h2>
        {["distance", "elevation", "count"].map(metric => <div className="year-end-row" key={metric}>
          <span>{metric === "count" ? "Most rides" : metric === "distance" ? "Most distance" : "Most climbing"}</span>
          <strong>{recap.leaders[metric].length ? format[metric](recap.leaders[metric][0][metric]) : "—"}</strong>
          {recap.leaders[metric].length > 0 && <small>{recap.leaders[metric].map(bike => gearName(bike.id)).join(", ")}</small>}
        </div>)}
        <p className="year-end-note">Rides without a bike are excluded.</p>
      </section>
      <section className="year-end-records"><h2>Standout rides</h2>
        {recordRows.map(([label, activity, value]) => <div className="year-end-record" key={label}>
          <span>{label}</span>
          {activity ? <><strong>{value(activity)}</strong><div><ActivityLink activity={activity} /> <small>· {formatDate(activity.start_date)}</small></div></> : <strong>—</strong>}
        </div>)}
        <p className="year-end-note">Kudos reflect cached counts; missing counts are excluded.</p>
      </section>
      <section className="year-end-other"><h2>Beyond the bike</h2>
        <div className="year-end-other-grid">
          {["Walk", "Swim"].map(sport => <div key={sport}><span>{sport}s</span>
            <strong>{units.fmtDistance(recap.sports[sport].distance)}</strong>
            <small>{comma(recap.sports[sport].count)} activities</small></div>)}
          <div><span>Active days</span><strong>{comma(recap.activeDays)}</strong><small>all activity types</small></div>
          <div><span>Longest streak</span><strong>{comma(recap.maxStreak)} {recap.maxStreak === 1 ? "day" : "days"}</strong><small>consecutive active days</small></div>
        </div>
      </section>
      </div>
    </div>
    <p className="year-end-footer">Distance and elevation rankings include years with activities; ride rankings include years with rides. Full-year comparisons may be incomplete. Dates use your browser's local time zone.</p>
  </div>;
}
