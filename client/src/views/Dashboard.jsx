import { useMemo, useState } from "react";
import { useAppData } from "../context/AppData.jsx";
import { useUnits } from "../context/Units.jsx";
import { buildAnnualBreakdowns, buildAnnualSubRows, buildAnnualTotals, buildKpis } from "../lib/analytics.js";
import { dashboardBreakdownDate, dashboardDistanceMilestone, dashboardLongestRides, dashboardPeriod, dashboardTotals, dashboardYearTrend, filterDashboardActivities, inDashboardPeriod } from "../lib/dashboard.js";
import { comma, formatDate, formatDateRange, formatDurationGrouped, getDateKey } from "../lib/format.js";
import { ActivityLink } from "../components/ui.jsx";
import { DashboardGarmin } from "../components/GarminContext.jsx";
import LongestRidesList from "../components/LongestRidesList.jsx";
import "../styles/dashboard.css";
import "../styles/dashboard-explore.css";

const EMPTY_FILTERS = { type: "all", bike: "all", minDistance: "", maxDistance: "", minElevation: "", maxElevation: "" };
const PERIODS = ["year", "quarter", "month", "week"];
const METRICS = [
  { key: "count", label: "Activities" },
  { key: "distance", label: "Distance" },
  { key: "moving_time", label: "Moving time" },
  { key: "elevation", label: "Elevation" }
];

function AnnualSummary({ activities, segmentData, gearName, metric, year, onSelectYear, onSelectPeriod, formatMetric, units, explore }) {
  const [breakdown, setBreakdown] = useState("monthly");
  const [sort, setSort] = useState("recent");
  const datedActivities = useMemo(() => activities.filter(a => a.start_date && Number.isFinite(new Date(a.start_date).getTime())), [activities]);
  const annual = useMemo(() => buildAnnualBreakdowns(datedActivities, segmentData).annual, [datedActivities, segmentData]);
  const total = useMemo(() => buildAnnualTotals(datedActivities, segmentData), [datedActivities, segmentData]);
  const rows = useMemo(() => Object.entries(annual).map(([y, values]) => ({ year: Number(y), ...values }))
    .sort((a, b) => sort === "recent" ? b.year - a.year : b[metric] - a[metric] || b.year - a.year), [annual, sort, metric]);
  const yearActivities = useMemo(() => datedActivities.filter(a => new Date(a.start_date).getFullYear() === year), [datedActivities, year]);
  const subRows = useMemo(() => buildAnnualSubRows(yearActivities, breakdown, { segmentData, gearName, trendActivities: datedActivities }), [yearActivities, breakdown, segmentData, gearName, datedActivities]);
  const max = rows.reduce((value, row) => Math.max(value, row[metric]), 0);
  const chosen = annual[year];
  return (
    <section className="dashboard-panel dashboard-annual" aria-labelledby="dashboard-annual-title">
      <div className="dashboard-section-head">
        <div><span className="dashboard-eyebrow">YOUR STORY, YEAR BY YEAR</span><h2 id="dashboard-annual-title">Annual summary</h2><p>Select a year to explore its details. Bars use the metric selected above.</p></div>
      </div>
      {rows.length ? <>
        <div className="dashboard-annual-layout">
        <div className="dashboard-annual-years">
          {!explore && <div className="dashboard-switch dashboard-annual-sort" role="group" aria-label="Sort annual summary"><button type="button" aria-pressed={sort === "recent"} onClick={() => setSort("recent")}>Recent</button><button type="button" aria-pressed={sort === "metric"} onClick={() => setSort("metric")}>Highest metric</button></div>}
          <div className="dashboard-annual-total"><span>All matching years · {comma(total.count)} {total.count === 1 ? "activity" : "activities"}</span><strong>{formatMetric(metric, total[metric])}</strong></div>
          {explore ? <div className="explore-timeline" role="group" aria-label="Annual timeline, newest first">
            {rows.map(row => <button type="button" key={row.year} className="explore-year" aria-pressed={row.year === year} onClick={() => onSelectYear(row.year)}>
              <span className="explore-year-value">{formatMetric(metric, row[metric])}</span>
              <span className="explore-year-track"><span style={{ height: `${max > 0 ? Math.max(2, row[metric] / max * 100) : 0}%` }} /></span>
              <strong>{row.year}</strong><small>{comma(row.count)} {row.count === 1 ? "activity" : "activities"}</small>
            </button>)}
          </div> : <div className="dashboard-annual-list" aria-label="Annual totals">
            {rows.map(row => <button type="button" key={row.year} className="dashboard-annual-row" aria-pressed={row.year === year} onClick={() => onSelectYear(row.year)}>
              <span className="dashboard-annual-year">{row.year}</span>
              <span className="dashboard-annual-bar"><span style={{ width: `${max > 0 ? row[metric] / max * 100 : 0}%` }} /></span>
              <span className="dashboard-annual-value"><strong>{formatMetric(metric, row[metric])}</strong><span className="dashboard-annual-count">{comma(row.count)} {row.count === 1 ? "activity" : "activities"}</span></span>
            </button>)}
          </div>}
        </div>
        <div className="dashboard-annual-detail">
          <div className="dashboard-section-head"><div><span className="dashboard-eyebrow">A CLOSER LOOK</span><h3>{year} in detail</h3></div>
            <div className="dashboard-switch" role="group" aria-label="Annual breakdown">{[["monthly", "Month"], ["weekly", "Week"], ["bike", "Bike"]].map(([value, label]) => <button key={value} type="button" aria-pressed={breakdown === value} onClick={() => setBreakdown(value)}>{label}</button>)}</div>
          </div>
          {chosen ? <>
            <div className="dashboard-annual-stats">
              <div><span>Distance</span><strong>{units.fmtDistance(chosen.distance)}</strong></div>
              <div><span>Elevation</span><strong>{units.fmtElevation(chosen.elevation)}</strong></div>
              <div><span>Activities</span><strong>{comma(chosen.count)}</strong></div>
              <div><span>Moving time</span><strong>{formatDurationGrouped(chosen.moving_time)}</strong></div>
              {chosen.elapsed_time > 0 && <div><span>Elapsed time</span><strong>{formatDurationGrouped(chosen.elapsed_time)}</strong></div>}
              <div><span>Active days</span><strong>{comma(chosen.activeDaysCount)}</strong></div>
              <div><span>Longest streak</span><strong>{comma(chosen.maxStreak)} days</strong></div>
              <div><span>Longest activity</span><strong>{units.fmtDistance(chosen.maxRideDistance)}</strong></div>
              <div><span>Most elevation</span><strong>{units.fmtElevation(chosen.maxRideElevation)}</strong></div>
              <div><span>PRs</span><strong>{comma(chosen.pr_count)}</strong></div>
            </div>
            <p className="dashboard-breakdown-hint">{breakdown === "bike" ? "Activity totals by bike, including activities with no bike." : `Select a ${breakdown === "monthly" ? "month" : "week"} to compare that period above.`}</p>
            <div className="dashboard-breakdown-head" aria-hidden="true"><span>{breakdown === "bike" ? "Bike" : "Period"}</span><span>Activities</span><span>Distance</span><span>Elevation</span><span>Time</span></div>
            <div className="dashboard-breakdown-list" role="region" aria-label={`${year} ${breakdown} breakdown`} tabIndex={0}>
              {subRows.map(row => {
                const content = <><span className="dashboard-breakdown-label">{row.label}</span><span><small>Activities</small>{comma(row.count)}</span><span><small>Distance</small>{units.fmtDistance(row.distance)}</span><span><small>Elevation</small>{units.fmtElevation(row.elevation)}</span><span><small>Time</small>{formatDurationGrouped(row.moving_time)}</span></>;
                if (breakdown === "bike") return <div key={row.key} className="dashboard-breakdown-row">{content}</div>;
                return <button key={row.key} type="button" className="dashboard-breakdown-row" onClick={() => {
                  const date = dashboardBreakdownDate(row, breakdown, year);
                  onSelectPeriod(date, breakdown === "monthly" ? "month" : "week");
                }} aria-label={`${row.label}: ${comma(row.count)} activities, ${units.fmtDistance(row.distance)}, ${units.fmtElevation(row.elevation)}, ${formatDurationGrouped(row.moving_time)}. Compare this ${breakdown === "monthly" ? "month" : "week"}.`}>{content}</button>;
              })}
            </div>
          </> : <p className="dashboard-empty">No activities in {year} match your filters. Select another year above.</p>}
        </div>
        </div>
      </> : <p className="dashboard-empty">No activities match your filters. Adjust the filters to see your annual summary.</p>}
    </section>
  );
}

function Sparkline({ points, metric }) {
  const max = Math.max(...points.map(point => point[metric]), 0);
  const path = points.map((point, index) => `${index * 20},${34 - (max > 0 ? point[metric] / max * 28 : 0)}`).join(" ");
  return <svg className="explore-sparkline" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
    <polyline points={path} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
  </svg>;
}

export default function Dashboard({ explore = false }) {
  const { raw, activityTypes, bikes, gearName } = useAppData();
  const units = useUnits();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [anchor, setAnchor] = useState(() => new Date());
  const [granularity, setGranularity] = useState("year");
  const [metric, setMetric] = useState("distance");
  const [rideMode, setRideMode] = useState("year");
  const [rideYear, setRideYear] = useState(() => new Date().getFullYear());
  const [selectedRide, setSelectedRide] = useState(null);
  const activities = useMemo(() => filterDashboardActivities(raw.activities, filters, units), [raw.activities, filters, units]);
  const period = useMemo(() => dashboardPeriod(anchor, granularity), [anchor, granularity]);
  const current = useMemo(() => dashboardTotals(inDashboardPeriod(activities, period.start, period.end)), [activities, period]);
  const previous = useMemo(() => dashboardTotals(inDashboardPeriod(activities, period.previousStart, period.previousEnd)), [activities, period]);
  const streaks = useMemo(() => buildKpis(activities.filter(a => a.start_date && Number.isFinite(new Date(a.start_date).getTime())), {}), [activities]);
  const rides = useMemo(() => dashboardLongestRides(activities, rideYear, rideMode), [activities, rideYear, rideMode]);
  const rideYears = useMemo(() => [...new Set([new Date().getFullYear(), ...activities.filter(a => a.sport_type === "Ride" && a.start_date && Number(a.distance) > 0).map(a => new Date(a.start_date).getFullYear()).filter(Number.isFinite)])].sort((a, b) => b - a), [activities]);
  const trend = useMemo(() => dashboardYearTrend(activities, anchor.getFullYear()), [activities, anchor]);
  const milestone = useMemo(() => dashboardDistanceMilestone(activities, units), [activities, units]);
  const rideDetail = rides.find(ride => ride.id === selectedRide) || rides[0];
  const maxRideDistance = rides.reduce((max, ride) => Math.max(max, ride.distance), 0);
  const { minYear, maxYear } = useMemo(() => raw.activities.reduce((range, a) => {
    if (!a.start_date) return range;
    const y = new Date(a.start_date).getFullYear();
    return Number.isFinite(y) ? { minYear: Math.min(range.minYear, y), maxYear: Math.max(range.maxYear, y) } : range;
  }, { minYear: new Date().getFullYear(), maxYear: new Date().getFullYear() }), [raw.activities]);
  const year = anchor.getFullYear();
  const setFilter = (key, value) => setFilters(f => ({ ...f, [key]: value }));
  const selectYear = targetYear => setAnchor(d => {
    return new Date(targetYear, d.getMonth(), Math.min(d.getDate(), new Date(targetYear, d.getMonth() + 1, 0).getDate()));
  });
  const formatMetric = (key, value) => key === "distance" ? units.fmtDistance(value) : key === "elevation" ? units.fmtElevation(value) : key === "moving_time" ? formatDurationGrouped(value) : comma(value);
  const invalidRange = (filters.minDistance !== "" && filters.maxDistance !== "" && Number(filters.minDistance) > Number(filters.maxDistance))
    || (filters.minElevation !== "" && filters.maxElevation !== "" && Number(filters.minElevation) > Number(filters.maxElevation));

  return (
    <div className={`dashboard${explore ? " dashboard-explore" : ""}`}>
      <header className="dashboard-hero">
        <div><div className="dashboard-eyebrow">YOUR ACTIVITY, IN FOCUS</div><h1>{explore ? "Dashboard 2" : "Dashboard"}<span>.</span></h1>
          <p>Every effort has a story. Explore yours, one period at a time.</p></div>
        <a href={explore ? "#/dashboard" : "#/overview"} className="dashboard-deep-link">{explore ? "Compare original dashboard" : "Explore overview"} <span aria-hidden="true">↗</span></a>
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
          <div className="dashboard-period-controls"><div className="dashboard-year-nav"><button type="button" aria-label="Previous year" disabled={year <= minYear} onClick={() => selectYear(year - 1)}>‹</button><strong aria-live="polite">{year}</strong><button type="button" aria-label="Next year" disabled={year >= maxYear} onClick={() => selectYear(year + 1)}>›</button></div>
            <label className="dashboard-date">Choose date<input type="date" value={getDateKey(anchor)} onChange={e => { const date = new Date(`${e.target.value}T00:00:00`); if (e.target.value && Number.isFinite(date.getTime())) setAnchor(date); }} /></label>
            <div className="dashboard-switch" role="group" aria-label="Comparison period">{PERIODS.map(p => <button key={p} type="button" aria-pressed={granularity === p} onClick={() => setGranularity(p)}>{p}</button>)}</div></div></div>
        <div className="dashboard-metrics">
          {METRICS.map(({ key, label }) => {
            const delta = previous[key] > 0 ? (current[key] - previous[key]) / previous[key] * 100 : null;
            return <button type="button" key={key} className="dashboard-metric" data-active={metric === key} aria-pressed={metric === key} onClick={() => setMetric(key)}>
              <span>{label}</span><strong>{formatMetric(key, current[key])}</strong>
              <small>{!period.previousStart ? "No equivalent week last year" : <>{delta === null ? "No previous baseline" : `${delta >= 0 ? "+" : ""}${delta.toFixed(0)}%`} <span>· {formatMetric(key, previous[key])} prior</span></>}</small>
              {explore && <><Sparkline points={trend} metric={key} /><span className="explore-spark-label">Annual totals · {year - 5}–{year}</span><span className="sr-only">{trend.map(point => `${point.year}: ${formatMetric(key, point[key])}`).join("; ")}</span></>}
            </button>;
          })}
        </div>
        <p className="dashboard-caption">Select a metric to compare years below. Current periods include only recorded activities so far.</p>
      </section>

      {!explore && <DashboardGarmin period={period} />}

      <AnnualSummary activities={activities} segmentData={raw.segmentData || {}} gearName={gearName} metric={metric} year={year} onSelectYear={selectYear}
        onSelectPeriod={(date, mode) => { setAnchor(date); setGranularity(mode); }} formatMetric={formatMetric} units={units} explore={explore} />

      <div className="dashboard-bottom">
        <section className="dashboard-panel" aria-labelledby="dashboard-rides-title">
          <div className="dashboard-section-head"><div><span className="dashboard-eyebrow">GO THE DISTANCE</span><h2 id="dashboard-rides-title">Longest rides</h2><p>Ride activities matching your filters.</p></div>
            <div className="dashboard-ride-controls"><label>Year <select aria-label="Longest rides year" value={rideYear} onChange={e => { setRideYear(e.target.value === "all" ? "all" : Number(e.target.value)); setRideMode("year"); }}><option value="all">ALL</option>{!rideYears.includes(rideYear) && rideYear !== "all" && <option value={rideYear}>{rideYear}</option>}{rideYears.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
            <div className="dashboard-switch" role="group" aria-label="Longest rides view"><button type="button" aria-pressed={rideMode === "year"} onClick={() => setRideMode("year")}>{rideYear === "all" ? "ALL" : rideYear} top 10</button><button type="button" aria-pressed={rideMode === "winners"} onClick={() => setRideMode("winners")}>By year</button></div></div></div>
          {rides.length ? explore ? <>
            <ol className="explore-rides">{rides.map((a, i) => <li key={a.id}>
              <button type="button" className="explore-ride" aria-pressed={rideDetail?.id === a.id} onClick={() => setSelectedRide(a.id)}>
                <span className="dashboard-rank">{rideMode === "year" ? String(i + 1).padStart(2, "0") : new Date(a.start_date).getFullYear()}</span>
                <span className="explore-ride-main"><strong>{a.name || a.sport_type}</strong><span className="explore-ride-track"><span style={{ width: `${a.distance / maxRideDistance * 100}%` }} /></span></span>
                <span>{units.fmtDistance(a.distance)}</span>
              </button>
            </li>)}</ol>
            {rideDetail && <div className="explore-ride-detail"><span className="dashboard-eyebrow">SELECTED RIDE</span><strong><ActivityLink activity={rideDetail} /></strong><span>{formatDate(rideDetail.start_date)} · {gearName(rideDetail.gear_id)} · {units.fmtDistance(rideDetail.distance)} · {units.fmtElevation(rideDetail.total_elevation_gain)} elevation</span></div>}
          </> : <LongestRidesList rides={rides} mode={rideMode} gearName={gearName} units={units} /> : <p className="dashboard-empty">No rides match this view. Try another year or adjust your filters.</p>}
        </section>
        <section className="dashboard-panel dashboard-streaks" aria-labelledby="dashboard-streaks-title">
          <span className="dashboard-eyebrow">KEEP THE MOMENTUM</span><h2 id="dashboard-streaks-title">Streaks</h2><p>Across all matching activity history.</p>
          <div><span>Longest activity streak</span><strong>{comma(streaks.longestActivityStreak.length)} <small>days</small></strong><small>{formatDateRange(streaks.longestActivityStreak.start, streaks.longestActivityStreak.end)}</small></div>
          <div><span>Longest ride streak</span><strong>{comma(streaks.longestRideStreak.length)} <small>days</small></strong><small>{formatDateRange(streaks.longestRideStreak.start, streaks.longestRideStreak.end)}</small></div>
          <div><span>Current active-week streak</span><strong>{comma(streaks.currentWeekStreak.length)} <small>weeks</small></strong><small>At least one activity per week</small></div>
          {explore && milestone && <div className="explore-milestone"><span>Next distance milestone</span><strong>{units.fmtDistanceValue(milestone.target, 0)}</strong><small>{units.fmtDistanceValue(milestone.distance, 0)} across matching activities</small><progress max="1" value={milestone.progress} aria-label={`Progress to ${units.fmtDistanceValue(milestone.target, 0)}`} /><small>Progress within the current 1,000 {units.distUnit} interval</small></div>}
        </section>
      </div>
    </div>
  );
}

export function DashboardExplore() {
  return <Dashboard explore />;
}
