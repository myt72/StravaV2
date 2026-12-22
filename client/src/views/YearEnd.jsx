import { useMemo, useState } from "react";
import { useAppData } from "../context/AppData.jsx";
import { useUnits } from "../context/Units.jsx";
import { ActivityLink } from "../components/ui.jsx";
import { comma, formatDate, formatDurationGrouped, MONTHS, ordinal } from "../lib/format.js";
import { FT_PER_M } from "../lib/units.js";
import { buildYearEnd } from "../lib/yearEnd.js";
import { GarminData } from "../components/GarminContext.jsx";
import { garminDaysInPeriod, garminPeriodTotals } from "../lib/garminWellness.js";
import "../styles/year-end.css";

const formatDateKey = date =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export default function YearEnd() {
  const { raw, gearName } = useAppData();
  const units = useUnits();
  const [sportView, setSportView] = useState("overview");
  const [metricView, setMetricView] = useState("distance");
  const [periodView, setPeriodView] = useState("monthly");
  const year = new Date().getFullYear();
  const recap = useMemo(() => buildYearEnd(raw.activities, year), [raw.activities, year]);
  const metricValues = useMemo(() => {
    const monthly = Array(12).fill(0);
    const daily = new Map();
    for (const activity of raw.activities || []) {
      if (!activity?.start_date) continue;
      const date = new Date(activity.start_date);
      if (!Number.isFinite(date.getTime()) || date.getFullYear() !== year) continue;
      const sport = activity.sport_type;
      if (sportView === "rides" && sport !== "Ride") continue;
      if (sportView === "swims" && sport !== "Swim") continue;
      if (sportView === "walks" && sport !== "Walk") continue;
      monthly[date.getMonth()] += 1;
      const key = formatDateKey(date);
      const row = daily.get(key) || { distance: 0, elevation: 0, count: 0, movingTime: 0 };
      row.distance += typeof activity.distance === "number" && Number.isFinite(activity.distance) ? activity.distance : 0;
      row.elevation += typeof activity.total_elevation_gain === "number" && Number.isFinite(activity.total_elevation_gain) ? activity.total_elevation_gain : 0;
      row.count++;
      row.movingTime += typeof activity.moving_time === "number" && Number.isFinite(activity.moving_time) ? activity.moving_time : 0;
      daily.set(key, row);
    }
    return { monthly, daily };
  }, [raw.activities, sportView, year]);
  const getYearMetric = targetYear => {
    const result = { distance: 0, elevation: 0, count: 0, movingTime: 0 };
    for (const activity of raw.activities || []) {
      if (!activity?.start_date) continue;
      const date = new Date(activity.start_date);
      if (!Number.isFinite(date.getTime()) || date.getFullYear() !== targetYear) continue;
      if (sportView === "rides" && activity.sport_type !== "Ride") continue;
      if (sportView === "swims" && activity.sport_type !== "Swim") continue;
      if (sportView === "walks" && activity.sport_type !== "Walk") continue;
      result.distance += typeof activity.distance === "number" && Number.isFinite(activity.distance) ? activity.distance : 0;
      result.elevation += typeof activity.total_elevation_gain === "number" && Number.isFinite(activity.total_elevation_gain) ? activity.total_elevation_gain : 0;
      result.count++;
      result.movingTime += typeof activity.moving_time === "number" && Number.isFinite(activity.moving_time) ? activity.moving_time : 0;
    }
    return result;
  };
  const format = {
    distance: value => units.fmtDistance(value),
    elevation: value => units.fmtElevation(value),
    count: value => comma(value),
    movingTime: value => formatDurationGrouped(value),
    everests: value => `${value.toFixed(2)}×`
  };
  const countLabel = sportView === "rides" ? "Rides" : sportView === "swims" ? "Swims" : sportView === "walks" ? "Walks" : "Activities";
  const labels = { distance: "Total distance", elevation: "Elevation gained", count: countLabel, movingTime: "Moving time", everests: "Everests climbed" };
  const valuesByMetric = useMemo(() => {
    if (periodView === "monthly") {
      const values = Array(12).fill(0);
      for (const [dateKey, row] of metricValues.daily) {
        const month = Number(dateKey.slice(5, 7)) - 1;
        values[month] += metricView === "everests" ? row.elevation * FT_PER_M / 29031.7 : row[metricView];
      }
      return values;
    }
    const values = Array(52).fill(0);
    for (const [dateKey, row] of metricValues.daily) {
      const date = new Date(`${dateKey}T00:00:00`);
      const first = new Date(year, 0, 1);
      const week = Math.floor((date - first) / (7 * 24 * 60 * 60 * 1000));
      if (week >= 0 && week < 52) values[week] += metricView === "everests" ? row.elevation * FT_PER_M / 29031.7 : row[metricView];
    }
    return values;
  }, [metricValues, metricView, periodView, year]);
  const chartLabels = periodView === "monthly" ? MONTHS : valuesByMetric.map((_, i) => `W${i + 1}`);
  const chartMax = Math.max(...valuesByMetric, 0);
  const chartWidth = 1000;
  const chartHeight = 240;
  const chartBottom = 220;
  const chartPoints = valuesByMetric.map((value, i) => ({
    x: 24 + i * ((chartWidth - 48) / Math.max(valuesByMetric.length - 1, 1)),
    y: chartBottom - (chartMax ? value / chartMax : 0) * 164
  }));
  const chartLine = chartPoints.map((point, i) => `${i ? "L" : "M"} ${point.x} ${point.y}`).join(" ");
  const chartArea = chartPoints.length ? `${chartLine} L ${chartPoints[chartPoints.length - 1].x} ${chartBottom} L ${chartPoints[0].x} ${chartBottom} Z` : "";
  const peakIndex = valuesByMetric.indexOf(chartMax);
  const peak = chartPoints[peakIndex];
  const quarterSize = periodView === "monthly" ? 3 : 13;
  const quarters = [0, 1, 2, 3].map(index => ({
    index,
    value: valuesByMetric.slice(index * quarterSize, (index + 1) * quarterSize).reduce((sum, value) => sum + value, 0),
    names: ["Jan - Mar", "Apr - Jun", "Jul - Sep", "Oct - Dec"][index]
  }));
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
        <p className="year-end-hero-average"><strong>{format.movingTime(getYearMetric(year).movingTime)}</strong> of {sportView === "overview" ? "activity" : sportView.replace(/s$/, "")} time</p>
      </div>
      <div className="year-end-kpis">
        {Object.keys(labels).map(metric => {
          const current = metric === "everests"
            ? getYearMetric(year).elevation * FT_PER_M / 29031.7
            : getYearMetric(year)[metric];
          const previous = metric === "everests"
            ? getYearMetric(year - 1).elevation * FT_PER_M / 29031.7
            : getYearMetric(year - 1)[metric];
          return <button type="button" className={`year-end-kpi${metricView === metric ? " active" : ""}`} key={metric}
            aria-pressed={metricView === metric} onClick={() => setMetricView(metric)}>
            <div className="year-end-kpi-head"><h2>{labels[metric]}</h2><span>{metric === "everests" ? "Elevation" : recap.ranks[metric] ? `${ordinal(recap.ranks[metric])} of ${recap.rankedYears[metric]}` : "No rank"}</span></div>
            <strong>{format[metric](current)}</strong>
            {metric === "count" && <p className="year-end-total-activities">{comma(getYearMetric(year).count)} total activities</p>}
            <p>{previous ? `${year - 1}: ${format[metric](previous)}` : `${year - 1}: no data recorded`}</p>
          </button>;
        })}
      </div>
    </section>
    <div className="year-end-grid">
      <section className="year-end-chart" aria-label={`${periodView} ${labels[metricView].toLowerCase()}`}>
        <div className="year-end-chart-head">
          <h2>{labels[metricView]} by {periodView === "monthly" ? "month" : "week"}</h2>
          <div className="year-end-period-switch" role="group" aria-label="Graph period">
            <button type="button" className={periodView === "weekly" ? "active" : ""} aria-pressed={periodView === "weekly"} onClick={() => setPeriodView("weekly")}>Weekly</button>
            <button type="button" className={periodView === "monthly" ? "active" : ""} aria-pressed={periodView === "monthly"} onClick={() => setPeriodView("monthly")}>Monthly</button>
          </div>
        </div>
        {chartMax > 0 && peak && <div className="year-end-peak" style={{ left: `${peak.x / chartWidth * 100}%`, top: `${peak.y / chartHeight * 78}%` }}>Peak: {format[metricView](chartMax)}</div>}
        <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label={`${labels[metricView]} by ${periodView}: ${valuesByMetric.map((value, i) => `${chartLabels[i]} ${format[metricView](value)}`).join(", ")}`} preserveAspectRatio="none">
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
        <div className={`year-end-chart-axis${periodView === "weekly" ? " weekly" : ""}`}>{chartLabels.map((label, i) => periodView === "weekly"
          ? (i % 4 === 0 ? <span key={label}>{label}</span> : <span key={label} />)
          : <span key={label}>{label.slice(0, 3)}</span>)}</div>
      </section>
      <section className="year-end-stages" aria-label={`${labels[metricView]} by quarter`}>
        {quarters.map(quarter => <div className="year-end-stage" key={quarter.index}>
          <div><span>Quarter {quarter.index + 1}</span><small>{quarter.names}</small></div><strong>{format[metricView](quarter.value)}</strong>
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
      <section className="year-end-garmin">
        <h2>Garmin wellness <span>· {year}</span></h2>
        <GarminData>{days => {
          const selected = garminDaysInPeriod(days, `${year}-01-01`, `${year + 1}-01-01`);
          const totals = garminPeriodTotals(selected);
          return selected.length ? <div className="year-end-garmin-grid">
            <div><span>Steps</span><strong>{totals.steps == null ? "—" : comma(totals.steps)}</strong><small>{totals.counts.steps} days with data</small></div>
            <div><span>Floors climbed</span><strong>{totals.floors == null ? "—" : comma(totals.floors)}</strong><small>{totals.counts.floors} days with data</small></div>
            <div><span>Intensity minutes</span><strong>{totals.intensity == null ? "—" : comma(totals.intensity)}</strong><small>{totals.counts.intensity} days with data</small></div>
          </div> : <p className="year-end-note">No Garmin wellness data for {year}.</p>;
        }}</GarminData>
      </section>
    </div>
    <p className="year-end-footer">Distance and elevation rankings include years with activities; ride rankings include years with rides. Full-year comparisons may be incomplete. Dates use your browser's local time zone.</p>
  </div>;
}
