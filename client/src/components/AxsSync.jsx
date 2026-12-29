import { useEffect, useRef, useState } from "react";
import { useAppData } from "../context/AppData.jsx";
import { fetchAxsStatus, matchAxsRide, saveAxsBikes, startAxs, stopAxs } from "../lib/api.js";
import { formatDateTime } from "../lib/format.js";
import { Card } from "./ui.jsx";

export default function AxsSync() {
  const { raw, bikes, gearName, reload } = useAppData();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const wasRunning = useRef(false);

  useEffect(() => {
    let active = true;
    let timer;
    async function update() {
      try {
        const next = await fetchAxsStatus();
        if (!active) return;
        setStatus(next);
      } catch (err) {
        if (!active) return;
        setError(err.message);
        // Retrying a rejected password would prompt again and trip the lockout.
        if (err.status === 401 || err.status === 429) return;
      }
      timer = setTimeout(update, 5000);
    }
    update();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (wasRunning.current && status && !status.running) reload({ quiet: true });
    wasRunning.current = Boolean(status?.running);
  }, [status, reload]);

  async function act(action, { refreshData = false } = {}) {
    setWorking(true);
    setError("");
    try {
      setStatus(await action());
      if (refreshData) await reload({ quiet: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setWorking(false);
    }
  }

  const selected = status?.bikes || [];
  const busy = working || Boolean(status?.running);
  const toggle = gid => act(() => saveAxsBikes(selected.includes(gid) ? selected.filter(id => id !== gid) : [...selected, gid]), { refreshData: true });
  const ambiguous = (raw?.activities || []).filter(a => selected.includes(a.gear_id) && raw.axs?.rides?.[a.id]?.status === "ambiguous");

  return <Card title="AXS shifting (from Garmin)" right={status?.running && <span className="nav-badge pulse">Running</span>}>
    <p className="small muted">Tick your SRAM AXS bikes, including retired ones, then run the backfill once. Only rides on these bikes are downloaded from Garmin. Later Refreshes import new rides automatically.</p>
    {status && !status.configured && <p className="notice">Configure a Garmin Personal API key on the server and restart it. See the setup instructions in the README.</p>}
    <fieldset className="toolbar" disabled={!status || busy}>
      <legend className="sr-only">AXS bikes</legend>
      {bikes.map(b => <label key={b.gid} className="check"><input type="checkbox" checked={selected.includes(b.gid)} onChange={() => toggle(b.gid)} /> {b.name}</label>)}
    </fieldset>
    <div className="toolbar">
      <button type="button" className="btn primary" disabled={!status?.configured || busy || !selected.length} onClick={() => act(() => startAxs("backfill"), { refreshData: true })}>
        {status?.running ? "Importing…" : "Backfill AXS data"}
      </button>
      <button type="button" className="btn" disabled={!status?.running} onClick={() => act(stopAxs)}>Stop</button>
    </div>
    {status?.running && status.progress.total > 0 && <progress value={status.progress.done} max={status.progress.total} aria-label="AXS import progress" />}
    {status?.message && <p className={status.failed ? "notice error" : "hint"} role="status">{status.message}</p>}
    {status?.backfilledAt && <p className="hint">Last backfill: {formatDateTime(status.backfilledAt)}. Run it again after adding a bike or changing the bike on older rides.</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {ambiguous.length > 0 && (
      <details>
        <summary>{ambiguous.length} ride{ambiguous.length === 1 ? " needs" : "s need"} a Garmin match</summary>
        <ul className="list small">
          {ambiguous.map(a => (
            <li key={a.id}>
              <p>{a.name} · {formatDateTime(a.start_date)} · {gearName(a.gear_id)}</p>
              <div className="toolbar">
                {raw.axs.rides[a.id].candidates.map(c => (
                  <button key={c.garminId} type="button" className="btn sm" disabled={busy}
                    onClick={() => act(() => matchAxsRide(String(a.id), c.garminId), { refreshData: true })}>
                    Use {c.name || c.garminId} ({formatDateTime(c.start)})
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </details>
    )}
  </Card>;
}
