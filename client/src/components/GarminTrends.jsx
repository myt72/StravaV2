import { useEffect, useMemo, useRef, useState } from "react";
import { fetchGarminWellness } from "../lib/api.js";
import { aggregateGarminWellness, formatGarminPeriod } from "../lib/garminWellness.js";
import { comma } from "../lib/format.js";
import { Card, DataTable, Segmented } from "./ui.jsx";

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
      <p className="hint">Available dates: {formatGarminPeriod(data.days[0].date)} to {formatGarminPeriod(data.days[data.days.length - 1].date)}. Missing values are not counted as zero. Each value shows days with data / days returned by Garmin; periods may be incomplete. Intensity minutes count vigorous minutes twice.</p>
      <DataTable columns={columns} rows={rows} rowKey={row => row.key} pageSize={50} caption={`Garmin wellness totals by ${period}`} />
    </>}
  </Card>;
}
