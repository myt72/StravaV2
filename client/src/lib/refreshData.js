import { fetchGarminWellness, startGarminWellness } from "./api.js";
import { formatGarminPeriod } from "./garminWellness.js";

const formatMessage = message => message.replace(/\b\d{4}-\d{2}-\d{2}\b/g, formatGarminPeriod);

export async function refreshData(pull, report, {
  getGarmin = () => fetchGarminWellness(true),
  startGarmin = startGarminWellness,
  wait = () => new Promise(resolve => setTimeout(resolve, 5000))
} = {}) {
  report({ type: "info", text: "Strava: refreshing… Garmin wellness: waiting." });
  let strava;
  try {
    strava = await pull("refresh");
  } catch (error) {
    strava = { type: "error", text: error.message || "refresh failed." };
  }
  const stravaText = `Strava: ${strava.text}`;
  const finish = (type, text) => ({ type: strava.type === "error" || type === "error" ? "error" : "success", text: `${stravaText} Garmin wellness: ${text}` });

  try {
    report({ type: "info", text: `${stravaText} Garmin wellness: checking refresh status…` });
    let status = await getGarmin();
    if (!status.configured) return finish("error", "not configured. Set a Garmin Personal API key on Data & Admin.");
    if (status.running) return finish("error", "a fetch is already running; check Data & Admin for progress.");
    if (!status.lastDate) return finish("error", "no saved date. Run an initial fetch on Data & Admin.");
    const from = formatGarminPeriod(status.lastDate);
    report({ type: "info", text: `${stravaText} Garmin wellness: refreshing since ${from}…` });
    status = await startGarmin(status.lastDate);
    while (status.running) {
      if (status.message) report({ type: "info", text: `${stravaText} Garmin wellness: ${formatMessage(status.message)}` });
      await wait();
      status = await getGarmin();
    }
    if (!status.sync?.nextDate || !status.sync?.endDate || status.sync.nextDate <= status.sync.endDate) {
      return finish("error", formatMessage(status.message || "refresh did not complete; check Data & Admin."));
    }
    return finish("success", `refresh since ${from} complete. ${formatMessage(status.message || "")}`.trim());
  } catch (error) {
    return finish("error", error.message || "refresh failed.");
  }
}
