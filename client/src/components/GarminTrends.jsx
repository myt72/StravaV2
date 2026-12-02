import { useMemo, useState } from "react";
import { fetchGarminWellness } from "../lib/api.js";
import { aggregateGarminWellness } from "../lib/garminWellness.js";
import { comma } from "../lib/format.js";
import { Card, Segmented } from "./ui.jsx";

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
  const [loading, setLoading] = useState(false);
  const rows = useMemo(() => aggregateGarminWellness(data?.days || [], period), [data, period]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(await fetchGarminWellness());
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const value = (row, metric) => row[metric] == null ? "—" : <>
    {comma(Math.round(row[metric]))}
    <span className="small muted"> ({row.counts[metric]}/{row.days} days)</span>
  </>;

  return <Card title="Garmin wellness" right={data && <Segmented label="Garmin wellness period" value={period} options={periods} onChange={setPeriod} />}>
    <p className="hint">Daily wellness data is independent of Strava activity filters. Fetch or refresh it on Data &amp; Admin.</p>
    <button type="button" className="btn" disabled={loading} onClick={load}>{loading ? "Loading…" : data ? "Reload Garmin data" : "Load Garmin data"}</button>
    {error && <p className="notice error" role="alert">{error}</p>}
    {data && !rows.length && <p className="muted">No Garmin wellness data has been fetched yet.</p>}
    {rows.length > 0 && <>
      <p className="hint">Available dates: {data.days[0].date} to {data.days[data.days.length - 1].date}. Missing values are not counted as zero. Each value shows days with data / days returned by Garmin; periods may be incomplete. Intensity minutes count vigorous minutes twice.</p>
      <div className="table-wrap scroll-region tall" role="region" aria-label="Garmin wellness totals" tabIndex={0}>
        <table>
          <caption className="sr-only">Garmin wellness totals by {period}</caption>
          <thead><tr><th>{period === "week" ? "Week starting" : "Period"}</th><th className="r">Steps</th><th className="r">Floors climbed</th><th className="r">Intensity minutes</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.key}><td>{row.key}</td><td className="r num">{value(row, "steps")}</td><td className="r num">{value(row, "floors")}</td><td className="r num">{value(row, "intensity")}</td></tr>)}</tbody>
        </table>
      </div>
    </>}
  </Card>;
}
