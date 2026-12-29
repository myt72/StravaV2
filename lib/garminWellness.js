const fs = require("fs");

const BASE = "https://personal.connectapi.garmin.com";
const DAY = 86400000;
const CHUNK_DAYS = 31;

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(date, count) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
}

function numeric(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function normalize(payload, start, end) {
  if (!payload || !Array.isArray(payload.data)) throw new Error("Garmin returned an unexpected daily summary response.");
  const dates = new Set();
  return payload.data.map(item => {
    const date = item?.calendarDate;
    if (!validDate(date) || date < start || date > end || dates.has(date)) {
      throw new Error("Garmin returned invalid or duplicate daily summary dates.");
    }
    dates.add(date);
    return {
      date,
      steps: numeric(item.movement?.steps?.value),
      floors: numeric(item.movement?.floorsAscended?.value),
      moderate: numeric(item.intensityMinutes?.moderate),
      vigorous: numeric(item.intensityMinutes?.vigorous)
    };
  });
}

function localToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function checkedFetch(fetch, url, options) {
  let response;
  try {
    response = await fetch(url, { ...options, timeout: 30000 });
  } catch {
    throw new Error("Could not reach Garmin. Check the connection and retry.");
  }
  if (!response.ok) {
    const retry = response.status === 429 ? " Garmin rate limit reached; wait and retry." : "";
    throw Object.assign(new Error(`Garmin request failed (HTTP ${response.status}).${retry}`), { status: response.status });
  }
  return response;
}

async function fetchToken(fetch, apiKey) {
  const response = await checkedFetch(fetch, `${BASE}/personalapitoken-service/personal-api/personal-api-key/token`, {
    method: "POST", headers: { Authorization: `ApiKey ${apiKey}` }
  });
  const token = (await response.text()).trim();
  if (!token || /\s/.test(token)) throw new Error("Garmin returned an invalid access token.");
  return token;
}

function createGarminWellness({ file, apiKey, fetch, today = localToday }) {
  let running = false;
  let message = "";

  function load() {
    if (!fs.existsSync(file)) return { days: [], sync: null };
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(data.days)) throw new Error("Garmin wellness cache is invalid.");
    return data;
  }

  function save(data) {
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(temp, file);
  }

  function status() {
    const data = load();
    const lastDate = data.days.length ? data.days[data.days.length - 1].date : null;
    return { configured: Boolean(apiKey), running, message, sync: data.sync, lastDate, days: data.days };
  }

  async function run(startDate, endDate, nextDate) {
    try {
      const token = await fetchToken(fetch, apiKey);

      while (nextDate <= endDate) {
        const chunkEnd = [addDays(nextDate, CHUNK_DAYS - 1), endDate].sort()[0];
        message = `Fetching ${nextDate} through ${chunkEnd}.`;
        const url = new URL(`${BASE}/usersummary-service/v2/dailysummaries`);
        url.searchParams.set("startDate", nextDate);
        url.searchParams.set("endDate", chunkEnd);
        const response = await checkedFetch(fetch, url.toString(), { headers: { Authorization: `Bearer ${token}` } });
        let payload;
        try {
          payload = await response.json();
        } catch {
          throw new Error("Garmin returned an invalid daily summary response.");
        }
        const days = normalize(payload, nextDate, chunkEnd);
        const data = load();
        data.days = data.days.filter(day => day.date < nextDate || day.date > chunkEnd).concat(days).sort((a, b) => a.date.localeCompare(b.date));
        nextDate = addDays(chunkEnd, 1);
        data.sync = { startDate, endDate, nextDate, lastUpdated: new Date().toISOString() };
        save(data);
      }
      message = "Garmin wellness fetch complete.";
    } catch (error) {
      message = error.message || "Garmin wellness fetch failed.";
    } finally {
      running = false;
    }
  }

  function start(startDate) {
    if (running) throw new Error("A Garmin fetch is already running.");
    if (!apiKey) throw new Error("Configure a Garmin Personal API key and restart the server first.");
    const endDate = today();
    if (!validDate(startDate) || startDate > endDate) throw new Error("Choose a valid start date no later than today.");
    const data = load();
    const previous = data.sync;
    const nextDate = previous?.startDate === startDate && previous.nextDate <= previous.endDate
      ? previous.nextDate : startDate;
    data.sync = { startDate, endDate, nextDate, lastUpdated: previous?.lastUpdated || null };
    save(data);
    running = true;
    message = "Connecting to Garmin.";
    void run(startDate, endDate, nextDate);
    return status();
  }

  return { start, status };
}

module.exports = { createGarminWellness, normalize, validDate, BASE, checkedFetch, fetchToken };
