import { useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetchGarminWellness } from "../lib/api.js";
import {
  aggregateGarminWellness, bestPeriods, buildGarminRolling, buildWeekdayAverages, formatGarminPeriod,
  summarizeGarminWellness
} from "../lib/garminWellness.js";
import { comma } from "../lib/format.js";
import { Card, ChartTip, DataTable, PageHead, Segmented } from "../components/ui.jsx";
import GarminHighlights, { GARMIN_METRICS as METRIC_INFO } from "../components/GarminHighlights.jsx";

const periods = [
  { value: "year", label: "Year" },
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "day", label: "Day" }
];

const whole = value => value == null ? "—" : comma(Math.round(value));
const compact = value => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
function RollingChart({ data, info }) {
  return <Card title={`Rolling 12-month ${info.label.toLowerCase()}`}>
    <div className="chart-box compact" role="img" aria-label={`Rolling 12-month ${info.label.toLowerCase()}`}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 12 }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 12 }} width={48} tickFormatter={compact} />
          <Tooltip content={<ChartTip format={whole} />} cursor={{ fill: "var(--surface-hover)" }} />
          <Bar dataKey={info.key} name={info.label} fill={info.color} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  </Card>;
}

export default function Garmin() {
  const [data, setData] = useState(null);
  const [period, setPeriod] = useState("year");
  const [weekdayMetric, setWeekdayMetric] = useState("steps");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(null);
  const days = data?.days || [];
  const rows = useMemo(() => aggregateGarminWellness(days, period), [data, period]);
  const best = useMemo(() => bestPeriods(rows), [rows]);
  const bestAvg = useMemo(() => bestPeriods(rows, "avg"), [rows]);
  const rolling = useMemo(() => buildGarminRolling(days), [data]);
  const summary = useMemo(() => summarizeGarminWellness(days), [data]);
  const weekdays = useMemo(() => buildWeekdayAverages(days), [data]);

  useEffect(() => {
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

  const star = <span className="garmin-star" role="img" aria-label="best">★</span>;
  const total = (row, metric) => row[metric] == null ? "—" : <>
    {best[metric] === row.key && star}{whole(row[metric])}
    <span className="small muted"> ({row.counts[metric]}/{row.days} days)</span>
  </>;
  const average = (row, metric) => row.avg[metric] == null ? "—" : <>{bestAvg[metric] === row.key && star}{whole(row.avg[metric])}</>;
  const columns = [
    { key: "key", label: period === "week" ? "Week starting" : "Period", render: row => formatGarminPeriod(row.key) },
    ...METRIC_INFO.flatMap(({ key, label }) => [
      { key, label, align: "r", render: row => total(row, key), cellClass: row => best[key] === row.key ? "garmin-best" : "" },
      { key: `${key}Avg`, label: `${label} / day`, align: "r", value: row => row.avg[key], render: row => average(row, key), cellClass: row => bestAvg[key] === row.key ? "garmin-best" : "" }
    ])
  ];
  const weekdayInfo = METRIC_INFO.find(m => m.key === weekdayMetric);

  return <div className="content">
    <PageHead title="Garmin wellness">
      Daily steps, floors climbed and intensity minutes from Garmin, independent of Strava filters. Fetch or refresh the data on Data &amp; Admin.
    </PageHead>
    {loading && <p className="muted" role="status">Loading Garmin wellness…</p>}
    {error && <div className="notice error" role="alert">{error} <button type="button" className="btn sm" onClick={() => setAttempt(n => n + 1)}>Retry</button></div>}
    {!loading && !error && data && !summary && <p className="muted">No Garmin wellness data from 2024 onward has been fetched yet. Use Data &amp; Admin to import it.</p>}
    {!loading && !error && summary && <>
      <GarminHighlights summary={summary} />

      {rolling.length > 0 && <div className="grid three">
        {METRIC_INFO.map(info => <RollingChart key={info.key} data={rolling} info={info} />)}
      </div>}

      <Card title="Average by weekday" right={<Segmented label="Weekday metric" value={weekdayMetric}
        options={METRIC_INFO.map(m => ({ value: m.key, label: m.label }))} onChange={setWeekdayMetric} />}>
        <div className="chart-box compact" role="img" aria-label={`Average ${weekdayInfo.label.toLowerCase()} by weekday`}>
          <ResponsiveContainer>
            <BarChart data={weekdays} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} width={48} tickFormatter={compact} />
              <Tooltip content={<ChartTip format={whole} />} cursor={{ fill: "var(--surface-hover)" }} />
              <Bar dataKey={weekdayMetric} name={weekdayInfo.label} fill={weekdayInfo.color} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card title="Totals" right={<Segmented label="Garmin wellness period" value={period} options={periods} onChange={setPeriod} />}>
        <p className="hint">Available dates: {formatGarminPeriod(summary.first)} to {formatGarminPeriod(summary.last)}; data before 2024 is not shown. ★ marks the best period for each column. Missing values are not counted as zero. Totals show days with data / days returned by Garmin, so incomplete periods rank lower in totals; per-day averages compare them fairly. Intensity minutes count vigorous minutes twice.</p>
        <DataTable columns={columns} rows={rows} rowKey={row => row.key} pageSize={50} caption={`Garmin wellness totals by ${period}`} />
      </Card>
    </>}
  </div>;
}
