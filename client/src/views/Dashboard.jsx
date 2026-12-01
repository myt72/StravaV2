import { useMemo, useState } from "react";
import { useAppData } from "../context/AppData.jsx";
import { useUnits } from "../context/Units.jsx";
import { buildKpis } from "../lib/analytics.js";
import { dashboardCalendar, dashboardLongestRides, dashboardPeriod, dashboardTotals, filterDashboardActivities, inDashboardPeriod } from "../lib/dashboard.js";
import { comma, formatDate, formatDateRange, formatDurationGrouped, getDateKey, MONTHS } from "../lib/format.js";
import { ActivityLink } from "../components/ui.jsx";
import "../styles/dashboard.css";

const EMPTY_FILTERS = { type: "all", bike: "all", minDistance: "", maxDistance: "", minElevation: "", maxElevation: "" };
const PERIODS = ["year", "quarter", "month", "week"];
const METRICS = [
  { key: "count", label: "Activities" },
  { key: "distance", label: "Distance" },
  { key: "moving_time", label: "Moving time" },
  { key: "elevation", label: "Elevation" }
];

function Calendar({ year, anchor, period, activities, metric, formatMetric, onSelect }) {
  const { days, thresholds } = useMemo(() => dashboardCalendar(activities, year, metric), [activities, year, metric]);
  return (
    <div className="dashboard-calendar">
      {MONTHS.map((month, m) => {
        const offset = (new Date(year, m, 1).getDay() + 6) % 7;
        const count = new Date(year, m + 1, 0).getDate();
        return (
          <div className="dashboard-month" key={month}>
            <div className="dashboard-month-name">{month}</div>
            <div className="dashboard-days">
              {Array.from({ length: offset }, (_, i) => <span key={`blank-${i}`} />)}
              {Array.from({ length: count }, (_, i) => {
                const date = new Date(year, m, i + 1);
                const key = getDateKey(date);
                const value = days.get(key) || 0;
                const level = value <= 0 ? 0 : value <= thresholds[0] ? 1 : value <= thresholds[1] ? 2 : value <= thresholds[2] ? 3 : 4;
                const selected = date >= period.start && date < period.end;
                const description = `${formatDate(date)}: ${value > 0 ? formatMetric(metric, value) : "no activity"}`;
                return <button key={key} type="button" className="dashboard-day" data-level={level}
                  data-selected={selected} aria-pressed={getDateKey(anchor) === key}
                  aria-label={`${description}. Select period.`} title={description}
                  onClick={() => onSelect(date)} />;
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function Dashboard() {
  const { raw, activityTypes, bikes, gearName } = useAppData();
  const units = useUnits();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [anchor, setAnchor] = useState(() => new Date());
  const [granularity, setGranularity] = useState("year");
  const [metric, setMetric] = useState("distance");
  const [rideMode, setRideMode] = useState("year");
  const activities = useMemo(() => filterDashboardActivities(raw.activities, filters, units), [raw.activities, filters, units]);
  const period = useMemo(() => dashboardPeriod(anchor, granularity), [anchor, granularity]);
  const current = useMemo(() => dashboardTotals(inDashboardPeriod(activities, period.start, period.end)), [activities, period]);
  const previous = useMemo(() => dashboardTotals(inDashboardPeriod(activities, period.previousStart, period.previousEnd)), [activities, period]);
  const streaks = useMemo(() => buildKpis(activities.filter(a => a.start_date && Number.isFinite(new Date(a.start_date).getTime())), {}), [activities]);
  const rides = useMemo(() => dashboardLongestRides(activities, anchor.getFullYear(), rideMode), [activities, anchor, rideMode]);
  const { minYear, maxYear } = useMemo(() => raw.activities.reduce((range, a) => {
    if (!a.start_date) return range;
    const y = new Date(a.start_date).getFullYear();
    return Number.isFinite(y) ? { minYear: Math.min(range.minYear, y), maxYear: Math.max(range.maxYear, y) } : range;
  }, { minYear: new Date().getFullYear(), maxYear: new Date().getFullYear() }), [raw.activities]);
  const year = anchor.getFullYear();
  const setFilter = (key, value) => setFilters(f => ({ ...f, [key]: value }));
  const changeYear = delta => setAnchor(d => {
    const targetYear = d.getFullYear() + delta;
    return new Date(targetYear, d.getMonth(), Math.min(d.getDate(), new Date(targetYear, d.getMonth() + 1, 0).getDate()));
  });
  const formatMetric = (key, value) => key === "distance" ? units.fmtDistance(value) : key === "elevation" ? units.fmtElevation(value) : key === "moving_time" ? formatDurationGrouped(value) : comma(value);
  const invalidRange = (filters.minDistance !== "" && filters.maxDistance !== "" && Number(filters.minDistance) > Number(filters.maxDistance))
    || (filters.minElevation !== "" && filters.maxElevation !== "" && Number(filters.minElevation) > Number(filters.maxElevation));

  return (
    <div className="dashboard">
      <header className="dashboard-hero">
        <div><div className="dashboard-eyebrow">YOUR ACTIVITY, IN FOCUS</div><h1>Dashboard<span>.</span></h1>
          <p>Every effort has a story. Explore yours, one period at a time.</p></div>
        <a href="#/overview" className="dashboard-deep-link">Explore overview <span aria-hidden="true">↗</span></a>
      </header>

      <section className="dashboard-filters" aria-label="Dashboard filters">
        <div className="dashboard-filter-heading"><div><span className="dashboard-eyebrow">MAKE IT YOURS</span><h2>Filter your view</h2></div>
          <button type="button" className="dashboard-text-button" onClick={() => setFilters(EMPTY_FILTERS)}>Reset filters</button></div>
        <div className="dashboard-filter-grid">
          <label>Activity type<select value={filters.type} onChange={e => setFilter("type", e.target.value)}><option value="all">All activities</option>{activityTypes.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
          <label>Bike<select value={filters.bike} onChange={e => setFilter("bike", e.target.value)}><option value="all">All bikes</option>{bikes.map(b => <option key={b.gid} value={b.gid}>{b.name}</option>)}</select></label>
          <label>Min distance ({units.distUnit})<input type="number" min="0" value={filters.minDistance} onChange={e => setFilter("minDistance", e.target.value)} placeholder="Any" /></label>
          <label>Max distance ({units.distUnit})<input type="number" min="0" value={filters.maxDistance} onChange={e => setFilter("maxDistance", e.target.value)} placeholder="Any" /></label>
          <label>Min elevation ({units.elevUnit})<input type="number" min="0" value={filters.minElevation} onChange={e => setFilter("minElevation", e.target.value)} placeholder="Any" /></label>
          <label>Max elevation ({units.elevUnit})<input type="number" min="0" value={filters.maxElevation} onChange={e => setFilter("maxElevation", e.target.value)} placeholder="Any" /></label>
          <label>Units<select value={units.system} onChange={e => { units.setSystem(e.target.value); setFilters(f => ({ ...f, minDistance: "", maxDistance: "", minElevation: "", maxElevation: "" })); }}><option value="imperial">Imperial</option><option value="metric">Metric</option></select></label>
        </div>
        <p className="dashboard-filter-note" aria-live="polite">{invalidRange ? "Minimums must not exceed maximums." : `${comma(activities.length)} of ${comma(raw.activities.length)} activities match · Filters apply to this page only.`}</p>
      </section>

      <section className="dashboard-section" aria-labelledby="dashboard-summary">
        <div className="dashboard-section-head"><div><span className="dashboard-eyebrow">THE BIG PICTURE</span><h2 id="dashboard-summary">{period.label}</h2><p>Compared with {period.previousLabel} · full calendar periods</p></div>
          <div className="dashboard-switch" role="group" aria-label="Comparison period">{PERIODS.map(p => <button key={p} type="button" aria-pressed={granularity === p} onClick={() => setGranularity(p)}>{p}</button>)}</div></div>
        <div className="dashboard-metrics">
          {METRICS.map(({ key, label }) => {
            const delta = previous[key] > 0 ? (current[key] - previous[key]) / previous[key] * 100 : null;
            return <button type="button" key={key} className="dashboard-metric" data-active={metric === key} aria-pressed={metric === key} onClick={() => setMetric(key)}>
              <span>{label}</span><strong>{formatMetric(key, current[key])}</strong>
              <small>{!period.previousStart ? "No equivalent week last year" : <>{delta === null ? "No previous baseline" : `${delta >= 0 ? "+" : ""}${delta.toFixed(0)}%`} <span>· {formatMetric(key, previous[key])} prior</span></>}</small>
            </button>;
          })}
        </div>
        <p className="dashboard-caption">Select a metric to color the calendar. Current periods include only recorded activities so far.</p>
      </section>

      <section className="dashboard-panel" aria-labelledby="dashboard-calendar-title">
        <div className="dashboard-section-head"><div><span className="dashboard-eyebrow">YOUR YEAR AT A GLANCE</span><h2 id="dashboard-calendar-title">Activity calendar</h2><p>Choose any day to explore its {granularity}.</p></div>
          <div className="dashboard-year-nav"><button type="button" aria-label="Previous year" disabled={year <= minYear} onClick={() => changeYear(-1)}>‹</button><strong aria-live="polite">{year}</strong><button type="button" aria-label="Next year" disabled={year >= maxYear} onClick={() => changeYear(1)}>›</button></div></div>
        <Calendar year={year} anchor={anchor} period={period} activities={activities} metric={metric} formatMetric={formatMetric} onSelect={setAnchor} />
        <div className="dashboard-legend"><span>Mon → Sun</span><span>Less</span>{[0, 1, 2, 3, 4].map(level => <i key={level} data-level={level} />)}<span>More</span><span>· {METRICS.find(m => m.key === metric).label}</span></div>
      </section>

      <div className="dashboard-bottom">
        <section className="dashboard-panel" aria-labelledby="dashboard-rides-title">
          <div className="dashboard-section-head"><div><span className="dashboard-eyebrow">GO THE DISTANCE</span><h2 id="dashboard-rides-title">Longest rides</h2><p>Ride activities matching your filters.</p></div>
            <div className="dashboard-switch" role="group" aria-label="Longest rides view"><button type="button" aria-pressed={rideMode === "year"} onClick={() => setRideMode("year")}>{year} top 10</button><button type="button" aria-pressed={rideMode === "winners"} onClick={() => setRideMode("winners")}>By year</button></div></div>
          {rides.length ? <ol className="dashboard-rides">{rides.map((a, i) => <li key={a.id}><span className="dashboard-rank">{rideMode === "year" ? String(i + 1).padStart(2, "0") : new Date(a.start_date).getFullYear()}</span><div><ActivityLink activity={a} /><small>{formatDate(a.start_date)} · {gearName(a.gear_id)}</small></div><strong>{units.fmtDistance(a.distance)}</strong></li>)}</ol> : <p className="dashboard-empty">No rides match this view. Try another year or adjust your filters.</p>}
        </section>
        <section className="dashboard-panel dashboard-streaks" aria-labelledby="dashboard-streaks-title">
          <span className="dashboard-eyebrow">KEEP THE MOMENTUM</span><h2 id="dashboard-streaks-title">Streaks</h2><p>Across all matching activity history.</p>
          <div><span>Longest activity streak</span><strong>{comma(streaks.longestActivityStreak.length)} <small>days</small></strong><small>{formatDateRange(streaks.longestActivityStreak.start, streaks.longestActivityStreak.end)}</small></div>
          <div><span>Longest ride streak</span><strong>{comma(streaks.longestRideStreak.length)} <small>days</small></strong><small>{formatDateRange(streaks.longestRideStreak.start, streaks.longestRideStreak.end)}</small></div>
          <div><span>Current active-week streak</span><strong>{comma(streaks.currentWeekStreak.length)} <small>weeks</small></strong><small>At least one activity per week</small></div>
        </section>
      </div>
    </div>
  );
}
