import { useEffect, useMemo, useRef, useState } from "react";
import { fetchGarminWellness } from "../lib/api.js";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { aggregateGarminWellness, buildGarminRolling, formatGarminPeriod } from "../lib/garminWellness.js";
import { comma } from "../lib/format.js";
import { Card, ChartTip, DataTable, Segmented } from "./ui.jsx";

const charts = [
  { key: "steps", label: "Steps", color: "var(--chart-2)" },
  { key: "floors", label: "Floors climbed", color: "var(--chart-3, var(--chart-2))" },
  { key: "intensity", label: "Intensity minutes", color: "var(--chart-4, var(--chart-2))" }
];

const periods = [
  { value: "year", label: "Year" },
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "day", label: "Day" }
];

export default function GarminTrends() {
  const [data, setData] = useState(null);
  const [period, setPeriod] = useState("year");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(null);
  const rolling = useMemo(() => buildGarminRolling(data?.days || []), [data]);
  const rows = useMemo(() => aggregateGarminWellness(data?.days || [], period), [data, period]);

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

  const value = (row, metric) => row[metric] == null ? "—" : <>
    {comma(Math.round(row[metric]))}
    <span className="small muted"> ({row.counts[metric]}/{row.days} days)</span>
  </>;
  const columns = [
    { key: "key", label: period === "week" ? "Week starting" : "Period", render: row => formatGarminPeriod(row.key) },
    { key: "steps", label: "Steps", align: "r", render: row => value(row, "steps") },
    { key: "floors", label: "Floors climbed", align: "r", render: row => value(row, "floors") },
    { key: "intensity", label: "Intensity minutes", align: "r", render: row => value(row, "intensity") }
  ];

  return <Card title="Garmin wellness" right={data && <Segmented label="Garmin wellness period" value={period} options={periods} onChange={setPeriod} />}>
    <p className="hint">Daily wellness data is independent of Strava activity filters. Fetch or refresh it on Data &amp; Admin.</p>
    {loading && <p className="muted" role="status">Loading Garmin wellness…</p>}
    {error && <div className="notice error" role="alert">{error} <button type="button" className="btn sm" onClick={() => setAttempt(n => n + 1)}>Retry</button></div>}
    {!loading && !error && data && !rows.length && <p className="muted">No Garmin wellness data has been fetched yet. Use Data &amp; Admin to import it.</p>}
    {!loading && !error && rows.length > 0 && <>
      <p className="hint">Available dates: {formatGarminPeriod(data.days[0].date)} to {formatGarminPeriod(data.days[data.days.length - 1].date)}. Data before 2024 is not shown. Charts show rolling 12-month totals once a full year of data exists. Missing values are not counted as zero. Each value shows days with data / days returned by Garmin; periods may be incomplete. Intensity minutes count vigorous minutes twice.</p>
      {rolling.length > 0 && <div className="grid three">
        {charts.map(c => <Card key={c.key} title={`Rolling 12-month ${c.label.toLowerCase()}`}>
          <div className="chart-box compact" role="img" aria-label={`Rolling 12-month ${c.label.toLowerCase()}`}>
            <ResponsiveContainer>
              <BarChart data={rolling} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 12 }} width={56} tickFormatter={v => comma(Math.round(v))} />
                <Tooltip content={<ChartTip format={v => comma(Math.round(v))} />} cursor={{ fill: "var(--surface-hover)" }} />
                <Bar dataKey={c.key} name={c.label} fill={c.color} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>)}
      </div>}
      <DataTable columns={columns} rows={rows} rowKey={row => row.key} pageSize={50} caption={`Garmin wellness totals by ${period}`} />
    </>}
  </Card>;
}
