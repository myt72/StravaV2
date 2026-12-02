import { Fragment, useMemo } from "react";
import { useAppData } from "../context/AppData.jsx";
import { getMetrics, buildHeadline, buildKpis, buildRecentPeriodStats, buildYearComparison } from "../lib/analytics.js";
import { comma, formatDate, formatDateRange, formatDuration, formatDurationGrouped } from "../lib/format.js";
import { useUnits } from "../context/Units.jsx";
import { navigate } from "../lib/router.js";
import { usePersistentState } from "../lib/storage.js";
import { ActivityLink, Card, Empty, PageHead, Segmented } from "../components/ui.jsx";
import Heatmap from "../components/Heatmap.jsx";
import PeriodGrid from "../components/PeriodGrid.jsx";
import { GarminData } from "../components/GarminContext.jsx";
import GarminHighlights from "../components/GarminHighlights.jsx";
import { summarizeGarminWellness } from "../lib/garminWellness.js";

export const METRIC_OPTIONS = [
  { value: "distance", label: "Distance" },
  { value: "moving_time", label: "Time" },
  { value: "elevation", label: "Elevation" },
  { value: "count", label: "Activities" }
];

const GRANULARITY_OPTIONS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
  { value: "year", label: "Year" }
];

const SPORT_LABELS = { Ride: "Bike", Swim: "Swim", Walk: "Walk" };
const COMPARISON_METRICS = ["distance", "elevation", "moving_time", "count"];

const Delta = ({ value }) => (
  value == null ? <span className="muted">n/a</span> :
  <span className={value >= 0 ? "positive" : "negative"}>{value >= 0 ? "▲ +" : "▼ "}{value.toFixed(0)}%</span>
);

function OverviewGarminHighlights({ days }) {
  const summary = useMemo(() => summarizeGarminWellness(days), [days]);
  return summary ? <GarminHighlights summary={summary} /> : <p className="muted">No Garmin wellness data from 2024 onward has been fetched yet.</p>;
}

function OverviewGarmin() {
  return <section aria-labelledby="overview-garmin-heading">
    <h2 id="overview-garmin-heading">Garmin wellness</h2>
    <p className="hint">All cached wellness data from 2024 onward, independent of Strava filters. <a href="#/garmin">Open Garmin</a></p>
    <GarminData>{days => <OverviewGarminHighlights days={days} />}</GarminData>
  </section>;
}

export default function Overview() {
  const { filtered, insights, primaryMetric, setPrimaryMetric, gearName } = useAppData();
  const units = useUnits();
  const METRICS = getMetrics(units);
  const activities = filtered.activities;
  const [storedGranularity, setGranularity] = usePersistentState("calendarGranularity", "day");
  const granularity = GRANULARITY_OPTIONS.some(o => o.value === storedGranularity) ? storedGranularity : "day";

  const kpis = useMemo(() => buildKpis(activities, filtered.gearTotals), [activities, filtered.gearTotals]);
  const recent = useMemo(() => buildRecentPeriodStats(activities), [activities]);
  const yoy = useMemo(() => buildYearComparison(activities, new Date(), units), [activities, units]);
  const recentValues = {
    distance: { value: recent.distance, delta: recent.distanceDelta, fmt: units.fmtDistance },
    elevation: { value: recent.elevation, delta: recent.elevationDelta, fmt: units.fmtElevation },
    moving_time: { value: recent.time, delta: recent.timeDelta, fmt: formatDurationGrouped },
    count: { value: recent.count, delta: recent.countDelta, fmt: comma }
  };
  const headline = useMemo(() => buildHeadline(filtered, insights, primaryMetric, units), [filtered, insights, primaryMetric, units]);
  const latest = useMemo(
    () => [...activities].sort((a, b) => new Date(b.start_date) - new Date(a.start_date)).slice(0, 8),
    [activities]
  );

  const cards = [
    { id: "count", label: "Activities", value: comma(kpis.count) },
    { id: "distance", label: "Distance", value: units.fmtDistance(kpis.distance) },
    { id: "moving_time", label: "Moving time", value: formatDurationGrouped(kpis.movingTime) },
    { id: "elevation", label: "Elevation", value: units.fmtElevation(kpis.elevation) }
  ];

  if (!activities.length) {
    return <div className="content"><PageHead title="Overview" /><Empty>No activities match the current filters.</Empty><OverviewGarmin /></div>;
  }

  return (
    <div className="content">
      <PageHead title="Overview"
        right={(
          <div className="toolbar"><span className="muted small">Primary metric</span>
            <Segmented label="Primary metric" value={primaryMetric} options={METRIC_OPTIONS} onChange={setPrimaryMetric} />
          </div>
        )}>
        {comma(activities.length)} activities across {Object.keys(filtered.gearTotals).length} bike profiles in the current view.
      </PageHead>

      <p className="headline">{headline}</p>

      <div className="grid kpis">
        {cards.map(c => (
          <div key={c.id} className={`card kpi ${primaryMetric === c.id ? "primary" : ""}`}>
            <div className="kpi-label">{c.label}</div>
            <div className="kpi-value num">{c.value}</div>
            {primaryMetric === c.id && <div className="kpi-sub">Primary metric</div>}
          </div>
        ))}
      </div>

      <div className="grid three">
        <Card title={`${yoy.thisYear} vs ${yoy.lastYear} (same period)`}>
          {yoy.rows.map(r => (
            <Fragment key={r.metric}>
              <div className="stat-row">
                <span>{METRICS[r.metric].label}</span>
                <span className="num"><strong>{METRICS[r.metric].fmt(r.current)}</strong> <span className="muted small">vs {METRICS[r.metric].fmt(r.previous)}</span> <Delta value={r.delta} /></span>
              </div>
              {r.metric === "count" && yoy.sports.map(s => (
                <div className="stat-row small" key={s.sport} style={{ paddingLeft: 16 }}>
                  <span className="muted">{SPORT_LABELS[s.sport]}</span>
                  <span className="num"><strong>{comma(s.current)}</strong> <span className="muted small">vs {comma(s.previous)}</span></span>
                </div>
              ))}
            </Fragment>
          ))}
        </Card>
        <Card title="Last 30 days">
          {COMPARISON_METRICS.map(metric => {
            const r = recentValues[metric];
            return (
              <div className="stat-row" key={metric}>
                <span>{METRICS[metric].label}</span>
                <span className="num"><strong>{r.fmt(r.value)}</strong> <Delta value={r.delta} /></span>
              </div>
            );
          })}
          <p className="hint">Change vs the prior 30 days.</p>
        </Card>
        <Card title="Streaks & context">
          <div className="stat-row"><span>Longest ride streak</span><span className="num"><strong>{comma(kpis.longestRideStreak.length)} days</strong></span></div>
          <p className="hint" style={{ marginTop: 0 }}>{formatDateRange(kpis.longestRideStreak.start, kpis.longestRideStreak.end)}</p>
          <div className="stat-row"><span>Longest activity streak</span><span className="num"><strong>{comma(kpis.longestActivityStreak.length)} days</strong></span></div>
          <p className="hint" style={{ marginTop: 0 }}>{(kpis.longestActivityStreak.length / 7).toFixed(1)} weeks · {formatDateRange(kpis.longestActivityStreak.start, kpis.longestActivityStreak.end)}</p>
          <div className="stat-row"><span>Current week streak</span><span className="num"><strong>{comma(kpis.currentWeekStreak.length)} {kpis.currentWeekStreak.length === 1 ? "week" : "weeks"}</strong></span></div>
          <p className="hint" style={{ marginTop: 0 }}>{formatDateRange(kpis.currentWeekStreak.start, kpis.currentWeekStreak.end)}</p>
          <div className="stat-row"><span>Longest off-bike streak</span><span className="num"><strong>{comma(kpis.longestOffBikeStreak.length)} days</strong></span></div>
          <p className="hint" style={{ marginTop: 0 }}>{formatDateRange(kpis.longestOffBikeStreak.start, kpis.longestOffBikeStreak.end)}</p>
        </Card>
      </div>

      <OverviewGarmin />

      <Card title={`Activity calendar · ${METRICS[primaryMetric].label.toLowerCase()}`}
        right={<Segmented label="Calendar granularity" value={granularity} options={GRANULARITY_OPTIONS} onChange={setGranularity} />}>
        {granularity === "day"
          ? <Heatmap activities={activities} metric={primaryMetric} onSelectDay={date => navigate("/activities", { date })} />
          : <PeriodGrid activities={activities} metric={primaryMetric} granularity={granularity} onSelect={params => navigate("/activities", params)} />}
      </Card>

      <Card title="Recent activities" right={<a className="btn sm" href="#/activities">All activities</a>}>
        <ul className="list">
          {latest.map(a => (
            <li key={a.id}>
              <div className="list-btn" style={{ cursor: "default" }}>
                <span><ActivityLink activity={a} /><br /><span className="muted small">{formatDate(a.start_date)} · {a.sport_type} · {gearName(a.gear_id)}</span></span>
                <span className="num small" style={{ textAlign: "right" }}>
                  {units.fmtDistance(a.distance)} · {units.fmtElevation(a.total_elevation_gain)} · {formatDuration(a.moving_time)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
