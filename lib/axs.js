/* SRAM AXS shifting data: finds the Garmin recording of each Strava ride on the chosen bikes,
 * downloads its FIT file and keeps a per-ride summary under cache.axs, keyed by Strava activity id. */
const { unzipSync } = require("fflate");
const { BASE, checkedFetch, fetchToken } = require("./garminWellness");

const DAY = 86400000;
const MATCH_WINDOW_MS = 5 * 60 * 1000;
const EXACT_MATCH_MS = 60 * 1000;
const RECHECK_DAYS = 30;
const PAGE_SIZE = 100;
const SAVE_EVERY = 10;
const MAX_CONSECUTIVE_ERRORS = 5;
const FINAL_STATUSES = new Set(["ok", "no_data"]);

function extractFit(buffer) {
  if (buffer.subarray(0, 2).toString() !== "PK") return buffer;
  const files = unzipSync(buffer, { filter: file => /\.fit$/i.test(file.name) });
  const [content] = Object.values(files);
  if (!content) throw new Error("Garmin download did not contain a FIT file.");
  return Buffer.from(content);
}

/* Time in gear runs from one gear event to the next, counting only while the ride timer is running. */
function summarizeEvents(events, endTime) {
  const gears = new Map();
  let shifts = 0;
  let current = null;
  let running = true;
  let since = null;

  const accumulate = time => {
    if (running && current && since != null && time > since) {
      const key = `${current.gear}:${current.teeth}`;
      const entry = gears.get(key) || { gear: current.gear, teeth: current.teeth, seconds: 0 };
      entry.seconds += (time - since) / 1000;
      gears.set(key, entry);
    }
    since = time;
  };

  let front = null;
  for (const event of events) {
    const time = new Date(event.timestamp).getTime();
    if (!Number.isFinite(time)) continue;
    if (event.event === "timer") {
      accumulate(time);
      running = event.eventType === "start";
    } else if (event.event === "rearGearChange" || event.event === "frontGearChange") {
      accumulate(time);
      const rear = Number.isFinite(event.rearGearNum) && event.rearGearNum > 0
        ? { gear: event.rearGearNum, teeth: event.rearGear > 0 ? event.rearGear : null }
        : current;
      const nextFront = event.frontGearNum > 0 ? event.frontGearNum : front;
      if (current && (rear.gear !== current.gear || nextFront !== front)) shifts++;
      current = rear;
      front = nextFront;
    }
  }
  if (!current) return null;
  if (endTime != null) accumulate(endTime);

  const list = [...gears.values()]
    .map(g => ({ ...g, seconds: Math.round(g.seconds) }))
    .sort((a, b) => a.gear - b.gear || a.teeth - b.teeth);
  return { shifts, seconds: list.reduce((sum, g) => sum + g.seconds, 0), gears: list };
}

/** Returns { shifts, seconds, gears } or null when the ride has no gear events. */
async function parseFit(buffer) {
  const { Decoder, Stream } = await import("@garmin/fitsdk");
  const decoder = new Decoder(Stream.fromBuffer(extractFit(buffer)));
  if (!decoder.isFIT()) throw new Error("Garmin download is not a valid FIT file.");
  const { messages, errors } = decoder.read();
  if (errors.length) throw new Error("Could not decode the FIT file.");
  const events = messages.eventMesgs || [];
  const last = list => (list?.length ? new Date(list[list.length - 1].timestamp).getTime() : null);
  return summarizeEvents(events, last(messages.sessionMesgs) ?? last(events));
}

function garminStart(activity) {
  return Date.parse(`${String(activity.startTimeGMT).replace(" ", "T")}Z`);
}

/** Matches by start time. Returns { match } or { candidates } (empty when Garmin has no recording). */
function matchActivity(ride, garminActivities) {
  const start = Date.parse(ride.start_date);
  const near = garminActivities.filter(g => Math.abs(garminStart(g) - start) <= MATCH_WINDOW_MS);
  if (near.length === 1) return { match: near[0] };
  const exact = near.filter(g => Math.abs(garminStart(g) - start) <= EXACT_MATCH_MS);
  return exact.length === 1 ? { match: exact[0] } : { candidates: near };
}

function emptyData() {
  return { bikes: [], rides: {}, backfilledAt: null, lastRunAt: null };
}

function selectPending(activities, data, mode) {
  const bikes = new Set(data.bikes);
  let since = -Infinity;
  if (mode === "refresh") {
    if (!data.backfilledAt) return [];
    since = Date.parse(data.lastRunAt || data.backfilledAt) - RECHECK_DAYS * DAY;
  }
  return activities.filter(a => bikes.has(a.gear_id)
    && !FINAL_STATUSES.has(data.rides[a.id]?.status)
    && Date.parse(a.start_date) >= since);
}

function createAxsSync({ apiKey, fetch, readCache, persist, pause = 500, now = () => new Date() }) {
  let data = null;
  let running = false;
  let stopRequested = false;
  let message = "";
  let failed = false;
  let progress = { done: 0, total: 0 };

  /* This module is the only writer of cache.axs; every cache save takes it from here. */
  function snapshot() {
    if (!data) {
      const stored = readCache()?.axs;
      if (!stored) return null;
      data = { ...emptyData(), ...stored };
    }
    return data;
  }

  function ensureData() {
    return snapshot() || (data = emptyData());
  }

  function status() {
    const current = snapshot() || emptyData();
    return {
      configured: Boolean(apiKey), running, message, failed, progress,
      bikes: current.bikes, backfilledAt: current.backfilledAt, lastRunAt: current.lastRunAt
    };
  }

  function requireIdle() {
    if (running) throw new Error("An AXS sync is already running.");
  }

  function setBikes(bikes) {
    requireIdle();
    if (!Array.isArray(bikes) || bikes.some(id => typeof id !== "string" || !/^[\w-]{1,32}$/.test(id))) {
      throw new Error("Choose bikes from the list.");
    }
    ensureData().bikes = [...new Set(bikes)];
    persist();
    return status();
  }

  async function connect() {
    const token = await fetchToken(fetch, apiKey);
    return path => checkedFetch(fetch, `${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  }

  async function listGarminActivities(get, rides) {
    const times = rides.map(r => Date.parse(r.start_date));
    const day = time => new Date(time).toISOString().slice(0, 10);
    const startDate = day(times.reduce((a, b) => Math.min(a, b)) - DAY);
    const endDate = day(times.reduce((a, b) => Math.max(a, b)) + DAY);
    const found = new Map();
    for (let offset = 0; ;) {
      const response = await get(`/activitylist-service/activities/search/activities?start=${offset}&limit=${PAGE_SIZE}&startDate=${startDate}&endDate=${endDate}`);
      const page = await response.json();
      if (!Array.isArray(page)) throw new Error("Garmin returned an unexpected activity list.");
      const before = found.size;
      for (const item of page) found.set(String(item.activityId), item);
      if (found.size === before) return [...found.values()];
      offset += page.length;
    }
  }

  async function importRide(get, garminId) {
    const response = await get(`/download-service/files/activity/${garminId}`);
    const summary = await parseFit(Buffer.from(await response.arrayBuffer()));
    return summary ? { status: "ok", garminId, ...summary } : { status: "no_data", garminId };
  }

  function record(rideId, entry) {
    data.rides[rideId] = { ...entry, checkedAt: now().toISOString() };
  }

  async function run(mode, rides) {
    let unsaved = 0;
    let errors = 0;
    try {
      const get = await connect();
      message = "Listing Garmin activities.";
      const garmin = await listGarminActivities(get, rides);
      let consecutive = 0;
      for (const ride of rides) {
        if (stopRequested) break;
        message = `Checking ride ${progress.done + 1} of ${rides.length}.`;
        const { match, candidates } = matchActivity(ride, garmin);
        if (!match) {
          record(ride.id, candidates.length
            ? { status: "ambiguous", candidates: candidates.map(g => ({ garminId: String(g.activityId), name: String(g.activityName || ""), start: new Date(garminStart(g)).toISOString() })) }
            : { status: "unmatched" });
        } else {
          try {
            record(ride.id, await importRide(get, String(match.activityId)));
            consecutive = 0;
          } catch (error) {
            if ([401, 403, 429].includes(error.status)) throw error;
            record(ride.id, { status: "error", error: error.message });
            errors++;
            if (++consecutive >= MAX_CONSECUTIVE_ERRORS) throw error;
          }
          if (pause) await new Promise(resolve => setTimeout(resolve, pause));
        }
        progress.done++;
        if (++unsaved >= SAVE_EVERY) {
          persist();
          unsaved = 0;
        }
      }
      if (stopRequested) {
        message = "AXS sync stopped. Start the backfill again to continue.";
      } else {
        data.lastRunAt = now().toISOString();
        if (mode === "backfill") data.backfilledAt = data.lastRunAt;
        unsaved++;
        message = `AXS sync complete: ${progress.done} ride${progress.done === 1 ? "" : "s"} checked${errors ? `, ${errors} failed` : ""}.`;
      }
    } catch (error) {
      failed = true;
      message = error.message || "AXS sync failed.";
    } finally {
      try {
        if (unsaved) persist();
      } catch (error) {
        failed = true;
        message = `Could not save AXS data: ${error.message}`;
      }
      running = false;
    }
  }

  function start(mode = "backfill") {
    requireIdle();
    const current = ensureData();
    // A refresh before setup is a no-op so that ordinary Strava refreshes stay quiet.
    if (mode === "refresh" && (!apiKey || !current.backfilledAt)) return status();
    if (!apiKey) throw new Error("Configure a Garmin Personal API key and restart the server first.");
    if (!current.bikes.length) throw new Error("Choose at least one AXS bike first.");
    const rides = selectPending(readCache()?.activities || [], current, mode);
    failed = false;
    progress = { done: 0, total: rides.length };
    if (!rides.length) {
      message = "AXS data is up to date.";
      if (mode === "backfill") {
        current.backfilledAt = current.lastRunAt = now().toISOString();
        persist();
      }
      return status();
    }
    running = true;
    stopRequested = false;
    message = "Connecting to Garmin.";
    void run(mode, rides);
    return status();
  }

  function stop() {
    if (running) stopRequested = true;
    return status();
  }

  /** Imports a user-chosen Garmin recording for a ride that could not be matched automatically. */
  async function resolve(rideId, garminId) {
    requireIdle();
    const entry = snapshot()?.rides[rideId];
    if (!entry?.candidates?.some(c => c.garminId === garminId)) throw new Error("Choose one of the listed Garmin activities.");
    running = true;
    try {
      record(rideId, await importRide(await connect(), garminId));
      persist();
    } finally {
      running = false;
    }
    return status();
  }

  return { snapshot, status, setBikes, start, stop, resolve };
}

module.exports = { createAxsSync, matchActivity, parseFit, selectPending };
