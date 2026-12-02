import { useEffect, useState } from "react";
import { fetchGarminWellness, startGarminWellness } from "../lib/api.js";
import { Card } from "./ui.jsx";
import { formatGarminPeriod } from "../lib/garminWellness.js";

export default function GarminFetch() {
  const [status, setStatus] = useState(null);
  const [startDate, setStartDate] = useState("");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let active = true;
    let timer;
    async function update() {
      try {
        const next = await fetchGarminWellness(true);
        if (!active) return;
        setStatus(next);
        setStartDate(current => current || next.sync?.startDate || "");
        setError("");
      } catch (err) {
        if (active) setError(err.message);
      }
      if (active) timer = setTimeout(update, 5000);
    }
    update();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  async function start(from = startDate) {
    setStarting(true);
    setError("");
    try {
      setStatus(await startGarminWellness(from));
    } catch (err) {
      setError(err.message);
    } finally {
      setStarting(false);
    }
  }

  return <Card title="Garmin wellness fetch">
    <p className="small muted">Fetch daily steps, floors climbed and intensity minutes, not Garmin activities. Choose the earliest date to import. See the Garmin page for the results.</p>
    {!status?.configured && status && <p className="notice">Configure a Garmin Personal API key on the server and restart it. See the setup instructions in the README.</p>}
    <div className="toolbar">
      <label>Start date <input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} /></label>
      <button type="button" className="btn primary" disabled={!status?.configured || status.running || starting || !startDate} onClick={() => start()}>
        {status?.running || starting ? "Fetching…" : "Fetch Garmin wellness"}
      </button>
      <button type="button" className="btn" disabled={!status?.configured || status.running || starting || !status.lastDate} onClick={() => start(status.lastDate)}
        title="Fetch only from the last saved date through today">
        Refresh{status?.lastDate ? ` since ${formatGarminPeriod(status.lastDate)}` : ""}
      </button>
    </div>
    {status?.message && <p className="hint" role="status">{status.message.replace(/\b\d{4}-\d{2}-\d{2}\b/g, formatGarminPeriod)}</p>}
    {status?.sync && <p className="hint">Requested {formatGarminPeriod(status.sync.startDate)} through {formatGarminPeriod(status.sync.endDate)}. {status.sync.nextDate <= status.sync.endDate ? `Next date: ${formatGarminPeriod(status.sync.nextDate)}. Retry with the same start date to resume.` : "Fetch complete."} {status.sync.lastUpdated && `Last saved: ${new Date(status.sync.lastUpdated).toLocaleString("en-US")}.`}</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
  </Card>;
}
