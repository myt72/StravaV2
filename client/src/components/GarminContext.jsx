import { useEffect, useMemo, useRef, useState } from "react";
import { fetchGarminWellness } from "../lib/api.js";
import { comma, formatDate } from "../lib/format.js";
import { aggregateGarminWellness, activityDateKey, buildWeekdayAverages, formatGarminPeriod, garminActivityDayComparison, garminDaysInPeriod, garminMonthlyComparison, garminPeriodTotals } from "../lib/garminWellness.js";
import { Card, DataTable } from "./ui.jsx";
import "../styles/garmin-context.css";

const metrics = [
  { key: "steps", label: "Steps" },
  { key: "floors", label: "Floors climbed" },
  { key: "intensity", label: "Intensity minutes" }
];
const whole = value => value == null ? "—" : comma(Math.round(value));

function hasSavedPassword() {
  try { return Boolean(localStorage.getItem("adminPw")); } catch { return false; }
}

export function useGarminData() {
  const [attempt, setAttempt] = useState(() => hasSavedPassword() ? 1 : 0);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef(null);

  useEffect(() => {
    if (!attempt) return;
    let active = true;
    setLoading(true);
    setError("");
    if (!request.current || request.current.attempt !== attempt) {
      request.current = { attempt, promise: fetchGarminWellness() };
    }
    request.current.promise.then(result => {
      if (active) setData(result);
    }).catch(err => {
      if (active) setError(err.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [attempt]);

  return { attempt, data, error, loading, load: () => setAttempt(n => n + 1) };
}

export function GarminDataContent({ state, children }) {
  const { attempt, data, error, loading, load } = state;
  if (!attempt) return <p className="hint">Garmin data requires the admin password. <button className="btn sm" type="button" onClick={load}>Load Garmin wellness</button></p>;
  if (loading || (!data && !error)) return <p className="muted" role="status">Loading Garmin wellness…</p>;
  if (error) return <p className="notice error" role="alert">{error} <button className="btn sm" type="button" onClick={load}>Retry</button></p>;
  if (!data.days?.length) return <p className="hint">No Garmin wellness data has been fetched. Import it on Data &amp; Admin.</p>;
  return children(data.days);
}

export function GarminData({ children }) {
  const state = useGarminData();
  return <GarminDataContent state={state}>{children}</GarminDataContent>;
}

function WellnessValues({ days, daily = false }) {
  const totals = garminPeriodTotals(days);
  return <div className="garmin-context-values">
    {metrics.map(({ key, label }) => <div key={key}>
      <span>{label}</span>
      <strong>{whole(totals[key])}</strong>
      <small>{totals.counts[key] ? daily ? "Daily total" : `${whole(totals[key] / totals.counts[key])} / day · ${totals.counts[key]} ${totals.counts[key] === 1 ? "day" : "days"} with data` : "No data"}</small>
    </div>)}
  </div>;
}

export function DashboardGarmin({ period }) {
  return <Card title={`Garmin wellness · ${period.label}`} className="garmin-context">
    <p className="hint">Daily wellness follows the selected calendar period, not activity, bike or range filters. Missing days and values are not zero; totals may be incomplete. Vigorous intensity minutes count twice. <a href="#/garmin">Open Garmin</a></p>
    <GarminData>{days => {
      const selected = garminDaysInPeriod(days, period.start, period.end);
      return selected.length ? <WellnessValues days={selected} /> : <p className="muted">No Garmin data for this period.</p>;
    }}</GarminData>
  </Card>;
}

function OptionalGarmin({ title, children }) {
  const [open, setOpen] = useState(false);
  return <details className="card garmin-context" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{title}</summary>
    {open && <GarminData>{children}</GarminData>}
  </details>;
}

function PatternContent({ days, activities }) {
  const comparison = useMemo(() => garminActivityDayComparison(days, activities), [days, activities]);
  const weekdays = useMemo(() => buildWeekdayAverages(days), [days]);
  const columns = [
    { key: "label", label: "Day" },
    { key: "average", label: "Average steps", align: "r", render: row => whole(row.average) },
    { key: "count", label: "Days with steps", align: "r", render: row => comma(row.count) }
  ];
  return <>
    <p className="hint">Based on all cached Strava activity dates, not the current filters. Activity dates use your browser’s local time zone, which may differ from Garmin’s calendar. Missing step values are excluded; an incomplete Strava cache can affect the comparison.</p>
    <DataTable columns={columns} rows={comparison} rowKey={row => row.key} caption="Average steps by Strava activity day" />
    <h3>Average steps by weekday</h3>
    <div className="garmin-weekdays">{weekdays.map(row => <div key={row.label}><span>{row.label}</span><strong>{whole(row.steps)}</strong></div>)}</div>
    <p className="hint">Averages include only days with step data. These are associations, not measurements of individual activities. <a href="#/garmin">Open Garmin</a></p>
  </>;
}

export function PatternsGarmin({ activities }) {
  return <OptionalGarmin title="Garmin wellness &amp; activity days">{days => <PatternContent days={days} activities={activities} />}</OptionalGarmin>;
}

function MonthlyContent({ days, activities, units }) {
  const rows = useMemo(() => garminMonthlyComparison(days, activities), [days, activities]);
  const columns = [
    { key: "key", label: "Month", render: row => formatGarminPeriod(row.key) },
    { key: "activityCount", label: "Strava activities", align: "r" },
    { key: "distance", label: "Strava distance", align: "r", render: row => units.fmtDistance(row.distance) },
    ...metrics.map(({ key, label }) => ({ key, label, align: "r", render: row => row[key] == null ? "—" : <>{whole(row[key])} <span className="small muted">({row.counts[key]} {row.counts[key] === 1 ? "day" : "days"})</span></> }))
  ];
  return <>
    <p className="hint">Strava columns reflect the current filters; Garmin columns include all available days and are independent of those filters. Months and totals may be incomplete. Missing Garmin values are not zero; vigorous intensity minutes count twice. <a href="#/garmin">Open Garmin</a></p>
    <DataTable columns={columns} rows={rows} rowKey={row => row.key} pageSize={12} caption="Monthly Strava and Garmin totals" empty="No data from 2024 onward." />
  </>;
}

export function TrendsGarmin({ activities, units }) {
  return <OptionalGarmin title="Garmin &amp; Strava monthly comparison">{days => <MonthlyContent days={days} activities={activities} units={units} />}</OptionalGarmin>;
}

export function ActivityGarmin({ activity }) {
  const key = activityDateKey(activity);
  return <section className="garmin-context-activity">
    <h3>Garmin wellness on this date</h3>
    <p className="hint">Daily totals, not measurements of this activity. The date uses your browser’s local time zone and may differ from Garmin’s calendar. Vigorous intensity minutes count twice.</p>
    <GarminData>{days => {
      const day = key && aggregateGarminWellness(days.filter(item => item.date === key), "day")[0];
      return day ? <><p className="hint">{formatDate(`${key}T00:00:00`)}</p><WellnessValues days={days.filter(item => item.date === key)} daily /></> : <p className="muted">No Garmin wellness data for this date.</p>;
    }}</GarminData>
  </section>;
}
