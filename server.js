const express = require("express");
const fetch = require("node-fetch");
const cors = require("cors");
const fs = require("fs");
const crypto = require("crypto");
const { client_id, client_secret, admin_password, garmin_personal_api_key, redirect_uri, port, bike_types, applyBikeTypes, findUnmatchedBikeTypes } = require("./config");
const routeMatching = require("./lib/routeMatching");
const segmentRanks = require("./lib/segmentRanks");
const segmentDetails = require("./lib/segmentDetails");
const segmentEfforts = require("./lib/segmentEfforts");
const targetSegment = require("./lib/targetSegment");
const fullEfforts = require("./lib/fullEfforts");
const { applyClimbCategory } = require("./lib/climbCategory");
const elapsedBackfill = require("./lib/elapsedBackfill");
const engagementBackfill = require("./lib/engagementBackfill");
const photoBackfill = require("./lib/photoBackfill");
const { findChangedActivities } = require("./lib/activitySync");
const { stravaActivityId } = require("./lib/stravaIds");
const { createGarminWellness } = require("./lib/garminWellness");
const { createAxsSync } = require("./lib/axs");
const { staticCacheOptions } = require("./lib/staticCache");
const { createYearEndArtRouter } = require("./lib/yearEndArt");

const app = express();
app.use(cors());
app.use(express.json());

let access_token = null;
let refresh_token = null;
let targetSegmentRunning = false;
let activeAnalyticsPulls = 0;

app.use((req, res, next) => {
  if (targetSegmentRunning && (
    (req.method === "POST" && (/^\/api\/.*(?:backfill|segment|recompute).*\/start$/.test(req.path) || req.path === "/api/matched-rides/recompute"))
    || (req.method === "GET" && req.path === "/api/analytics")
  )) {
    return res.status(409).json({ error: "A segment fetch is in progress. Try again when it finishes." });
  }
  next();
});

const CACHE_FILE = "./cache.json";
const garminWellness = createGarminWellness({
  file: require("path").join(__dirname, "garmin-wellness.json"),
  apiKey: garmin_personal_api_key,
  fetch
});
const axsSync = createAxsSync({
  apiKey: garmin_personal_api_key,
  fetch,
  readCache: () => loadCache(),
  persist: () => {
    const cache = loadCache();
    if (!cache) throw new Error("No activity cache available. Pull activities first.");
    saveCache(cache, { skipClusters: true });
  }
});

/* Rate limit tracking */
let rateLimitRemaining = 600;
let rateLimitLimit = 600;
let rateLimitShortRemaining = 600;
let rateLimitShortLimit = 600;
let requestCount = 0;

/* Background PR backfill job state */
let prBackfillJob = {
  running: false,
  stopRequested: false,
  startedAt: null,
  lastRunAt: null,
  nextRetryAt: null,
  mode: "idle",
  message: "Idle",
  totalEligible: 0,
  remaining: 0,
  nextIndex: 0,
  fetchedThisRun: 0,
  processed: 0,
  completed: false,
  batchSize: 25,
  reserve: 25,
  idlePasses: 0
};

/* Background geo backfill job state (re-pages /athlete/activities to add summary_polyline + start/end latlng) */
let geoBackfillJob = {
  running: false,
  stopRequested: false,
  startedAt: null,
  lastRunAt: null,
  nextRetryAt: null,
  mode: "idle",
  message: "Idle",
  page: 1,
  pagesDone: 0,
  reserve: 25
};

/* Background elapsed_time backfill job state (re-pages /athlete/activities to add elapsed_time) */
let elapsedBackfillJob = {
  running: false,
  stopRequested: false,
  startedAt: null,
  lastRunAt: null,
  nextRetryAt: null,
  mode: "idle",
  message: "Idle",
  lastError: null,
  reserve: 25
};

/* Background engagement (kudos/comments/photo counts) backfill job state (re-pages /athlete/activities to add counts) */
let engagementBackfillJob = {
  running: false,
  stopRequested: false,
  startedAt: null,
  lastRunAt: null,
  nextRetryAt: null,
  mode: "idle",
  message: "Idle",
  lastError: null,
  refresh: false,
  maxPages: engagementBackfill.DEFAULT_REFRESH_PAGES,
  refreshPage: 1,
  reserve: 25
};

/* Background photo count backfill job state (one GET /activities/{id} per activity; counts only, never images) */
let photoBackfillJob = {
  running: false,
  stopRequested: false,
  startedAt: null,
  lastRunAt: null,
  nextRetryAt: null,
  mode: "idle",
  message: "Idle",
  lastError: null,
  scope: "all", // "all" (every unverified), "recent" (unverified among newest N), "recheck" (newest N even if verified)
  maxActivities: photoBackfill.DEFAULT_RECENT_CHECK,
  doneIds: new Set(),
  checkedThisRun: 0,
  reserve: 25
};

/* Background segment leaderboard backfill job state (one leaderboard request per candidate segment) */
let segmentRankJob = {
  running: false,
  stopRequested: false,
  startedAt: null,
  lastRunAt: null,
  nextRetryAt: null,
  mode: "idle",
  message: "Idle",
  lastError: null,
  refresh: false,
  maxAgeDays: segmentRanks.DEFAULT_MAX_AGE_DAYS,
  checkedThisRun: 0,
  batchSize: 20,
  reserve: 25
};

/* Background segment detail backfill job state (one /segments/{id} request per segment) */
let segmentDetailJob = {
  running: false,
  stopRequested: false,
  startedAt: null,
  lastRunAt: null,
  nextRetryAt: null,
  mode: "idle",
  message: "Idle",
  lastError: null,
  refresh: false,
  checkedThisRun: 0,
  batchSize: 20,
  reserve: 25
};

/* Background per-segment effort backfill job state (GET /segment_efforts, fills efforts the activity detail omitted) */
let segmentEffortJob = {
  running: false,
  stopRequested: false,
  startedAt: null,
  lastRunAt: null,
  nextRetryAt: null,
  mode: "idle",
  message: "Idle",
  lastError: null,
  refresh: false,
  minTries: segmentEfforts.DEFAULT_MIN_TRIES,
  checkedThisRun: 0,
  addedThisRun: 0,
  batchSize: 10,
  reserve: 25
};

/* ----------------- ADMIN PASSWORD PROTECTION ----------------- */
const ADMIN_FAIL_LIMIT = 10;
const ADMIN_FAIL_WINDOW_MS = 15 * 60 * 1000;
const adminFailures = new Map(); // ip -> { count, resetAt }

function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function requireAdmin(req, res, next) {
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || "unknown";
  const now = Date.now();
  let entry = adminFailures.get(ip);
  if (entry && entry.resetAt <= now) {
    adminFailures.delete(ip);
    entry = null;
  }
  if (entry && entry.count >= ADMIN_FAIL_LIMIT) {
    res.set("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
    return res.status(429).json({ error: "Too many failed attempts. Try again later." });
  }

  const supplied = req.get("x-admin-password") || "";
  if (!admin_password || !safeEqual(supplied, admin_password)) {
    if (!entry) {
      entry = { count: 0, resetAt: now + ADMIN_FAIL_WINDOW_MS };
      adminFailures.set(ip, entry);
    }
    entry.count += 1;
    return res.status(401).json({ error: "Unauthorized" });
  }
  adminFailures.delete(ip);
  next();
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, e] of adminFailures) if (e.resetAt <= now) adminFailures.delete(ip);
}, ADMIN_FAIL_WINDOW_MS).unref();

/* ----------------- CACHE BUSTING MIDDLEWARE ----------------- */
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  next();
});
app.use("/api/year-end-art", createYearEndArtRouter(require("path").join(__dirname, "client", "src", "assets", "year-end-art")));

app.get("/api/garmin-wellness", requireAdmin, (req, res) => {
  try {
    const data = garminWellness.status();
    if (req.query.status === "1") delete data.days;
    res.json(data);
  } catch (error) {
    console.error("Could not read Garmin wellness cache:", error);
    res.status(500).json({ error: "Could not read the Garmin wellness cache." });
  }
});

app.post("/api/garmin-wellness/start", requireAdmin, (req, res) => {
  try {
    const { days, ...status } = garminWellness.start(req.body?.startDate);
    res.json(status);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/axs/status", requireAdmin, (req, res) => res.json(axsSync.status()));

async function axsAction(res, action) {
  try {
    res.json(await action());
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}

app.put("/api/axs/bikes", requireAdmin, (req, res) => axsAction(res, () => axsSync.setBikes(req.body?.bikes)));
app.post("/api/axs/start", requireAdmin, (req, res) => axsAction(res, () => axsSync.start(req.body?.mode === "refresh" ? "refresh" : "backfill")));
app.post("/api/axs/stop", requireAdmin, (req, res) => axsAction(res, () => axsSync.stop()));
app.post("/api/axs/match", requireAdmin, (req, res) => axsAction(res, () => axsSync.resolve(String(req.body?.activityId), String(req.body?.garminId))));

/* ----------------- CACHE ----------------- */

function loadCache() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const raw = fs.readFileSync(CACHE_FILE, "utf8").trim();
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    console.error("Cache corrupted:", err);
    return null;
  }
}

function saveCache(data, { skipClusters = false } = {}) {
  if (!skipClusters && data && Array.isArray(data.activities)) {
    try {
      data.routeClusters = routeMatching.buildRouteClusters(
        data.activities,
        data.segmentData || {},
        data.routeClusters,
        getRouteMatchingConfig()
      );
    } catch (err) {
      console.error("[Routes] Incremental clustering failed:", err);
    }
  }
  // Full pulls rebuild the cache and long jobs save stale copies, so AXS data always comes from its owner.
  const axs = axsSync.snapshot();
  if (axs && data) data.axs = axs;
  const tmp = CACHE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, CACHE_FILE);
}

function ensureCacheShape(cache) {
  const base = cache || {};
  if (!Array.isArray(base.activities)) base.activities = [];
  if (!base.segmentData || typeof base.segmentData !== "object") base.segmentData = {};
  if (!base.activityCounts || typeof base.activityCounts !== "object") base.activityCounts = {};
  if (!base.gearTotals || typeof base.gearTotals !== "object") base.gearTotals = {};
  if (!base.gearDetails || typeof base.gearDetails !== "object") base.gearDetails = {};
  if (!base.annualStats || typeof base.annualStats !== "object") base.annualStats = {};
  if (!base.bikeYearStats || typeof base.bikeYearStats !== "object") base.bikeYearStats = {};
  if (!base.routeClusters || typeof base.routeClusters !== "object" || !Array.isArray(base.routeClusters.clusters)) {
    base.routeClusters = routeMatching.emptyRouteClusters();
  }
  if (!base.geoBackfill || typeof base.geoBackfill !== "object") {
    base.geoBackfill = { nextPage: 1, completed: false, lastRunAt: null, pagesDone: 0 };
  }
  if (!base.elapsedBackfill || typeof base.elapsedBackfill !== "object") {
    base.elapsedBackfill = elapsedBackfill.defaultElapsedBackfill();
  }
  if (!base.engagementBackfill || typeof base.engagementBackfill !== "object") {
    base.engagementBackfill = engagementBackfill.defaultEngagementBackfill();
  }
  engagementBackfill.migrateEngagementMeta(base.engagementBackfill);
  if (!base.photoBackfill || typeof base.photoBackfill !== "object") {
    base.photoBackfill = photoBackfill.defaultPhotoBackfill();
  }
  if (!Array.isArray(base.athleteSnapshots)) base.athleteSnapshots = [];
  if (!base.segmentRanks || typeof base.segmentRanks !== "object" || Array.isArray(base.segmentRanks)) {
    base.segmentRanks = {};
  }
  if (!base.segmentRankMeta || typeof base.segmentRankMeta !== "object") {
    base.segmentRankMeta = { lastRunAt: null, lastError: null };
  }
  if (!base.segmentDetails || typeof base.segmentDetails !== "object" || Array.isArray(base.segmentDetails)) {
    base.segmentDetails = {};
  }
  if (!base.segmentDetailMeta || typeof base.segmentDetailMeta !== "object") {
    base.segmentDetailMeta = { lastRunAt: null, lastError: null };
  }
  if (!base.segmentEffortSync || typeof base.segmentEffortSync !== "object" || Array.isArray(base.segmentEffortSync)) {
    base.segmentEffortSync = {};
  }
  if (!base.segmentEffortMeta || typeof base.segmentEffortMeta !== "object") {
    base.segmentEffortMeta = { lastRunAt: null, lastError: null, totalAdded: 0 };
  }
  if (!base.segmentEffortsFull || typeof base.segmentEffortsFull !== "object" || Array.isArray(base.segmentEffortsFull)) {
    base.segmentEffortsFull = {};
  }
  if (!base.segmentBackfill || typeof base.segmentBackfill !== "object") {
    base.segmentBackfill = {
      enabled: false,
      nextIndex: 0,
      completed: false,
      lastRunAt: null,
      totalEligible: 0,
      fetchedThisRun: 0,
      remaining: 0
    };
  }
  return base;
}

function setSegmentBackfillMeta(cache, meta = {}) {
  const shaped = ensureCacheShape(cache);
  shaped.segmentBackfill = {
    enabled: meta.enabled ?? true,
    nextIndex: meta.nextIndex ?? 0,
    completed: meta.completed ?? false,
    lastRunAt: meta.lastRunAt ?? new Date().toISOString(),
    totalEligible: meta.totalEligible ?? 0,
    fetchedThisRun: meta.fetchedThisRun ?? 0,
    remaining: meta.remaining ?? 0
  };
  return shaped;
}

/* Update rate limit from response headers */
function updateRateLimit(res) {
  const limit = res.headers.get("x-ratelimit-limit");
  const usage = res.headers.get("x-ratelimit-usage");

  if (limit && usage) {
    const [shortLimit, longLimit] = limit.split(",").map(Number);
    const [shortUsed, longUsed] = usage.split(",").map(Number);

    if (!Number.isNaN(shortLimit) && !Number.isNaN(shortUsed)) {
      rateLimitShortLimit = shortLimit;
      rateLimitShortRemaining = shortLimit - shortUsed;
    }

    if (!Number.isNaN(longLimit) && !Number.isNaN(longUsed)) {
      rateLimitLimit = longLimit;
      rateLimitRemaining = longLimit - longUsed;
    }

    console.log(`[Rate Limit] ${rateLimitShortRemaining}/${rateLimitShortLimit} short, ${rateLimitRemaining}/${rateLimitLimit} daily remaining`);
  }
}

/* Sleep utility */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getNextQuarterHourUtc(now = new Date()) {
  const d = new Date(now);
  d.setUTCSeconds(0, 0);
  const minutes = d.getUTCMinutes();
  const nextQuarter = Math.ceil((minutes + 1) / 15) * 15;
  if (nextQuarter >= 60) {
    d.setUTCHours(d.getUTCHours() + 1);
    d.setUTCMinutes(0);
  } else {
    d.setUTCMinutes(nextQuarter);
  }
  return d;
}

function getNextDailyResetUtc(now = new Date()) {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCHours(0, 0, 5, 0);
  return d;
}

function getNextRetryTime() {
  const now = new Date();
  if (rateLimitRemaining <= 5) {
    return getNextDailyResetUtc(now);
  }
  return getNextQuarterHourUtc(now);
}

/* AUTH */

app.get("/dashboard", (req, res, next) => {
  if (!access_token) return res.redirect("/auth");
  next();
});

const clientDist = require("path").join(__dirname, "client", "dist");
const publicDir = require("path").join(__dirname, "public");
app.use("/dashboard", express.static(clientDist, staticCacheOptions(clientDist, { versionedAssets: true })));
app.use("/dashboard", express.static(publicDir, staticCacheOptions(publicDir)));

app.get("/auth", (req, res) => {
  const url =
    `https://www.strava.com/oauth/authorize?client_id=${client_id}` +
    `&response_type=code&redirect_uri=${encodeURIComponent(redirect_uri)}` +
    `&scope=read,activity:read_all`;
  res.redirect(url);
});

app.get("/exchange_token", async (req, res) => {
  const code = req.query.code;

  const tokenRes = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id,
      client_secret,
      code,
      grant_type: "authorization_code"
    })
  });

  const data = await tokenRes.json();
  access_token = data.access_token;
  refresh_token = data.refresh_token;

  res.redirect("/dashboard");
});

/* TOKEN REFRESH */

async function refreshToken() {
  const res = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id,
      client_secret,
      grant_type: "refresh_token",
      refresh_token
    })
  });

  const data = await res.json();
  access_token = data.access_token;
  refresh_token = data.refresh_token;
}

/* FETCH WRAPPER */

async function stravaFetch(url) {
  requestCount++;

  if (rateLimitShortRemaining < 10 || rateLimitRemaining < 25) {
    console.warn(`[Rate Limit] Low headroom before request. short=${rateLimitShortRemaining}, daily=${rateLimitRemaining}`);
    await sleep(1000);
  }

  let res = await fetch(url, {
    headers: { Authorization: `Bearer ${access_token}` }
  });

  updateRateLimit(res);

  if (res.status === 401) {
    await refreshToken();
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${access_token}` }
    });
    updateRateLimit(res);
  }

  if (res.status === 429) {
    console.error("[Rate Limit] Hit 429 - Strava rate limit exceeded");
  }

  return res;
}

/* ACTIVITY FETCH */

function mapActivity(a) {
  const id = stravaActivityId(a);
  return {
    id,
    id_str: id,
    name: a.name,
    url: `https://www.strava.com/activities/${id}`,
    sport_type: a.sport_type || a.type,
    distance: a.distance,
    moving_time: a.moving_time,
    elapsed_time: a.elapsed_time,
    total_elevation_gain: a.total_elevation_gain,
    start_date: a.start_date,
    gear_id: a.gear_id,
    ...mapGeoFields(a),
    ...engagementBackfill.mapEngagementFields(a)
  };
}

function mapLatLng(v) {
  return Array.isArray(v) && v.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]) ? [v[0], v[1]] : [];
}

/* Geo fields from a /athlete/activities item. Always strings/arrays (possibly empty) so "missing" means "not backfilled yet". */
function mapGeoFields(a) {
  return {
    summary_polyline: (a.map && a.map.summary_polyline) || "",
    start_latlng: mapLatLng(a.start_latlng),
    end_latlng: mapLatLng(a.end_latlng)
  };
}

async function fetchAllActivitiesOnce() {
  let page = 1;
  let all = [];

  while (true) {
    const res = await stravaFetch(
      `https://www.strava.com/api/v3/athlete/activities?per_page=200&page=${page}`
    );
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) break;

    all = all.concat(data.map(mapActivity));
    page++;
  }

  return all;
}

async function fetchNewActivitiesSince(lastDate) {
  if (!lastDate) return [];

  const lastTs = new Date(lastDate).getTime();

  const res = await stravaFetch(
    `https://www.strava.com/api/v3/athlete/activities?per_page=200&page=1`
  );
  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) return [];

  const newActs = [];

  for (const a of data) {
    const ts = new Date(a.start_date).getTime();
    if (ts > lastTs) newActs.push(mapActivity(a));
    else break;
  }

  return newActs;
}

async function fetchRecentActivitiesPage() {
  const res = await stravaFetch(
    `https://www.strava.com/api/v3/athlete/activities?per_page=200&page=1`
  );
  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) return [];
  return data.map(mapActivity);
}

function mergeActivitiesById(preferredActivities, existingActivities) {
  const merged = new Map();
  const existingById = new Map((existingActivities || []).map(a => [String(a.id), a]));

  // Fresh values win (this is what refreshes kudos/comment/photo counts); cached counts are kept only if the fresh item lacks them.
  for (const activity of preferredActivities || []) {
    const existing = existingById.get(String(activity.id));
    merged.set(String(activity.id), photoBackfill.carryPhotoCheck(engagementBackfill.carryEngagement(activity, existing), existing));
  }

  for (const activity of existingActivities || []) {
    const key = String(activity.id);
    if (!merged.has(key)) {
      merged.set(key, activity);
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => new Date(b.start_date).getTime() - new Date(a.start_date).getTime()
  );
}

async function fetchActivitiesBefore(beforeDate) {
  if (!beforeDate) return [];

  const beforeTs = new Date(beforeDate).getTime();
  let page = 1;
  let all = [];
  let foundBefore = false;

  console.log(`[Resume] Fetching activities before ${beforeDate}...`);

  while (true) {
    const res = await stravaFetch(
      `https://www.strava.com/api/v3/athlete/activities?per_page=200&page=${page}`
    );
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) break;

    for (const a of data) {
      const ts = new Date(a.start_date).getTime();
      if (ts < beforeTs) {
        all.push(mapActivity(a));
        foundBefore = true;
      }
    }

    if (foundBefore && data[data.length - 1]) {
      const lastTs = new Date(data[data.length - 1].start_date).getTime();
      if (lastTs >= beforeTs) {
        page++;
        continue;
      } else {
        break;
      }
    }

    page++;
  }

  console.log(`[Resume] Found ${all.length} activities before ${beforeDate}`);
  return all;
}

/* GEAR FETCH */

async function fetchMissingGearDetails(existingGearDetails, gearTotals) {
  const knownIds = new Set(Object.keys(existingGearDetails || {}));
  const allIds = Object.keys(gearTotals || {});
  const missingIds = allIds.filter(id => !knownIds.has(id));

  if (missingIds.length === 0) return existingGearDetails || {};

  console.log(`[Gear Fetch] Fetching ${missingIds.length} gear details...`);

  const gearDetails = { ...(existingGearDetails || {}) };
  const BATCH_SIZE = 3;

  for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
    const batch = missingIds.slice(i, i + BATCH_SIZE);
    const promises = batch.map(async gid => {
      const res = await stravaFetch(`https://www.strava.com/api/v3/gear/${gid}`);
      const data = await res.json();
      return { gid, data };
    });

    const results = await Promise.all(promises);
    for (const { gid, data } of results) {
      gearDetails[gid] = data;
    }

    if (i + BATCH_SIZE < missingIds.length) {
      await sleep(500);
    }
  }

  return gearDetails;
}

/* SEGMENT FETCH */

function normalizeSegmentEffort(e) {
  const elevationGain =
    e?.segment?.elevation_high != null && e?.segment?.elevation_low != null
      ? (e.segment.elevation_high - e.segment.elevation_low)
      : (e?.elevation_gain ?? null);

  const effort = {
    segment_id: e?.segment?.id || null,
    segment_name: e?.segment?.name || e?.name || null,
    distance: e?.distance ?? e?.segment?.distance ?? 0,
    elapsed_time: e?.elapsed_time ?? 0,
    moving_time: e?.moving_time ?? null,
    start_date: e?.start_date || null,
    pr_rank: e?.pr_rank || null,
    average_grade: e?.segment?.average_grade ?? e?.average_grade ?? null,
    elevation_gain: elevationGain
  };
  applyClimbCategory(effort);
  return effort;
}

async function fetchSegmentEffortsForActivities(activities, existingSegmentData, fetchSegments = false, options = {}) {
  if (!fetchSegments) {
    console.log("[Segment Fetch] Skipped (disabled to save rate limit)");
    return existingSegmentData || {};
  }

  const existing = existingSegmentData || {};
  const forceActivityIds = new Set((options.forceActivityIds || []).map(id => String(id)));

  const toFetch = activities.filter(a => {
    if (!a || a.sport_type !== "Ride") return false;
    if (forceActivityIds.has(String(a.id))) return true;
    return !(a.id in existing);
  });

  if (toFetch.length === 0) {
    console.log("[Segment Fetch] No new ride segments to fetch");
    return existing;
  }

  console.warn(`[Segment Fetch] About to fetch ${toFetch.length} ride activities for segment data.`);

  if (rateLimitShortRemaining < toFetch.length + 10 || rateLimitRemaining < toFetch.length + 25) {
    console.error(`[Segment Fetch] Insufficient rate limit. short=${rateLimitShortRemaining}, daily=${rateLimitRemaining}. Skipping.`);
    return existing;
  }

  const result = { ...existing };
  let fetched = 0;

  for (const a of toFetch) {
    if (rateLimitShortRemaining < 5 || rateLimitRemaining < 15) {
      console.warn(`[Segment Fetch] Rate limit running low. Fetched ${fetched}/${toFetch.length} segments.`);
      break;
    }

    try {
      const resultForRide = await fullEfforts.fetchRide(a.id, fetchActivityEfforts, normalizeSegmentEffort);
      if (resultForRide.rateLimited) {
        console.warn("[Segment Fetch] Hit 429. Stopping segment fetch.");
        break;
      }
      result[a.id] = fullEfforts.mergeFullEfforts(result[a.id], resultForRide.efforts);
      if (options.fullMarks) options.fullMarks[a.id] = new Date().toISOString();
      fetched++;

      if (fetched % 5 === 0) {
        await sleep(750);
      }
    } catch (err) {
      console.warn(`[Segment Fetch] Failed for activity ${a.id}; will retry later:`, err.message);
    }
  }

  console.log(`[Segment Fetch] Completed: ${fetched}/${toFetch.length} activities`);
  return result;
}

/* RESUMABLE BACKFILL */

function fetchActivityEfforts(id) {
  return stravaFetch(`https://www.strava.com/api/v3/activities/${encodeURIComponent(id)}?include_all_efforts=true`);
}

async function backfillSegmentEffortsResumable(cache, options = {}) {
  const workingCache = ensureCacheShape(cache);
  const marks = workingCache.segmentEffortsFull;
  const rides = (workingCache.activities || []).filter(a => a && a.sport_type === "Ride");

  const sortedRides = fullEfforts.ridesNeedingFull(rides, marks).sort(
    (a, b) => new Date(b.start_date).getTime() - new Date(a.start_date).getTime()
  );

  const batchSize = Math.max(1, Number(options.batchSize || 25));
  const reserve = Math.max(5, Number(options.reserve || 25));
  let currentIndex = 0;
  let fetchedThisRun = 0;
  let processedThisRun = 0;
  let stoppedForRateLimit = false;
  let error = null;

  console.log(`[Segment Backfill] ${sortedRides.length} rides remaining. Batch size ${batchSize}. Reserve ${reserve}.`);

  while (currentIndex < sortedRides.length && fetchedThisRun < batchSize) {
    if (prBackfillJob.stopRequested) {
      console.warn("[Segment Backfill] Stop requested.");
      break;
    }

    const activity = sortedRides[currentIndex];
    currentIndex++;

    if (rateLimitShortRemaining <= reserve || rateLimitRemaining <= reserve) {
      stoppedForRateLimit = true;
      currentIndex--;
      console.warn(`[Segment Backfill] Stopping for rate limit safety at short=${rateLimitShortRemaining}, daily=${rateLimitRemaining}.`);
      break;
    }

    try {
      const result = await fullEfforts.fetchRide(activity.id, fetchActivityEfforts, normalizeSegmentEffort);
      if (result.rateLimited) {
        stoppedForRateLimit = true;
        console.warn("[Segment Backfill] Hit 429. Saving progress and stopping.");
        break;
      }
      workingCache.segmentData[activity.id] = fullEfforts.mergeFullEfforts(workingCache.segmentData[activity.id], result.efforts);
      marks[activity.id] = new Date().toISOString();
      fetchedThisRun++;
      processedThisRun++;

      saveCache(workingCache, { skipClusters: true });
      if (fetchedThisRun % 5 === 0) {
        await sleep(750);
      }
    } catch (err) {
      error = `Failed to fetch activity ${activity.id}: ${err.message}`;
      console.error(`[Segment Backfill] ${error}`);
      break;
    }
  }

  const remaining = fullEfforts.ridesNeedingFull(rides, marks).length;
  const completed = remaining === 0;

  setSegmentBackfillMeta(workingCache, {
    enabled: true,
    nextIndex: 0,
    completed,
    lastRunAt: new Date().toISOString(),
    totalEligible: rides.length,
    fetchedThisRun,
    remaining
  });

  const { activityCounts, gearTotals, annualStats, bikeYearStats } = computeAnalytics(
    workingCache.activities,
    workingCache.segmentData
  );

  const gearDetails = await fetchMissingGearDetails(workingCache.gearDetails, gearTotals);

  workingCache.activityCounts = activityCounts;
  workingCache.gearTotals = gearTotals;
  workingCache.gearDetails = gearDetails;
  workingCache.annualStats = annualStats;
  workingCache.bikeYearStats = bikeYearStats;

  saveCache(workingCache);

  return {
    cache: workingCache,
    meta: {
      fetchedThisRun,
      processedThisRun,
      stoppedForRateLimit,
      error,
      completed,
      nextIndex: workingCache.segmentBackfill.nextIndex,
      remaining,
      totalEligible: rides.length,
      lastRunAt: workingCache.segmentBackfill.lastRunAt
    }
  };
}

/* ISO WEEK HELPER */

function getISOWeek(dateStr) {
  const d = new Date(dateStr);
  const thursday = new Date(d);
  thursday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3);
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((thursday - yearStart) / 86400000 + 1) / 7);
  return { year: thursday.getUTCFullYear(), week };
}

/* ANALYTICS */

function computeAnalytics(allActivities, segmentData) {
  const activityCounts = {};
  const gearTotals = {};
  const annualStats = {};
  const bikeYearStats = {};

  for (const a of allActivities) {
    const type = a.sport_type;
    activityCounts[type] = (activityCounts[type] || 0) + 1;

    const prCount = segmentData && a.id in segmentData
      ? (segmentData[a.id] || []).filter(e => e.pr_rank === 1).length
      : 0;

    if (a.gear_id) {
      if (!gearTotals[a.gear_id]) {
        gearTotals[a.gear_id] = { distance: 0, elevation: 0, count: 0, moving_time: 0, pr_count: 0 };
      }
      gearTotals[a.gear_id].distance += a.distance;
      gearTotals[a.gear_id].elevation += a.total_elevation_gain;
      gearTotals[a.gear_id].count++;
      gearTotals[a.gear_id].moving_time += a.moving_time || 0;
      gearTotals[a.gear_id].pr_count += prCount;
    }

    const year = new Date(a.start_date).getFullYear();
    if (!annualStats[year]) annualStats[year] = { distance: 0, elevation: 0, count: 0 };
    annualStats[year].distance += a.distance;
    annualStats[year].elevation += a.total_elevation_gain;
    annualStats[year].count++;

    if (a.gear_id) {
      if (!bikeYearStats[a.gear_id]) bikeYearStats[a.gear_id] = {};
      if (!bikeYearStats[a.gear_id][year]) {
        bikeYearStats[a.gear_id][year] = {
          distance: 0,
          elevation: 0,
          count: 0,
          moving_time: 0,
          pr_count: 0,
          weeks: {}
        };
      }
      bikeYearStats[a.gear_id][year].distance += a.distance;
      bikeYearStats[a.gear_id][year].elevation += a.total_elevation_gain;
      bikeYearStats[a.gear_id][year].count++;
      bikeYearStats[a.gear_id][year].moving_time += a.moving_time || 0;
      bikeYearStats[a.gear_id][year].pr_count += prCount;

      const isoWeek = getISOWeek(a.start_date);
      const wk = String(isoWeek.week);
      if (!bikeYearStats[a.gear_id][year].weeks[wk]) {
        bikeYearStats[a.gear_id][year].weeks[wk] = { distance: 0, elevation: 0, count: 0, moving_time: 0 };
      }
      bikeYearStats[a.gear_id][year].weeks[wk].distance += a.distance;
      bikeYearStats[a.gear_id][year].weeks[wk].elevation += a.total_elevation_gain;
      bikeYearStats[a.gear_id][year].weeks[wk].count++;
      bikeYearStats[a.gear_id][year].weeks[wk].moving_time += a.moving_time || 0;
    }
  }

  for (const gid of Object.keys(gearTotals)) {
    const gt = gearTotals[gid];
    if (gt.moving_time > 0 && gt.distance > 0) {
      const distMiles = gt.distance / 1609.34;
      const timeHours = gt.moving_time / 3600;
      gt.avg_speed_mph = distMiles / timeHours;
      gt.avg_pace_min_per_mi = (gt.moving_time / 60) / distMiles;
    }
  }

  for (const gid of Object.keys(bikeYearStats)) {
    for (const year of Object.keys(bikeYearStats[gid])) {
      const ys = bikeYearStats[gid][year];
      if (ys.moving_time > 0 && ys.distance > 0) {
        const distMiles = ys.distance / 1609.34;
        const timeHours = ys.moving_time / 3600;
        ys.avg_speed_mph = distMiles / timeHours;
        ys.avg_pace_min_per_mi = (ys.moving_time / 60) / distMiles;
      }

      const weekNums = Object.keys(ys.weeks).map(Number).sort((a, b) => a - b);
      for (let i = 0; i < weekNums.length; i++) {
        const wk = String(weekNums[i]);
        const prevWk = i > 0 ? String(weekNums[i - 1]) : null;
        ys.weeks[wk].trend = prevWk && ys.weeks[prevWk].distance > 0
          ? (ys.weeks[wk].distance - ys.weeks[prevWk].distance) / ys.weeks[prevWk].distance
          : 0;
      }
    }
  }

  return { activityCounts, gearTotals, annualStats, bikeYearStats };
}

/* BACKGROUND JOB DRIVER */

async function runPrBackfillJobLoop() {
  if (prBackfillJob.running) return;

  prBackfillJob.running = true;
  prBackfillJob.stopRequested = false;
  prBackfillJob.startedAt = prBackfillJob.startedAt || new Date().toISOString();
  prBackfillJob.mode = "running";
  prBackfillJob.message = "PR backfill running";

  while (!prBackfillJob.stopRequested) {
    if (prBackfillJob.nextRetryAt) {
      const now = Date.now();
      const retryAt = new Date(prBackfillJob.nextRetryAt).getTime();
      if (retryAt > now) {
        prBackfillJob.mode = "waiting";
        prBackfillJob.message = `Waiting until ${new Date(prBackfillJob.nextRetryAt).toLocaleString()} to retry`;
        await sleep(Math.min(retryAt - now, 60000));
        continue;
      }
      prBackfillJob.nextRetryAt = null;
      if (rateLimitRemaining <= prBackfillJob.reserve) rateLimitRemaining = rateLimitLimit;
      if (rateLimitShortRemaining <= prBackfillJob.reserve) rateLimitShortRemaining = rateLimitShortLimit;
    }

    if (!access_token) {
      prBackfillJob.mode = "error";
      prBackfillJob.message = "Not authenticated";
      break;
    }

    const cache = ensureCacheShape(loadCache());
    if (!cache || !cache.activities || cache.activities.length === 0) {
      prBackfillJob.mode = "error";
      prBackfillJob.message = "No cache available. Run a full data pull first.";
      break;
    }

    requestCount = 0;

    try {
      const result = await backfillSegmentEffortsResumable(cache, {
        batchSize: prBackfillJob.batchSize,
        reserve: prBackfillJob.reserve
      });

      const meta = result.meta;
      prBackfillJob.lastRunAt = meta.lastRunAt;
      prBackfillJob.totalEligible = meta.totalEligible;
      prBackfillJob.remaining = meta.remaining;
      prBackfillJob.nextIndex = meta.nextIndex;
      prBackfillJob.fetchedThisRun = meta.fetchedThisRun;
      prBackfillJob.processed = meta.totalEligible - meta.remaining;
      prBackfillJob.completed = meta.completed;

      if (meta.error) {
        prBackfillJob.mode = "error";
        prBackfillJob.message = meta.error;
        break;
      }

      if (meta.completed) {
        prBackfillJob.mode = "complete";
        prBackfillJob.message = "PR backfill complete";
        prBackfillJob.running = false;
        prBackfillJob.nextRetryAt = null;
        return;
      }

      if (meta.fetchedThisRun > 0) {
        prBackfillJob.idlePasses = 0;
        prBackfillJob.mode = "running";
        prBackfillJob.message = `Fetched ${meta.fetchedThisRun} rides this pass`;
        await sleep(1000);
        continue;
      }

      prBackfillJob.idlePasses += 1;
      const nextRetry = rateLimitRemaining <= prBackfillJob.reserve ? getNextDailyResetUtc() : getNextQuarterHourUtc();
      prBackfillJob.nextRetryAt = nextRetry.toISOString();
      prBackfillJob.mode = "waiting";
      prBackfillJob.message = `No progress due to rate limits. Waiting until ${nextRetry.toLocaleString()}`;
    } catch (err) {
      console.error("[PR Backfill Job] Error:", err);
      prBackfillJob.mode = "error";
      prBackfillJob.message = `Error encountered: ${err.message}`;
      break;
    }
  }

  prBackfillJob.running = false;
  if (prBackfillJob.stopRequested) {
    prBackfillJob.mode = "stopped";
    prBackfillJob.message = "PR backfill stopped";
  }
}

function getPrBackfillStatus() {
  const cache = ensureCacheShape(loadCache());
  const meta = cache && cache.segmentBackfill ? cache.segmentBackfill : {};
  const rides = (cache.activities || []).filter(a => a && a.sport_type === "Ride");
  // Rides without a full-efforts mark still need a fetch even if an older run recorded completion.
  const live = fullEfforts.ridesNeedingFull(rides, cache.segmentEffortsFull).length;
  const idle = !prBackfillJob.running;
  const totalEligible = idle ? rides.length : (prBackfillJob.totalEligible || meta.totalEligible || 0);
  const remaining = idle ? live : (prBackfillJob.remaining || meta.remaining || 0);

  return {
    running: prBackfillJob.running,
    stopRequested: prBackfillJob.stopRequested,
    startedAt: prBackfillJob.startedAt,
    lastRunAt: prBackfillJob.lastRunAt || meta.lastRunAt || null,
    nextRetryAt: prBackfillJob.nextRetryAt,
    mode: prBackfillJob.mode,
    message: prBackfillJob.message,
    totalEligible,
    remaining,
    nextIndex: prBackfillJob.nextIndex || meta.nextIndex || 0,
    fetchedThisRun: prBackfillJob.fetchedThisRun || meta.fetchedThisRun || 0,
    processed: Math.max(0, totalEligible - remaining),
    completed: rides.length > 0 && remaining === 0,
    batchSize: prBackfillJob.batchSize,
    reserve: prBackfillJob.reserve
  };
}

/* GEO BACKFILL (about ceil(activities / 200) API calls; no per-activity requests) */

function isGeoPending(activity) {
  return activity.summary_polyline === undefined;
}

function getGeoBackfillStatus() {
  const cache = ensureCacheShape(loadCache());
  const rides = cache.activities.filter(a => routeMatching.sportGroupOf(a.sport_type));
  const meta = cache.geoBackfill;
  return {
    running: geoBackfillJob.running,
    stopRequested: geoBackfillJob.stopRequested,
    startedAt: geoBackfillJob.startedAt,
    lastRunAt: geoBackfillJob.lastRunAt || meta.lastRunAt || null,
    nextRetryAt: geoBackfillJob.nextRetryAt,
    mode: geoBackfillJob.mode,
    message: geoBackfillJob.message,
    nextPage: meta.nextPage || 1,
    pagesDone: meta.pagesDone || 0,
    estimatedPages: Math.ceil(cache.activities.length / 200),
    totalRides: rides.length,
    processed: rides.filter(a => !isGeoPending(a)).length,
    withGps: rides.filter(a => a.summary_polyline).length,
    completed: Boolean(meta.completed) && !rides.some(isGeoPending),
    reserve: geoBackfillJob.reserve
  };
}

async function runGeoBackfillJobLoop() {
  if (geoBackfillJob.running) return;

  geoBackfillJob.running = true;
  geoBackfillJob.stopRequested = false;
  geoBackfillJob.mode = "running";
  geoBackfillJob.message = "Geo backfill running";

  while (!geoBackfillJob.stopRequested) {
    if (geoBackfillJob.nextRetryAt) {
      const retryAt = new Date(geoBackfillJob.nextRetryAt).getTime();
      if (retryAt > Date.now()) {
        geoBackfillJob.mode = "waiting";
        geoBackfillJob.message = `Waiting until ${new Date(geoBackfillJob.nextRetryAt).toLocaleString()} to retry`;
        await sleep(Math.min(retryAt - Date.now(), 60000));
        continue;
      }
      geoBackfillJob.nextRetryAt = null;
      geoBackfillJob.mode = "running";
    }

    if (!access_token) {
      geoBackfillJob.mode = "error";
      geoBackfillJob.message = "Not authenticated";
      break;
    }

    // Keep a safety reserve of the rate limit for other jobs.
    if (rateLimitRemaining <= geoBackfillJob.reserve || rateLimitShortRemaining <= 2) {
      const nextRetry = getNextRetryTime();
      geoBackfillJob.nextRetryAt = nextRetry.toISOString();
      geoBackfillJob.mode = "waiting";
      geoBackfillJob.message = `Rate limit reserve reached. Waiting until ${nextRetry.toLocaleString()}`;
      rateLimitRemaining = Math.max(rateLimitRemaining, geoBackfillJob.reserve + 1);
      rateLimitShortRemaining = Math.max(rateLimitShortRemaining, 3);
      continue;
    }

    const cache = ensureCacheShape(loadCache());
    if (!cache.activities.length) {
      geoBackfillJob.mode = "error";
      geoBackfillJob.message = "No cache available. Run a full data pull first.";
      break;
    }

    try {
      const page = cache.geoBackfill.nextPage || 1;
      requestCount = 0;
      const res = await stravaFetch(`https://www.strava.com/api/v3/athlete/activities?per_page=200&page=${page}`);

      if (res.status === 429) {
        const nextRetry = getNextRetryTime();
        geoBackfillJob.nextRetryAt = nextRetry.toISOString();
        geoBackfillJob.mode = "waiting";
        geoBackfillJob.message = `Rate limited (429). Waiting until ${nextRetry.toLocaleString()}`;
        continue;
      }
      if (!res.ok) throw new Error(`Strava responded ${res.status}`);

      const data = await res.json();
      if (!Array.isArray(data)) throw new Error("Unexpected response from Strava");

      const meta = cache.geoBackfill;
      meta.lastRunAt = new Date().toISOString();
      geoBackfillJob.lastRunAt = meta.lastRunAt;

      if (data.length === 0) {
        // End of the list. A second pass picks up anything shifted between pages; leftovers no longer exist on Strava.
        const stillPending = cache.activities.filter(isGeoPending);
        if (stillPending.length && !meta.secondPass) {
          meta.secondPass = true;
          meta.nextPage = 1;
          saveCache(cache, { skipClusters: true });
          continue;
        }
        for (const a of stillPending) Object.assign(a, { summary_polyline: "", start_latlng: [], end_latlng: [] });
        meta.completed = true;
        meta.version = engagementBackfill.ENGAGEMENT_VERSION;
        delete meta.migrating;
        meta.secondPass = false;
        cache.routeClusters = routeMatching.emptyRouteClusters();
        saveCache(cache); // full route recompute now that geo data is complete
        geoBackfillJob.mode = "complete";
        geoBackfillJob.message = "Geo backfill complete";
        geoBackfillJob.running = false;
        return;
      }

      const byId = new Map(cache.activities.map(a => [String(a.id), a]));
      for (const item of data) {
        const existing = byId.get(stravaActivityId(item));
        if (existing) Object.assign(existing, mapGeoFields(item));
      }
      meta.nextPage = page + 1;
      meta.pagesDone = (meta.pagesDone || 0) + 1;
      saveCache(cache, { skipClusters: true });
      geoBackfillJob.mode = "running";
      geoBackfillJob.message = `Processed page ${page} (${data.length} activities)`;
      await sleep(1000);
    } catch (err) {
      console.error("[Geo Backfill Job] Error:", err);
      const nextRetry = getNextQuarterHourUtc();
      geoBackfillJob.nextRetryAt = nextRetry.toISOString();
      geoBackfillJob.mode = "error";
      geoBackfillJob.message = `Error encountered. Retrying at ${nextRetry.toLocaleString()}`;
    }
  }

  geoBackfillJob.running = false;
  if (geoBackfillJob.stopRequested) {
    geoBackfillJob.mode = "stopped";
    geoBackfillJob.message = "Geo backfill stopped";
  }
}

/* ELAPSED TIME BACKFILL (about ceil(activities / 200) API calls; no per-activity requests) */

function getElapsedBackfillStatus() {
  const cache = ensureCacheShape(loadCache());
  const meta = cache.elapsedBackfill;
  return {
    running: elapsedBackfillJob.running,
    stopRequested: elapsedBackfillJob.stopRequested,
    startedAt: elapsedBackfillJob.startedAt,
    lastRunAt: elapsedBackfillJob.lastRunAt || meta.lastRunAt || null,
    nextRetryAt: elapsedBackfillJob.nextRetryAt,
    mode: elapsedBackfillJob.mode,
    message: elapsedBackfillJob.message,
    lastError: elapsedBackfillJob.lastError || meta.lastError || null,
    nextPage: meta.nextPage || 1,
    pagesDone: meta.pagesDone || 0,
    estimatedPages: Math.ceil(cache.activities.length / 200),
    total: cache.activities.length,
    withElapsed: cache.activities.filter(elapsedBackfill.hasElapsedTime).length,
    completed: Boolean(meta.completed),
    reserve: elapsedBackfillJob.reserve
  };
}

async function runElapsedBackfillJobLoop() {
  if (elapsedBackfillJob.running) return;

  elapsedBackfillJob.running = true;
  elapsedBackfillJob.stopRequested = false;
  elapsedBackfillJob.mode = "running";
  elapsedBackfillJob.message = "Elapsed time backfill running";

  while (!elapsedBackfillJob.stopRequested) {
    if (elapsedBackfillJob.nextRetryAt) {
      const retryAt = new Date(elapsedBackfillJob.nextRetryAt).getTime();
      if (retryAt > Date.now()) {
        elapsedBackfillJob.mode = "waiting";
        elapsedBackfillJob.message = `Waiting until ${new Date(elapsedBackfillJob.nextRetryAt).toLocaleString()} to retry`;
        await sleep(Math.min(retryAt - Date.now(), 60000));
        continue;
      }
      elapsedBackfillJob.nextRetryAt = null;
      elapsedBackfillJob.mode = "running";
    }

    if (!access_token) {
      elapsedBackfillJob.mode = "error";
      elapsedBackfillJob.message = "Not authenticated";
      break;
    }

    // Keep a safety reserve of the rate limit for other jobs.
    if (rateLimitRemaining <= elapsedBackfillJob.reserve || rateLimitShortRemaining <= 2) {
      const nextRetry = getNextRetryTime();
      elapsedBackfillJob.nextRetryAt = nextRetry.toISOString();
      elapsedBackfillJob.mode = "waiting";
      elapsedBackfillJob.message = `Rate limit reserve reached. Waiting until ${nextRetry.toLocaleString()}`;
      rateLimitRemaining = Math.max(rateLimitRemaining, elapsedBackfillJob.reserve + 1);
      rateLimitShortRemaining = Math.max(rateLimitShortRemaining, 3);
      continue;
    }

    const cache = ensureCacheShape(loadCache());
    if (!cache.activities.length) {
      elapsedBackfillJob.mode = "error";
      elapsedBackfillJob.message = "No cache available. Run a full data pull first.";
      break;
    }

    const meta = cache.elapsedBackfill;
    try {
      const page = meta.nextPage || 1;
      requestCount = 0;
      const res = await stravaFetch(`https://www.strava.com/api/v3/athlete/activities?per_page=200&page=${page}`);

      if (res.status === 429) {
        const nextRetry = getNextRetryTime();
        elapsedBackfillJob.nextRetryAt = nextRetry.toISOString();
        elapsedBackfillJob.mode = "waiting";
        elapsedBackfillJob.message = `Rate limited (429). Waiting until ${nextRetry.toLocaleString()}`;
        continue;
      }
      if (!res.ok) {
        const message = `Strava responded ${res.status}`;
        meta.lastError = message;
        saveCache(cache, { skipClusters: true });
        elapsedBackfillJob.lastError = message;
        elapsedBackfillJob.mode = "error";
        elapsedBackfillJob.message = message;
        break;
      }

      const data = await res.json();
      if (!Array.isArray(data)) throw new Error("Unexpected response from Strava");

      meta.lastRunAt = new Date().toISOString();
      meta.lastError = null;
      elapsedBackfillJob.lastRunAt = meta.lastRunAt;
      elapsedBackfillJob.lastError = null;

      if (data.length === 0) {
        // End of the list. A second pass picks up anything shifted between pages; leftovers have no elapsed_time on Strava.
        const stillPending = cache.activities.some(a => !elapsedBackfill.hasElapsedTime(a));
        if (stillPending && !meta.secondPass) {
          meta.secondPass = true;
          meta.nextPage = 1;
          saveCache(cache, { skipClusters: true });
          continue;
        }
        meta.completed = true;
        meta.secondPass = false;
        saveCache(cache, { skipClusters: true });
        elapsedBackfillJob.mode = "complete";
        elapsedBackfillJob.message = "Elapsed time backfill complete";
        elapsedBackfillJob.running = false;
        return;
      }

      elapsedBackfill.mergeElapsedTime(cache.activities, data);
      meta.nextPage = page + 1;
      meta.pagesDone = (meta.pagesDone || 0) + 1;
      saveCache(cache, { skipClusters: true });
      elapsedBackfillJob.mode = "running";
      elapsedBackfillJob.message = `Processed page ${page} (${data.length} activities)`;
      await sleep(1000);
    } catch (err) {
      console.error("[Elapsed Backfill Job] Error:", err);
      const nextRetry = getNextQuarterHourUtc();
      elapsedBackfillJob.nextRetryAt = nextRetry.toISOString();
      elapsedBackfillJob.lastError = err.message;
      elapsedBackfillJob.mode = "error";
      elapsedBackfillJob.message = `Error encountered. Retrying at ${nextRetry.toLocaleString()}`;
    }
  }

  elapsedBackfillJob.running = false;
  if (elapsedBackfillJob.stopRequested) {
    elapsedBackfillJob.mode = "stopped";
    elapsedBackfillJob.message = "Elapsed time backfill stopped";
  }
}

/* ENGAGEMENT BACKFILL (kudos / comments / photo counts; about ceil(activities / 200) API calls, or maxPages for a refresh; no per-activity requests) */

function getEngagementBackfillStatus() {
  const cache = ensureCacheShape(loadCache());
  const meta = cache.engagementBackfill;
  return {
    running: engagementBackfillJob.running,
    stopRequested: engagementBackfillJob.stopRequested,
    startedAt: engagementBackfillJob.startedAt,
    lastRunAt: engagementBackfillJob.lastRunAt || meta.lastRunAt || null,
    nextRetryAt: engagementBackfillJob.nextRetryAt,
    mode: engagementBackfillJob.mode,
    message: engagementBackfillJob.message,
    lastError: engagementBackfillJob.lastError || meta.lastError || null,
    nextPage: meta.nextPage || 1,
    pagesDone: meta.pagesDone || 0,
    estimatedPages: Math.ceil(cache.activities.length / 200),
    total: cache.activities.length,
    withEngagement: cache.activities.filter(engagementBackfill.hasEngagement).length,
    completed: Boolean(meta.completed),
    needsRerun: engagementBackfill.engagementNeedsRerun(meta),
    refresh: engagementBackfillJob.refresh,
    maxPages: engagementBackfillJob.maxPages,
    reserve: engagementBackfillJob.reserve
  };
}

async function runEngagementBackfillJobLoop() {
  if (engagementBackfillJob.running) return;

  engagementBackfillJob.running = true;
  engagementBackfillJob.stopRequested = false;
  engagementBackfillJob.mode = "running";
  engagementBackfillJob.message = "Engagement backfill running";

  while (!engagementBackfillJob.stopRequested) {
    if (engagementBackfillJob.nextRetryAt) {
      const retryAt = new Date(engagementBackfillJob.nextRetryAt).getTime();
      if (retryAt > Date.now()) {
        engagementBackfillJob.mode = "waiting";
        engagementBackfillJob.message = `Waiting until ${new Date(engagementBackfillJob.nextRetryAt).toLocaleString()} to retry`;
        await sleep(Math.min(retryAt - Date.now(), 60000));
        continue;
      }
      engagementBackfillJob.nextRetryAt = null;
      engagementBackfillJob.mode = "running";
    }

    if (!access_token) {
      engagementBackfillJob.mode = "error";
      engagementBackfillJob.message = "Not authenticated";
      break;
    }

    // Keep a safety reserve of the rate limit for other jobs.
    if (rateLimitRemaining <= engagementBackfillJob.reserve || rateLimitShortRemaining <= 2) {
      const nextRetry = getNextRetryTime();
      engagementBackfillJob.nextRetryAt = nextRetry.toISOString();
      engagementBackfillJob.mode = "waiting";
      engagementBackfillJob.message = `Rate limit reserve reached. Waiting until ${nextRetry.toLocaleString()}`;
      rateLimitRemaining = Math.max(rateLimitRemaining, engagementBackfillJob.reserve + 1);
      rateLimitShortRemaining = Math.max(rateLimitShortRemaining, 3);
      continue;
    }

    const cache = ensureCacheShape(loadCache());
    if (!cache.activities.length) {
      engagementBackfillJob.mode = "error";
      engagementBackfillJob.message = "No cache available. Run a full data pull first.";
      break;
    }

    const meta = cache.engagementBackfill;
    const refreshMode = Boolean(engagementBackfillJob.refresh);
    try {
      // Refresh only re-pages the first maxPages pages and leaves the resumable backfill progress untouched.
      const page = refreshMode ? engagementBackfillJob.refreshPage || 1 : meta.nextPage || 1;
      requestCount = 0;
      const res = await stravaFetch(`https://www.strava.com/api/v3/athlete/activities?per_page=200&page=${page}`);

      if (res.status === 429) {
        const nextRetry = getNextRetryTime();
        engagementBackfillJob.nextRetryAt = nextRetry.toISOString();
        engagementBackfillJob.mode = "waiting";
        engagementBackfillJob.message = `Rate limited (429). Waiting until ${nextRetry.toLocaleString()}`;
        continue;
      }
      if (!res.ok) {
        const message = `Strava responded ${res.status}`;
        meta.lastError = message;
        saveCache(cache, { skipClusters: true });
        engagementBackfillJob.lastError = message;
        engagementBackfillJob.mode = "error";
        engagementBackfillJob.message = message;
        break;
      }

      const data = await res.json();
      if (!Array.isArray(data)) throw new Error("Unexpected response from Strava");

      meta.lastRunAt = new Date().toISOString();
      meta.lastError = null;
      engagementBackfillJob.lastRunAt = meta.lastRunAt;
      engagementBackfillJob.lastError = null;

      if (refreshMode) {
        engagementBackfill.mergeEngagement(cache.activities, data, { overwrite: true });
        saveCache(cache, { skipClusters: true });
        engagementBackfillJob.refreshPage = page + 1;
        if (data.length === 0 || page >= engagementBackfillJob.maxPages) {
          engagementBackfillJob.mode = "complete";
          engagementBackfillJob.message = `Engagement refresh complete (${page} page${page === 1 ? "" : "s"})`;
          engagementBackfillJob.running = false;
          return;
        }
        engagementBackfillJob.mode = "running";
        engagementBackfillJob.message = `Refreshed page ${page} (${data.length} activities)`;
        await sleep(1000);
        continue;
      }

      if (data.length === 0) {
        // End of the list. A second pass picks up anything shifted between pages; leftovers have no engagement counts on Strava.
        const stillPending = cache.activities.some(a => !engagementBackfill.hasEngagement(a));
        if (stillPending && !meta.secondPass) {
          meta.secondPass = true;
          meta.nextPage = 1;
          saveCache(cache, { skipClusters: true });
          continue;
        }
        meta.completed = true;
        meta.secondPass = false;
        saveCache(cache, { skipClusters: true });
        engagementBackfillJob.mode = "complete";
        engagementBackfillJob.message = "Engagement backfill complete";
        engagementBackfillJob.running = false;
        return;
      }

      engagementBackfill.mergeEngagement(cache.activities, data, { overwrite: engagementBackfill.engagementNeedsRerun(meta) ? ["photo_count"] : false });
      meta.nextPage = page + 1;
      meta.pagesDone = (meta.pagesDone || 0) + 1;
      saveCache(cache, { skipClusters: true });
      engagementBackfillJob.mode = "running";
      engagementBackfillJob.message = `Processed page ${page} (${data.length} activities)`;
      await sleep(1000);
    } catch (err) {
      console.error("[Engagement Backfill Job] Error:", err);
      const nextRetry = getNextQuarterHourUtc();
      engagementBackfillJob.nextRetryAt = nextRetry.toISOString();
      engagementBackfillJob.lastError = err.message;
      engagementBackfillJob.mode = "error";
      engagementBackfillJob.message = `Error encountered. Retrying at ${nextRetry.toLocaleString()}`;
    }
  }

  engagementBackfillJob.running = false;
  if (engagementBackfillJob.stopRequested) {
    engagementBackfillJob.mode = "stopped";
    engagementBackfillJob.message = "Engagement backfill stopped";
  }
}

/* PHOTO COUNT BACKFILL (one GET /activities/{id} per unverified activity, newest first; counts only, never images) */

const PHOTO_SAVE_EVERY = 25;
const PHOTO_MAX_CONSECUTIVE_FAILURES = 3;
const PHOTO_DAILY_BUDGET_ESTIMATE = 2000;

function getPhotoBackfillTargets(cache, job) {
  const pending = cache.activities.filter(a => !job.doneIds.has(String(a.id)));
  if (job.scope === "recent") return photoBackfill.pickRecent(pending, job.maxActivities);
  if (job.scope === "recheck") return photoBackfill.pickRecent(pending, job.maxActivities, { includeVerified: true });
  return photoBackfill.pickNextBatch(pending, PHOTO_SAVE_EVERY);
}

function getPhotoBackfillStatus() {
  const cache = ensureCacheShape(loadCache());
  const meta = cache.photoBackfill;
  const progress = photoBackfill.photoBackfillProgress(cache.activities);
  const estimatedRequests = progress.remaining;
  const dailyBudget = Math.max(1, (rateLimitLimit > 600 ? rateLimitLimit : PHOTO_DAILY_BUDGET_ESTIMATE) - photoBackfillJob.reserve);
  const budgetLeftToday = Math.max(0, rateLimitRemaining - photoBackfillJob.reserve);
  let estimatedDays = 0;
  let estimatedCompletion = null;
  if (estimatedRequests > 0) {
    const extraDays = estimatedRequests > budgetLeftToday ? Math.ceil((estimatedRequests - budgetLeftToday) / dailyBudget) : 0;
    estimatedDays = extraDays;
    estimatedCompletion = new Date(Date.now() + extraDays * 24 * 3600 * 1000).toISOString();
  }
  return {
    running: photoBackfillJob.running,
    stopRequested: photoBackfillJob.stopRequested,
    startedAt: photoBackfillJob.startedAt,
    lastRunAt: photoBackfillJob.lastRunAt || meta.lastRunAt || null,
    nextRetryAt: photoBackfillJob.nextRetryAt,
    mode: photoBackfillJob.mode,
    message: photoBackfillJob.message,
    lastError: photoBackfillJob.lastError || meta.lastError || null,
    scope: photoBackfillJob.scope,
    maxActivities: photoBackfillJob.maxActivities,
    checked: progress.checked,
    total: progress.total,
    remaining: progress.remaining,
    completed: progress.total > 0 && progress.remaining === 0,
    checkedThisRun: photoBackfillJob.checkedThisRun,
    estimatedRequests,
    estimatedDays,
    estimatedCompletion,
    reserve: photoBackfillJob.reserve
  };
}

function syncPhotoBackfillMeta(cache, patch = {}) {
  const progress = photoBackfill.photoBackfillProgress(cache.activities);
  Object.assign(cache.photoBackfill, {
    checked: progress.checked,
    total: progress.total,
    completed: progress.total > 0 && progress.remaining === 0,
    version: photoBackfill.PHOTO_BACKFILL_VERSION
  }, patch);
}

function photoBackfillWait(nextRetry, message) {
  photoBackfillJob.nextRetryAt = nextRetry.toISOString();
  photoBackfillJob.mode = "waiting";
  photoBackfillJob.message = `${message} Waiting until ${nextRetry.toLocaleString()}`;
}

async function runPhotoBackfillJobLoop() {
  if (photoBackfillJob.running) return;

  const job = photoBackfillJob;
  job.running = true;
  job.stopRequested = false;
  job.mode = "running";
  job.message = "Photo backfill running";
  let consecutiveFailures = 0;
  let finished = false;

  while (!job.stopRequested && !finished) {
    if (job.nextRetryAt) {
      const retryAt = new Date(job.nextRetryAt).getTime();
      if (retryAt > Date.now()) {
        job.mode = "waiting";
        job.message = `Waiting until ${new Date(job.nextRetryAt).toLocaleString()} to retry`;
        await sleep(Math.min(retryAt - Date.now(), 60000));
        continue;
      }
      job.nextRetryAt = null;
      job.mode = "running";
    }

    if (!access_token) {
      job.mode = "error";
      job.message = "Not authenticated";
      break;
    }

    const cache = ensureCacheShape(loadCache());
    if (!cache.activities.length) {
      job.mode = "error";
      job.message = "No cache available. Run a full data pull first.";
      break;
    }

    const batch = getPhotoBackfillTargets(cache, job);
    if (batch.length === 0) {
      syncPhotoBackfillMeta(cache, { lastRunAt: new Date().toISOString(), lastError: null });
      saveCache(cache, { skipClusters: true });
      job.lastRunAt = cache.photoBackfill.lastRunAt;
      job.lastError = null;
      job.mode = "complete";
      job.message = job.scope === "all" ? "Photo backfill complete" : "Photo check complete";
      finished = true;
      break;
    }

    const byId = new Map(cache.activities.map(a => [String(a.id), a]));
    let dirty = false;
    const persist = (patch = {}) => {
      syncPhotoBackfillMeta(cache, { lastRunAt: new Date().toISOString(), ...patch });
      saveCache(cache, { skipClusters: true });
      job.lastRunAt = cache.photoBackfill.lastRunAt;
      dirty = false;
    };

    for (const target of batch) {
      if (job.stopRequested) break;

      // Keep a safety reserve of the rate limit for other jobs.
      if (rateLimitRemaining <= job.reserve || rateLimitShortRemaining <= 2) {
        photoBackfillWait(getNextRetryTime(), "Rate limit reserve reached.");
        rateLimitRemaining = Math.max(rateLimitRemaining, job.reserve + 1);
        rateLimitShortRemaining = Math.max(rateLimitShortRemaining, 3);
        break;
      }

      const activity = byId.get(String(target.id));
      const id = String(target.id);
      try {
        requestCount = 0;
        const res = await stravaFetch(`https://www.strava.com/api/v3/activities/${encodeURIComponent(id)}`);

        if (res.status === 429) {
          photoBackfillWait(getNextRetryTime(), "Rate limited (429).");
          break;
        }
        if (res.status === 404 || res.status === 410) {
          // Deleted/inaccessible activity: keep the existing value and never check it again.
          console.warn(`[Photo Backfill] Activity ${id} returned ${res.status}; keeping existing count.`);
          photoBackfill.markPhotoChecked(activity);
          job.doneIds.add(id);
          job.checkedThisRun += 1;
          consecutiveFailures = 0;
          dirty = true;
        } else if (res.status === 401 || res.status === 403) {
          throw Object.assign(new Error(`Strava responded ${res.status} (check authentication and activity:read_all scope)`), { fatal: true });
        } else if (!res.ok) {
          throw new Error(`Strava responded ${res.status} for activity ${id}`);
        } else {
          const detail = await res.json();
          const count = photoBackfill.photoCountFromDetail(detail);
          job.doneIds.add(id);
          if (count === undefined) console.warn(`[Photo Backfill] Activity ${id} had no photo total; left unverified.`);
          else photoBackfill.applyPhotoCount(activity, count);
          job.checkedThisRun += 1;
          consecutiveFailures = 0;
          dirty = true;
        }
        job.lastError = null;
        job.mode = "running";
        job.message = `Checked ${job.checkedThisRun} activities this run`;
        if (job.checkedThisRun % PHOTO_SAVE_EVERY === 0) persist({ lastError: null });
      } catch (err) {
        console.error("[Photo Backfill Job] Error:", err);
        job.doneIds.add(id);
        consecutiveFailures += 1;
        if (err.fatal || consecutiveFailures >= PHOTO_MAX_CONSECUTIVE_FAILURES) {
          job.lastError = err.message;
          job.mode = "error";
          job.message = err.message;
          persist({ lastError: err.message });
          finished = true;
          break;
        }
      }
    }

    if (dirty) persist();
    if (!finished && !job.stopRequested && !job.nextRetryAt) await sleep(250);
  }

  job.running = false;
  if (job.stopRequested) {
    job.mode = "stopped";
    job.message = "Photo backfill stopped";
  }
}

/* SEGMENT RANK BACKFILL (one leaderboard request per candidate segment, plus one /athlete request per run) */

function getSegmentRankCandidates(cache) {
  return segmentRanks.buildRankCandidates(cache.segmentData, cache.activities);
}

function getSegmentRankStatus() {
  const cache = ensureCacheShape(loadCache());
  const candidates = getSegmentRankCandidates(cache);
  const pending = segmentRanks.selectSegmentsToCheck(candidates, cache.segmentRanks);
  const meta = cache.segmentRankMeta;
  return {
    running: segmentRankJob.running,
    stopRequested: segmentRankJob.stopRequested,
    startedAt: segmentRankJob.startedAt,
    lastRunAt: segmentRankJob.lastRunAt || meta.lastRunAt || null,
    nextRetryAt: segmentRankJob.nextRetryAt,
    mode: segmentRankJob.mode,
    message: segmentRankJob.message,
    lastError: segmentRankJob.lastError || meta.lastError || null,
    refresh: segmentRankJob.refresh,
    totalCandidates: candidates.length,
    checked: candidates.length - pending.length,
    remaining: pending.length,
    stale: segmentRanks.selectSegmentsToCheck(candidates, cache.segmentRanks, { refresh: true, maxAgeDays: segmentRankJob.maxAgeDays }).length - pending.length,
    completed: candidates.length > 0 && pending.length === 0,
    counts: segmentRanks.summarizeRanks(cache.segmentRanks),
    reserve: segmentRankJob.reserve
  };
}

function setSegmentRankError(message) {
  segmentRankJob.lastError = message;
  const cache = ensureCacheShape(loadCache());
  cache.segmentRankMeta.lastError = message;
  saveCache(cache, { skipClusters: true });
}

async function fetchAthleteName() {
  try {
    const res = await stravaFetch("https://www.strava.com/api/v3/athlete");
    if (!res.ok) return null;
    const a = await res.json();
    return a && a.firstname ? { firstname: a.firstname, lastname: a.lastname || "" } : null;
  } catch (err) {
    return null;
  }
}

/* One /athlete call per sync. Records a dated follower/following snapshot only when Strava returns numeric counts. */
async function recordAthleteSnapshot(cache) {
  try {
    const res = await stravaFetch("https://www.strava.com/api/v3/athlete");
    if (!res.ok) return;
    const snapshot = engagementBackfill.athleteSnapshotFrom(await res.json());
    if (!snapshot) return;
    cache.athleteSnapshots = engagementBackfill.appendAthleteSnapshot(cache.athleteSnapshots, snapshot);
    saveCache(cache, { skipClusters: true });
  } catch (err) {
    console.error("[Athlete Snapshot] Skipped:", err.message);
  }
}

async function fetchSegmentLeaderboard(segmentId) {
  const res = await stravaFetch(`https://www.strava.com/api/v3/segments/${encodeURIComponent(segmentId)}/leaderboard?per_page=3`);
  let json = null;
  if (res.ok) {
    try { json = await res.json(); } catch (err) { json = null; }
  }
  return { status: res.status, ok: res.ok, json };
}

async function runSegmentRankJobLoop() {
  if (segmentRankJob.running) return;

  segmentRankJob.running = true;
  segmentRankJob.stopRequested = false;
  segmentRankJob.mode = "running";
  segmentRankJob.message = "Segment rank backfill running";
  segmentRankJob.lastError = null;
  segmentRankJob.checkedThisRun = 0;
  let athlete;

  try {
    const first = ensureCacheShape(loadCache());
    first.segmentRankMeta.lastError = null;
    saveCache(first, { skipClusters: true });

    while (!segmentRankJob.stopRequested) {
      if (segmentRankJob.nextRetryAt) {
        const retryAt = new Date(segmentRankJob.nextRetryAt).getTime();
        if (retryAt > Date.now()) {
          segmentRankJob.mode = "waiting";
          segmentRankJob.message = `Waiting until ${new Date(segmentRankJob.nextRetryAt).toLocaleString()} to retry`;
          await sleep(Math.min(retryAt - Date.now(), 60000));
          continue;
        }
        segmentRankJob.nextRetryAt = null;
        segmentRankJob.mode = "running";
      }

      if (!access_token) {
        segmentRankJob.mode = "error";
        segmentRankJob.message = "Not authenticated";
        break;
      }

      if (rateLimitRemaining <= segmentRankJob.reserve || rateLimitShortRemaining <= 5) {
        const nextRetry = getNextRetryTime();
        segmentRankJob.nextRetryAt = nextRetry.toISOString();
        segmentRankJob.mode = "waiting";
        segmentRankJob.message = `Rate limit reserve reached. Waiting until ${nextRetry.toLocaleString()}`;
        rateLimitRemaining = Math.max(rateLimitRemaining, segmentRankJob.reserve + 1);
        rateLimitShortRemaining = Math.max(rateLimitShortRemaining, 6);
        continue;
      }

      const cache = ensureCacheShape(loadCache());
      const candidates = getSegmentRankCandidates(cache);
      const queue = segmentRanks.selectSegmentsToCheck(candidates, cache.segmentRanks, {
        refresh: segmentRankJob.refresh, maxAgeDays: segmentRankJob.maxAgeDays
      });
      if (!queue.length) {
        segmentRankJob.mode = "complete";
        segmentRankJob.message = candidates.length ? "Segment rank backfill complete" : "No candidate segments (no cached PR efforts on rides)";
        return;
      }

      if (athlete === undefined) athlete = await fetchAthleteName();

      requestCount = 0;
      // Stay inside the reserve for the whole batch, not just at the start.
      const result = await segmentRanks.runRankBatch({
        queue: queue.slice(0, segmentRankJob.batchSize),
        ranks: cache.segmentRanks,
        athlete,
        fetchLeaderboard: fetchSegmentLeaderboard,
        canContinue: () => !segmentRankJob.stopRequested
          && rateLimitRemaining > segmentRankJob.reserve && rateLimitShortRemaining > 5
      });

      const now = new Date().toISOString();
      cache.segmentRankMeta.lastRunAt = now;
      segmentRankJob.lastRunAt = now;
      segmentRankJob.checkedThisRun += result.checked;
      saveCache(cache, { skipClusters: true });

      if (result.stopped === "rate_limited") {
        const nextRetry = getNextRetryTime();
        segmentRankJob.nextRetryAt = nextRetry.toISOString();
        segmentRankJob.mode = "waiting";
        segmentRankJob.message = `Rate limited (429). Waiting until ${nextRetry.toLocaleString()}`;
        continue;
      }
      if (result.stopped === "forbidden" || result.stopped === "error") {
        segmentRankJob.mode = "error";
        segmentRankJob.message = result.error;
        setSegmentRankError(result.error);
        return;
      }
      segmentRankJob.message = `Checked ${segmentRankJob.checkedThisRun} segments this run`;
      await sleep(500);
    }
  } catch (err) {
    console.error("[Segment Rank Job] Error:", err);
    segmentRankJob.mode = "error";
    segmentRankJob.message = `Error: ${err.message}`;
    try { setSegmentRankError(segmentRankJob.message); } catch (e) { /* ignore */ }
  } finally {
    segmentRankJob.running = false;
    if (segmentRankJob.stopRequested) {
      segmentRankJob.mode = "stopped";
      segmentRankJob.message = "Segment rank backfill stopped";
    }
  }
}

/* SEGMENT DETAIL BACKFILL (one /segments/{id} request per segment: min/max elevation, max grade, shape) */

function getSegmentDetailStatus() {
  const cache = ensureCacheShape(loadCache());
  const candidates = segmentDetails.buildDetailCandidates(cache.segmentData, cache.activities);
  const pending = segmentDetails.selectDetailsToFetch(candidates, cache.segmentDetails);
  const meta = cache.segmentDetailMeta;
  return {
    running: segmentDetailJob.running,
    stopRequested: segmentDetailJob.stopRequested,
    startedAt: segmentDetailJob.startedAt,
    lastRunAt: segmentDetailJob.lastRunAt || meta.lastRunAt || null,
    nextRetryAt: segmentDetailJob.nextRetryAt,
    mode: segmentDetailJob.mode,
    message: segmentDetailJob.message,
    lastError: segmentDetailJob.lastError || meta.lastError || null,
    refresh: segmentDetailJob.refresh,
    totalCandidates: candidates.length,
    checked: candidates.length - pending.length,
    remaining: pending.length,
    skipped597: segmentDetails.selectSkipped597(candidates, cache.segmentDetails).map(c => c.id),
    completed: candidates.length > 0 && pending.length === 0,
    reserve: segmentDetailJob.reserve
  };
}

function setSegmentDetailError(message) {
  segmentDetailJob.lastError = message;
  const cache = ensureCacheShape(loadCache());
  cache.segmentDetailMeta.lastError = message;
  saveCache(cache, { skipClusters: true });
}

async function fetchSegmentDetail(segmentId) {
  const res = await stravaFetch(`https://www.strava.com/api/v3/segments/${encodeURIComponent(segmentId)}`);
  let json = null;
  if (res.ok) {
    try { json = await res.json(); } catch (err) { json = null; }
  }
  return { status: res.status, ok: res.ok, json };
}

async function runSegmentDetailJobLoop() {
  if (segmentDetailJob.running) return;

  const job = segmentDetailJob;
  job.running = true;
  job.stopRequested = false;
  job.mode = "running";
  job.message = "Segment detail backfill running";
  job.lastError = null;
  job.checkedThisRun = 0;
  // A refresh re-fetches every segment once; later loop passes only fetch what is still missing.
  let refresh = job.refresh;
  const refreshedAt = new Date().toISOString();

  try {
    const first = ensureCacheShape(loadCache());
    const retryIds = job.retrySkipped
      ? new Set(segmentDetails.selectSkipped597(
        segmentDetails.buildDetailCandidates(first.segmentData, first.activities), first.segmentDetails
      ).map(c => c.id))
      : null;
    first.segmentDetailMeta.lastError = null;
    saveCache(first, { skipClusters: true });

    while (!job.stopRequested) {
      if (job.nextRetryAt) {
        const retryAt = new Date(job.nextRetryAt).getTime();
        if (retryAt > Date.now()) {
          job.mode = "waiting";
          job.message = `Waiting until ${new Date(job.nextRetryAt).toLocaleString()} to retry`;
          await sleep(Math.min(retryAt - Date.now(), 60000));
          continue;
        }
        job.nextRetryAt = null;
        job.mode = "running";
      }

      if (!access_token) {
        job.mode = "error";
        job.message = "Not authenticated";
        break;
      }

      if (rateLimitRemaining <= job.reserve || rateLimitShortRemaining <= 5) {
        const nextRetry = getNextRetryTime();
        job.nextRetryAt = nextRetry.toISOString();
        job.mode = "waiting";
        job.message = `Rate limit reserve reached. Waiting until ${nextRetry.toLocaleString()}`;
        rateLimitRemaining = Math.max(rateLimitRemaining, job.reserve + 1);
        rateLimitShortRemaining = Math.max(rateLimitShortRemaining, 6);
        continue;
      }

      const cache = ensureCacheShape(loadCache());
      const candidates = segmentDetails.buildDetailCandidates(cache.segmentData, cache.activities);
      let queue = segmentDetails.selectDetailsToFetch(candidates, cache.segmentDetails);
      if (refresh) queue = candidates.filter(c => !cache.segmentDetails[c.id] || !(cache.segmentDetails[c.id].checkedAt >= refreshedAt));
      if (retryIds) queue = candidates.filter(c => retryIds.has(c.id));
      if (!queue.length) {
        job.mode = "complete";
        job.message = candidates.length ? "Segment detail backfill complete" : "No candidate segments (no cached segment efforts on rides)";
        return;
      }

      const result = await segmentDetails.runDetailBatch({
        queue: queue.slice(0, job.batchSize),
        details: cache.segmentDetails,
        fetchDetail: fetchSegmentDetail,
        canContinue: () => !job.stopRequested && rateLimitRemaining > job.reserve && rateLimitShortRemaining > 5
      });

      const now = new Date().toISOString();
      cache.segmentDetailMeta.lastRunAt = now;
      job.lastRunAt = now;
      job.checkedThisRun += result.checked;
      saveCache(cache, { skipClusters: true });
      if (retryIds) queue.slice(0, result.checked).forEach(c => retryIds.delete(c.id));

      if (result.stopped === "rate_limited") {
        const nextRetry = getNextRetryTime();
        job.nextRetryAt = nextRetry.toISOString();
        job.mode = "waiting";
        job.message = `Rate limited (429). Waiting until ${nextRetry.toLocaleString()}`;
        continue;
      }
      if (result.stopped === "forbidden" || result.stopped === "error") {
        job.mode = "error";
        job.message = result.error;
        setSegmentDetailError(result.error);
        return;
      }
      job.message = `Fetched ${job.checkedThisRun} segments this run`;
      await sleep(500);
    }
  } catch (err) {
    console.error("[Segment Detail Job] Error:", err);
    job.mode = "error";
    job.message = `Error: ${err.message}`;
    try { setSegmentDetailError(job.message); } catch (e) { /* ignore */ }
  } finally {
    job.running = false;
    if (job.stopRequested) {
      job.mode = "stopped";
      job.message = "Segment detail backfill stopped";
    }
  }
}

/* SEGMENT EFFORT BACKFILL (GET /segment_efforts per segment: efforts the activity detail omitted) */

function loadWatchedSegments() {
  const stored = loadSettings().watchedSegments;
  return Array.isArray(stored) ? stored : [];
}

function effortCandidates(cache) {
  return segmentEfforts.buildEffortCandidates(cache.segmentData, cache.activities, {
    watched: loadWatchedSegments(),
    minTries: segmentEffortJob.minTries
  });
}

function getSegmentEffortStatus() {
  const cache = ensureCacheShape(loadCache());
  const candidates = effortCandidates(cache);
  const pending = segmentEfforts.selectEffortsToCheck(candidates, cache.segmentEffortSync);
  const meta = cache.segmentEffortMeta;
  return {
    running: segmentEffortJob.running,
    stopRequested: segmentEffortJob.stopRequested,
    startedAt: segmentEffortJob.startedAt,
    lastRunAt: segmentEffortJob.lastRunAt || meta.lastRunAt || null,
    nextRetryAt: segmentEffortJob.nextRetryAt,
    mode: segmentEffortJob.mode,
    message: segmentEffortJob.message,
    lastError: segmentEffortJob.lastError || meta.lastError || null,
    refresh: segmentEffortJob.refresh,
    minTries: segmentEffortJob.minTries,
    totalCandidates: candidates.length,
    checked: candidates.length - pending.length,
    remaining: pending.length,
    skippedNotFound: candidates.filter(c => cache.segmentEffortSync[c.id]?.status === "skipped" && cache.segmentEffortSync[c.id]?.reason === "HTTP 404").map(c => c.id),
    totalAdded: meta.totalAdded || 0,
    addedThisRun: segmentEffortJob.addedThisRun,
    completed: candidates.length > 0 && pending.length === 0,
    reserve: segmentEffortJob.reserve
  };
}

function setSegmentEffortError(message) {
  segmentEffortJob.lastError = message;
  const cache = ensureCacheShape(loadCache());
  cache.segmentEffortMeta.lastError = message;
  saveCache(cache, { skipClusters: true });
}

async function fetchSegmentEffortPage(segmentId, page) {
  const url = `https://www.strava.com/api/v3/segment_efforts?segment_id=${encodeURIComponent(segmentId)}&per_page=${segmentEfforts.PER_PAGE}&page=${page}`;
  const res = await stravaFetch(url);
  let json = null;
  if (res.ok) {
    try { json = await res.json(); } catch (err) { json = null; }
  }
  return { status: res.status, ok: res.ok, json };
}

async function runSegmentEffortJobLoop() {
  if (segmentEffortJob.running) return;

  const job = segmentEffortJob;
  job.running = true;
  job.stopRequested = false;
  job.mode = "running";
  job.message = "Segment effort backfill running";
  job.lastError = null;
  job.checkedThisRun = 0;
  job.addedThisRun = 0;
  // A refresh re-checks every segment once; later loop passes only check what is still pending.
  const refresh = job.refresh;
  const refreshedAt = new Date().toISOString();

  try {
    const first = ensureCacheShape(loadCache());
    first.segmentEffortMeta.lastError = null;
    saveCache(first, { skipClusters: true });

    while (!job.stopRequested) {
      if (job.nextRetryAt) {
        const retryAt = new Date(job.nextRetryAt).getTime();
        if (retryAt > Date.now()) {
          job.mode = "waiting";
          job.message = `Waiting until ${new Date(job.nextRetryAt).toLocaleString()} to retry`;
          await sleep(Math.min(retryAt - Date.now(), 60000));
          continue;
        }
        job.nextRetryAt = null;
        job.mode = "running";
      }

      if (!access_token) {
        job.mode = "error";
        job.message = "Not authenticated";
        break;
      }

      if (rateLimitRemaining <= job.reserve || rateLimitShortRemaining <= 5) {
        const nextRetry = getNextRetryTime();
        job.nextRetryAt = nextRetry.toISOString();
        job.mode = "waiting";
        job.message = `Rate limit reserve reached. Waiting until ${nextRetry.toLocaleString()}`;
        rateLimitRemaining = Math.max(rateLimitRemaining, job.reserve + 1);
        rateLimitShortRemaining = Math.max(rateLimitShortRemaining, 6);
        continue;
      }

      const cache = ensureCacheShape(loadCache());
      const candidates = effortCandidates(cache);
      let queue = segmentEfforts.selectEffortsToCheck(candidates, cache.segmentEffortSync);
      if (refresh) queue = candidates.filter(c => !cache.segmentEffortSync[c.id] || !(cache.segmentEffortSync[c.id].checkedAt >= refreshedAt));
      if (!queue.length) {
        job.mode = "complete";
        job.message = candidates.length ? "Segment effort backfill complete" : "No candidate segments (no cached segment efforts on rides)";
        return;
      }

      const result = await segmentEfforts.runEffortBatch({
        queue: queue.slice(0, job.batchSize),
        segmentData: cache.segmentData,
        synced: cache.segmentEffortSync,
        fetchPage: fetchSegmentEffortPage,
        normalize: normalizeSegmentEffort,
        canContinue: () => !job.stopRequested && rateLimitRemaining > job.reserve && rateLimitShortRemaining > 5
      });

      const now = new Date().toISOString();
      cache.segmentEffortMeta.lastRunAt = now;
      cache.segmentEffortMeta.totalAdded = (cache.segmentEffortMeta.totalAdded || 0) + result.added;
      job.lastRunAt = now;
      job.checkedThisRun += result.checked;
      job.addedThisRun += result.added;
      saveCache(cache, { skipClusters: true });

      if (result.stopped === "rate_limited") {
        const nextRetry = getNextRetryTime();
        job.nextRetryAt = nextRetry.toISOString();
        job.mode = "waiting";
        job.message = `Rate limited (429). Waiting until ${nextRetry.toLocaleString()}`;
        continue;
      }
      if (result.stopped === "forbidden" || result.stopped === "error") {
        job.mode = "error";
        job.message = result.error;
        setSegmentEffortError(result.error);
        return;
      }
      job.message = `Checked ${job.checkedThisRun} segments, added ${job.addedThisRun} missing efforts this run`;
      await sleep(500);
    }
  } catch (err) {
    console.error("[Segment Effort Job] Error:", err);
    job.mode = "error";
    job.message = `Error: ${err.message}`;
    try { setSegmentEffortError(job.message); } catch (e) { /* ignore */ }
  } finally {
    job.running = false;
    if (job.stopRequested) {
      job.mode = "stopped";
      job.message = "Segment effort backfill stopped";
    }
  }
}

/* API */

// Resolve bike types at response time so existing caches and every analytics response carry them.
app.use("/api/analytics", (req, res, next) => {
  const json = res.json.bind(res);
  res.json = body => json(applyBikeTypes(body));
  next();
});

app.get("/api/analytics/auto", async (req, res) => {
  if (!access_token) {
    return res.status(401).json({ error: "Not authenticated" });
  }

  const cache = ensureCacheShape(loadCache());

  if (cache) {
    return res.json({
      cached: true,
      ...cache,
      prBackfill: getPrBackfillStatus(),
      geoBackfillStatus: getGeoBackfillStatus(),
      elapsedBackfillStatus: getElapsedBackfillStatus(),
      engagementBackfillStatus: getEngagementBackfillStatus(),
      photoBackfillStatus: getPhotoBackfillStatus(),
      segmentRankStatus: getSegmentRankStatus(),
      segmentDetailStatus: getSegmentDetailStatus(),
      segmentEffortStatus: getSegmentEffortStatus(),
      message: "Loaded from local cache.json"
    });
  }

  return res.json({
    cached: false,
    message: "No local data available — populate from the API."
  });
});

app.post("/api/pr-backfill/start", requireAdmin, async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  const cache = ensureCacheShape(loadCache());
  if (!cache || !cache.activities || cache.activities.length === 0) {
    return res.status(400).json({ error: "No cache available. Run a full data pull first." });
  }

  if (geoBackfillJob.running) {
    return res.status(409).json({ error: "Geo backfill is running. Stop it before starting the PR backfill." });
  }
  if (elapsedBackfillJob.running) {
    return res.status(409).json({ error: "Elapsed time backfill is running. Stop it before starting the PR backfill." });
  }
  if (engagementBackfillJob.running) {
    return res.status(409).json({ error: "Engagement backfill is running. Stop it before starting the PR backfill." });
  }
  if (photoBackfillJob.running) {
    return res.status(409).json({ error: "Photo backfill is running. Stop it before starting the PR backfill." });
  }

  if (prBackfillJob.running) {
    return res.json({
      ok: true,
      alreadyRunning: true,
      prBackfill: getPrBackfillStatus(),
      message: "PR backfill already running"
    });
  }

  prBackfillJob = {
    ...prBackfillJob,
    running: false,
    stopRequested: false,
    startedAt: new Date().toISOString(),
    lastRunAt: null,
    nextRetryAt: null,
    mode: "starting",
    message: "PR backfill starting",
    totalEligible: cache.segmentBackfill.totalEligible || 0,
    remaining: cache.segmentBackfill.remaining || 0,
    nextIndex: cache.segmentBackfill.nextIndex || 0,
    fetchedThisRun: 0,
    processed: 0,
    completed: false,
    batchSize: Number(req.query.batchSize || req.body?.batchSize || 25),
    reserve: Number(req.query.reserve || req.body?.reserve || 25),
    idlePasses: 0
  };

  runPrBackfillJobLoop();

  return res.json({
    ok: true,
    prBackfill: getPrBackfillStatus(),
    message: "PR backfill started"
  });
});

app.post("/api/pr-backfill/stop", requireAdmin, async (req, res) => {
  prBackfillJob.stopRequested = true;
  return res.json({
    ok: true,
    prBackfill: getPrBackfillStatus(),
    message: "PR backfill stop requested"
  });
});

app.get("/api/pr-backfill/status", requireAdmin, async (req, res) => {
  return res.json({
    ok: true,
    prBackfill: getPrBackfillStatus()
  });
});

app.post("/api/geo-backfill/start", requireAdmin, async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  const cache = ensureCacheShape(loadCache());
  if (!cache.activities.length) {
    return res.status(400).json({ error: "No cache available. Run a full data pull first." });
  }
  if (geoBackfillJob.running) {
    return res.json({ ok: true, alreadyRunning: true, geoBackfill: getGeoBackfillStatus(), message: "Geo backfill already running" });
  }
  if (prBackfillJob.running) {
    return res.status(409).json({ error: "PR backfill is running. Stop it before starting the geo backfill." });
  }
  if (elapsedBackfillJob.running) {
    return res.status(409).json({ error: "Elapsed time backfill is running. Stop it before starting the geo backfill." });
  }
  if (engagementBackfillJob.running) {
    return res.status(409).json({ error: "Engagement backfill is running. Stop it before starting the geo backfill." });
  }
  if (photoBackfillJob.running) {
    return res.status(409).json({ error: "Photo backfill is running. Stop it before starting the geo backfill." });
  }

  const restart = req.query.restart === "1" || (req.body && req.body.restart === true);
  const status = getGeoBackfillStatus();
  if (status.completed && !restart) {
    return res.json({ ok: true, geoBackfill: status, message: "Geo backfill already complete" });
  }
  if (restart || status.completed) {
    cache.geoBackfill = { nextPage: 1, completed: false, lastRunAt: cache.geoBackfill.lastRunAt, pagesDone: 0 };
    saveCache(cache, { skipClusters: true });
  }

  const reserve = Number(req.query.reserve || (req.body && req.body.reserve) || 25);
  geoBackfillJob = {
    ...geoBackfillJob,
    running: false,
    stopRequested: false,
    startedAt: new Date().toISOString(),
    nextRetryAt: null,
    mode: "starting",
    message: "Geo backfill starting",
    reserve: Number.isFinite(reserve) && reserve >= 0 ? reserve : 25
  };

  runGeoBackfillJobLoop();

  return res.json({ ok: true, geoBackfill: getGeoBackfillStatus(), message: "Geo backfill started" });
});

app.post("/api/geo-backfill/stop", requireAdmin, async (req, res) => {
  geoBackfillJob.stopRequested = true;
  return res.json({ ok: true, geoBackfill: getGeoBackfillStatus(), message: "Geo backfill stop requested" });
});

app.get("/api/geo-backfill/status", requireAdmin, async (req, res) => {
  return res.json({ ok: true, geoBackfill: getGeoBackfillStatus() });
});

app.post("/api/segment-ranks/start", requireAdmin, async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  const cache = ensureCacheShape(loadCache());
  if (!cache.activities.length) {
    return res.status(400).json({ error: "No cache available. Run a full data pull first." });
  }
  if (segmentRankJob.running) {
    return res.json({ ok: true, alreadyRunning: true, segmentRanks: getSegmentRankStatus(), message: "Segment rank backfill already running" });
  }
  if (elapsedBackfillJob.running) {
    return res.status(409).json({ error: "Elapsed time backfill is running. Stop it before starting the segment rank backfill." });
  }
  if (engagementBackfillJob.running) {
    return res.status(409).json({ error: "Engagement backfill is running. Stop it before starting the segment rank backfill." });
  }
  if (photoBackfillJob.running) {
    return res.status(409).json({ error: "Photo backfill is running. Stop it before starting the segment rank backfill." });
  }
  if (segmentDetailJob.running) {
    return res.status(409).json({ error: "Segment detail backfill is running. Stop it before starting the segment rank backfill." });
  }
  if (segmentEffortJob.running) {
    return res.status(409).json({ error: "Segment effort backfill is running. Stop it before starting the segment rank backfill." });
  }

  const body = req.body || {};
  const refresh = req.query.refresh === "1" || body.refresh === true;
  const reserve = Number(req.query.reserve || body.reserve || 25);
  const maxAge = Number(req.query.maxAgeDays || body.maxAgeDays || segmentRanks.DEFAULT_MAX_AGE_DAYS);
  segmentRankJob = {
    ...segmentRankJob,
    running: false,
    stopRequested: false,
    startedAt: new Date().toISOString(),
    nextRetryAt: null,
    mode: "starting",
    message: refresh ? "Segment rank refresh starting" : "Segment rank backfill starting",
    lastError: null,
    refresh,
    maxAgeDays: Number.isFinite(maxAge) && maxAge >= 0 ? maxAge : segmentRanks.DEFAULT_MAX_AGE_DAYS,
    reserve: Number.isFinite(reserve) && reserve >= 0 ? reserve : 25
  };

  runSegmentRankJobLoop();

  return res.json({ ok: true, segmentRanks: getSegmentRankStatus(), message: refresh ? "Segment rank refresh started" : "Segment rank backfill started" });
});

app.post("/api/segment-ranks/stop", requireAdmin, async (req, res) => {
  segmentRankJob.stopRequested = true;
  return res.json({ ok: true, segmentRanks: getSegmentRankStatus(), message: "Segment rank backfill stop requested" });
});

app.get("/api/segment-ranks/status", requireAdmin, async (req, res) => {
  return res.json({ ok: true, segmentRanks: getSegmentRankStatus() });
});

app.post("/api/segment-details/start", requireAdmin, async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  const cache = ensureCacheShape(loadCache());
  if (!cache.activities.length) {
    return res.status(400).json({ error: "No cache available. Run a full data pull first." });
  }
  if (segmentDetailJob.running) {
    return res.json({ ok: true, alreadyRunning: true, segmentDetails: getSegmentDetailStatus(), message: "Segment detail backfill already running" });
  }
  const others = [
    [prBackfillJob, "PR backfill"],
    [geoBackfillJob, "Geo backfill"],
    [elapsedBackfillJob, "Elapsed time backfill"],
    [engagementBackfillJob, "Engagement backfill"],
    [photoBackfillJob, "Photo backfill"],
    [segmentRankJob, "Segment rank backfill"],
    [segmentEffortJob, "Segment effort backfill"]
  ];
  for (const [job, label] of others) {
    if (job.running) return res.status(409).json({ error: `${label} is running. Stop it before starting the segment detail backfill.` });
  }

  const body = req.body || {};
  const refresh = req.query.refresh === "1" || body.refresh === true;
  const retrySkipped = req.query.retrySkipped === "1" || body.retrySkipped === true;
  if (refresh && retrySkipped) return res.status(400).json({ error: "Choose either refresh or retry skipped." });
  const reserve = Number(req.query.reserve || body.reserve || 25);
  segmentDetailJob = {
    ...segmentDetailJob,
    running: false,
    stopRequested: false,
    startedAt: new Date().toISOString(),
    nextRetryAt: null,
    mode: "starting",
    message: retrySkipped ? "Retrying skipped segment details" : refresh ? "Segment detail refresh starting" : "Segment detail backfill starting",
    lastError: null,
    refresh,
    retrySkipped,
    reserve: Number.isFinite(reserve) && reserve >= 0 ? reserve : 25
  };

  runSegmentDetailJobLoop();

  return res.json({ ok: true, segmentDetails: getSegmentDetailStatus(), message: retrySkipped ? "Retrying skipped segment details" : refresh ? "Segment detail refresh started" : "Segment detail backfill started" });
});

app.post("/api/segment-details/stop", requireAdmin, async (req, res) => {
  segmentDetailJob.stopRequested = true;
  return res.json({ ok: true, segmentDetails: getSegmentDetailStatus(), message: "Segment detail backfill stop requested" });
});

app.get("/api/segment-details/status", requireAdmin, async (req, res) => {
  return res.json({ ok: true, segmentDetails: getSegmentDetailStatus() });
});

app.post("/api/segment-fetch", requireAdmin, async (req, res) => {
  const input = req.body?.segmentId;
  if (typeof input !== "string" || !/^\d{1,15}$/.test(input) || /^0+$/.test(input)) {
    return res.status(400).json({ error: "Enter a valid numeric segment ID." });
  }
  const id = input.replace(/^0+/, "");
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });
  if (targetSegmentRunning || activeAnalyticsPulls || [prBackfillJob, geoBackfillJob, elapsedBackfillJob, engagementBackfillJob,
    photoBackfillJob, segmentRankJob, segmentDetailJob, segmentEffortJob].some(job => job.running)) {
    return res.status(409).json({ error: "Stop any running backfill or segment fetch first." });
  }
  if (!loadCache()?.activities?.length) return res.status(400).json({ error: "No activity cache available. Pull activities first." });
  targetSegmentRunning = true;
  try {
    const result = await targetSegment.fetchTargetSegment(id, { fetchDetail: fetchSegmentDetail, fetchPage: fetchSegmentEffortPage });
    const stored = loadCache();
    if (!stored?.activities?.length) throw new Error("The activity cache is unavailable; no segment data was saved.");
    const cache = ensureCacheShape(stored);
    const counts = targetSegment.saveTargetSegment(cache, id, result, normalizeSegmentEffort);
    Object.assign(cache, computeAnalytics(cache.activities, cache.segmentData));
    saveCache(cache);
    return res.json({ ok: true, segmentId: id, ...counts });
  } catch (err) {
    console.error(`[Segment Fetch] Segment ${id}:`, err);
    return res.status(502).json({ error: err.message });
  } finally {
    targetSegmentRunning = false;
  }
});

app.post("/api/segment-efforts/start", requireAdmin, async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  const cache = ensureCacheShape(loadCache());
  if (!cache.activities.length) {
    return res.status(400).json({ error: "No cache available. Run a full data pull first." });
  }
  if (segmentEffortJob.running) {
    return res.json({ ok: true, alreadyRunning: true, segmentEfforts: getSegmentEffortStatus(), message: "Segment effort backfill already running" });
  }
  const others = [
    [prBackfillJob, "PR backfill"],
    [geoBackfillJob, "Geo backfill"],
    [elapsedBackfillJob, "Elapsed time backfill"],
    [engagementBackfillJob, "Engagement backfill"],
    [photoBackfillJob, "Photo backfill"],
    [segmentRankJob, "Segment rank backfill"],
    [segmentDetailJob, "Segment detail backfill"]
  ];
  for (const [job, label] of others) {
    if (job.running) return res.status(409).json({ error: `${label} is running. Stop it before starting the segment effort backfill.` });
  }

  const body = req.body || {};
  const refresh = req.query.refresh === "1" || body.refresh === true;
  const reserve = Number(req.query.reserve || body.reserve || 25);
  const minTries = Math.floor(Number(req.query.minTries || body.minTries || segmentEfforts.DEFAULT_MIN_TRIES));
  segmentEffortJob = {
    ...segmentEffortJob,
    running: false,
    stopRequested: false,
    startedAt: new Date().toISOString(),
    nextRetryAt: null,
    mode: "starting",
    message: refresh ? "Segment effort re-check starting" : "Segment effort backfill starting",
    lastError: null,
    refresh,
    minTries: Number.isFinite(minTries) && minTries >= 1 ? minTries : segmentEfforts.DEFAULT_MIN_TRIES,
    reserve: Number.isFinite(reserve) && reserve >= 0 ? reserve : 25
  };

  runSegmentEffortJobLoop();

  return res.json({ ok: true, segmentEfforts: getSegmentEffortStatus(), message: refresh ? "Segment effort re-check started" : "Segment effort backfill started" });
});

app.post("/api/segment-efforts/stop", requireAdmin, async (req, res) => {
  segmentEffortJob.stopRequested = true;
  return res.json({ ok: true, segmentEfforts: getSegmentEffortStatus(), message: "Segment effort backfill stop requested" });
});

app.get("/api/segment-efforts/status", requireAdmin, async (req, res) => {
  return res.json({ ok: true, segmentEfforts: getSegmentEffortStatus() });
});

/* MATCHED RIDES */

app.get("/api/matched-rides", async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  const period = req.query.period || "all";
  if (!["all", "year", "month"].includes(period)) {
    return res.status(400).json({ error: "period must be all, year or month" });
  }
  const type = req.query.type || "routes";
  if (!["routes", "segments"].includes(type)) {
    return res.status(400).json({ error: "type must be routes or segments" });
  }
  const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    return res.status(400).json({ error: "limit must be an integer between 1 and 500" });
  }

  const opts = { limit };
  if (period !== "all" && req.query.year !== undefined) {
    const year = Number(req.query.year);
    if (!Number.isInteger(year) || year < 1970 || year > 3000) return res.status(400).json({ error: "year must be a 4 digit year" });
    opts.year = year;
  }
  if (period === "year" && opts.year === undefined) return res.status(400).json({ error: "year is required when period=year" });
  if (period === "month") {
    const month = Number(req.query.month);
    if (!Number.isInteger(month) || month < 1 || month > 12) return res.status(400).json({ error: "month must be 1-12 when period=month" });
    opts.month = month;
  }

  const cache = ensureCacheShape(loadCache());
  const rows = type === "segments"
    ? routeMatching.segmentLeaderboard(cache.segmentData, opts)
    : routeMatching.routeLeaderboard(cache.routeClusters, cache.activities, opts);
  return res.json({ type, period, year: opts.year ?? null, month: opts.month ?? null, limit, rows, geoBackfill: getGeoBackfillStatus(), elapsedBackfill: getElapsedBackfillStatus() });
});

app.post("/api/elapsed-backfill/start", requireAdmin, async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  const cache = ensureCacheShape(loadCache());
  if (!cache.activities.length) {
    return res.status(400).json({ error: "No cache available. Run a full data pull first." });
  }
  if (elapsedBackfillJob.running) {
    return res.json({ ok: true, alreadyRunning: true, elapsedBackfill: getElapsedBackfillStatus(), message: "Elapsed time backfill already running" });
  }
  if (prBackfillJob.running) {
    return res.status(409).json({ error: "PR backfill is running. Stop it before starting the elapsed time backfill." });
  }
  if (geoBackfillJob.running) {
    return res.status(409).json({ error: "Geo backfill is running. Stop it before starting the elapsed time backfill." });
  }
  if (segmentRankJob.running) {
    return res.status(409).json({ error: "Segment rank backfill is running. Stop it before starting the elapsed time backfill." });
  }
  if (segmentDetailJob.running) {
    return res.status(409).json({ error: "Segment detail backfill is running. Stop it before starting the elapsed time backfill." });
  }
  if (segmentEffortJob.running) {
    return res.status(409).json({ error: "Segment effort backfill is running. Stop it before starting the elapsed time backfill." });
  }
  if (engagementBackfillJob.running) {
    return res.status(409).json({ error: "Engagement backfill is running. Stop it before starting the elapsed time backfill." });
  }
  if (photoBackfillJob.running) {
    return res.status(409).json({ error: "Photo backfill is running. Stop it before starting the elapsed time backfill." });
  }

  const restart = req.query.restart === "1" || (req.body && req.body.restart === true);
  const status = getElapsedBackfillStatus();
  if (status.completed && !restart) {
    return res.json({ ok: true, elapsedBackfill: status, message: "Elapsed time backfill already complete" });
  }
  if (restart || status.completed) {
    cache.elapsedBackfill = { ...elapsedBackfill.defaultElapsedBackfill(), lastRunAt: cache.elapsedBackfill.lastRunAt };
    saveCache(cache, { skipClusters: true });
  }

  const reserve = Number(req.query.reserve || (req.body && req.body.reserve) || 25);
  elapsedBackfillJob = {
    ...elapsedBackfillJob,
    running: false,
    stopRequested: false,
    startedAt: new Date().toISOString(),
    nextRetryAt: null,
    lastError: null,
    mode: "starting",
    message: "Elapsed time backfill starting",
    reserve: Number.isFinite(reserve) && reserve >= 0 ? reserve : 25
  };

  runElapsedBackfillJobLoop();

  return res.json({ ok: true, elapsedBackfill: getElapsedBackfillStatus(), message: "Elapsed time backfill started" });
});

app.post("/api/elapsed-backfill/stop", requireAdmin, async (req, res) => {
  elapsedBackfillJob.stopRequested = true;
  return res.json({ ok: true, elapsedBackfill: getElapsedBackfillStatus(), message: "Elapsed time backfill stop requested" });
});

app.get("/api/elapsed-backfill/status", requireAdmin, async (req, res) => {
  return res.json({ ok: true, elapsedBackfill: getElapsedBackfillStatus() });
});

app.post("/api/engagement-backfill/start", requireAdmin, async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  const cache = ensureCacheShape(loadCache());
  if (!cache.activities.length) {
    return res.status(400).json({ error: "No cache available. Run a full data pull first." });
  }
  if (engagementBackfillJob.running) {
    return res.json({ ok: true, alreadyRunning: true, engagementBackfill: getEngagementBackfillStatus(), message: "Engagement backfill already running" });
  }
  if (prBackfillJob.running) {
    return res.status(409).json({ error: "PR backfill is running. Stop it before starting the engagement backfill." });
  }
  if (geoBackfillJob.running) {
    return res.status(409).json({ error: "Geo backfill is running. Stop it before starting the engagement backfill." });
  }
  if (elapsedBackfillJob.running) {
    return res.status(409).json({ error: "Elapsed time backfill is running. Stop it before starting the engagement backfill." });
  }
  if (segmentRankJob.running) {
    return res.status(409).json({ error: "Segment rank backfill is running. Stop it before starting the engagement backfill." });
  }
  if (segmentDetailJob.running) {
    return res.status(409).json({ error: "Segment detail backfill is running. Stop it before starting the engagement backfill." });
  }
  if (segmentEffortJob.running) {
    return res.status(409).json({ error: "Segment effort backfill is running. Stop it before starting the engagement backfill." });
  }
  if (photoBackfillJob.running) {
    return res.status(409).json({ error: "Photo backfill is running. Stop it before starting the engagement backfill." });
  }

  const body = req.body || {};
  const refresh = req.query.refresh === "1" || body.refresh === true;
  const restart = req.query.restart === "1" || body.restart === true;
  const status = getEngagementBackfillStatus();
  if (!refresh) {
    if (status.completed && !restart) {
      return res.json({ ok: true, engagementBackfill: status, message: "Engagement backfill already complete" });
    }
    if (restart || status.completed) {
      cache.engagementBackfill = { ...engagementBackfill.defaultEngagementBackfill(), lastRunAt: cache.engagementBackfill.lastRunAt };
      saveCache(cache, { skipClusters: true });
    }
  }

  const reserve = Number(req.query.reserve || body.reserve || 25);
  const maxPages = Math.floor(Number(req.query.maxPages || body.maxPages || engagementBackfill.DEFAULT_REFRESH_PAGES));
  engagementBackfillJob = {
    ...engagementBackfillJob,
    running: false,
    stopRequested: false,
    startedAt: new Date().toISOString(),
    nextRetryAt: null,
    lastError: null,
    mode: "starting",
    message: refresh ? "Engagement refresh starting" : "Engagement backfill starting",
    refresh,
    maxPages: Number.isFinite(maxPages) && maxPages >= 1 ? Math.min(maxPages, 50) : engagementBackfill.DEFAULT_REFRESH_PAGES,
    refreshPage: 1,
    reserve: Number.isFinite(reserve) && reserve >= 0 ? reserve : 25
  };

  runEngagementBackfillJobLoop();

  return res.json({ ok: true, engagementBackfill: getEngagementBackfillStatus(), message: refresh ? "Engagement refresh started" : "Engagement backfill started" });
});

app.post("/api/engagement-backfill/stop", requireAdmin, async (req, res) => {
  engagementBackfillJob.stopRequested = true;
  return res.json({ ok: true, engagementBackfill: getEngagementBackfillStatus(), message: "Engagement backfill stop requested" });
});

app.get("/api/engagement-backfill/status", requireAdmin, async (req, res) => {
  return res.json({ ok: true, engagementBackfill: getEngagementBackfillStatus() });
});

app.post("/api/photo-backfill/start", requireAdmin, async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  const cache = ensureCacheShape(loadCache());
  if (!cache.activities.length) {
    return res.status(400).json({ error: "No cache available. Run a full data pull first." });
  }
  if (photoBackfillJob.running) {
    return res.json({ ok: true, alreadyRunning: true, photoBackfill: getPhotoBackfillStatus(), message: "Photo backfill already running" });
  }
  const others = [
    [prBackfillJob, "PR backfill"],
    [geoBackfillJob, "Geo backfill"],
    [elapsedBackfillJob, "Elapsed time backfill"],
    [engagementBackfillJob, "Engagement backfill"],
    [segmentRankJob, "Segment rank backfill"],
    [segmentDetailJob, "Segment detail backfill"],
    [segmentEffortJob, "Segment effort backfill"]
  ];
  for (const [job, label] of others) {
    if (job.running) return res.status(409).json({ error: `${label} is running. Stop it before starting the photo backfill.` });
  }

  const body = req.body || {};
  const recheck = req.query.recheck === "1" || body.recheck === true;
  const recent = req.query.recent === "1" || body.recent === true;
  const scope = recheck ? "recheck" : recent ? "recent" : "all";
  const defaultMax = recheck ? photoBackfill.DEFAULT_RECENT_RECHECK : photoBackfill.DEFAULT_RECENT_CHECK;
  const maxActivities = Math.floor(Number(req.query.maxActivities || body.maxActivities || defaultMax));
  const reserve = Number(req.query.reserve || body.reserve || 25);

  if (scope === "all" && !photoBackfill.pickNextBatch(cache.activities, 1).length) {
    return res.json({ ok: true, photoBackfill: getPhotoBackfillStatus(), message: "Photo backfill already complete" });
  }

  photoBackfillJob = {
    ...photoBackfillJob,
    running: false,
    stopRequested: false,
    startedAt: new Date().toISOString(),
    nextRetryAt: null,
    lastError: null,
    mode: "starting",
    message: scope === "recheck" ? "Photo re-check starting" : scope === "recent" ? "Photo check of new activities starting" : "Photo backfill starting",
    scope,
    maxActivities: Number.isFinite(maxActivities) && maxActivities >= 1 ? Math.min(maxActivities, 500) : defaultMax,
    doneIds: new Set(),
    checkedThisRun: 0,
    reserve: Number.isFinite(reserve) && reserve >= 0 ? reserve : 25
  };

  runPhotoBackfillJobLoop();

  return res.json({ ok: true, photoBackfill: getPhotoBackfillStatus(), message: "Photo backfill started" });
});

app.post("/api/photo-backfill/stop", requireAdmin, async (req, res) => {
  photoBackfillJob.stopRequested = true;
  return res.json({ ok: true, photoBackfill: getPhotoBackfillStatus(), message: "Photo backfill stop requested" });
});

app.get("/api/photo-backfill/status", requireAdmin, async (req, res) => {
  return res.json({ ok: true, photoBackfill: getPhotoBackfillStatus() });
});

app.post("/api/matched-rides/recompute", requireAdmin, async (req, res) => {
  const cache = ensureCacheShape(loadCache());
  if (!cache.activities.length) return res.status(400).json({ error: "No cache available. Run a full data pull first." });
  if (geoBackfillJob.running) return res.status(409).json({ error: "Geo backfill is running. Try again when it finishes." });
  if (elapsedBackfillJob.running) return res.status(409).json({ error: "Elapsed time backfill is running. Try again when it finishes." });
  if (engagementBackfillJob.running) return res.status(409).json({ error: "Engagement backfill is running. Try again when it finishes." });
  if (photoBackfillJob.running) return res.status(409).json({ error: "Photo backfill is running. Try again when it finishes." });
  cache.routeClusters = routeMatching.emptyRouteClusters();
  saveCache(cache); // rebuilds every cluster from scratch
  const clusters = cache.routeClusters.clusters;
  return res.json({
    ok: true,
    clusters: clusters.length,
    rides: Object.keys(cache.routeClusters.index).length,
    repeatedRoutes: clusters.filter(c => c.activityIds.length > 1).length,
    message: "Route clusters recomputed"
  });
});

app.get("/api/analytics", requireAdmin, async (req, res) => {
  if (!access_token) return res.status(401).json({ error: "Not authenticated" });

  activeAnalyticsPulls++;
  try {
  const full = req.query.full === "1";
  const refresh = req.query.refresh === "1";
  const resume = req.query.resume === "1";
  const updated = req.query.updated === "1";
  const cache = ensureCacheShape(loadCache());
  const fetchSegments = req.query.segments === "1";

  requestCount = 0;
  const mode = full
    ? "FULL"
    : refresh
      ? (updated ? "REFRESH_UPDATED" : "REFRESH")
      : resume
        ? "RESUME"
        : "AUTO";

  console.log(`\n[API Call] Starting ${mode} pull. fetchSegments=${fetchSegments}`);

  if (full || refresh || resume || !cache.activities.length) {
    await recordAthleteSnapshot(cache);
  }

  if (full) {
    const allActivities = await fetchAllActivitiesOnce();
    // Keep counts already verified by the photo backfill (the list endpoint's photo value is unreliable).
    const cachedById = new Map((cache.activities || []).map(a => [String(a.id), a]));
    for (const a of allActivities) photoBackfill.carryPhotoCheck(a, cachedById.get(String(a.id)));

    if (!allActivities || allActivities.length === 0) {
      return res.json({
        error: "Strava returned no activities. Check authentication, scope, or rate limits."
      });
    }

    const segmentEffortsFull = {};
    const segmentData = await fetchSegmentEffortsForActivities(allActivities, {}, fetchSegments, { fullMarks: segmentEffortsFull });
    const { activityCounts, gearTotals, annualStats, bikeYearStats } = computeAnalytics(allActivities, segmentData);
    const gearDetails = await fetchMissingGearDetails({}, gearTotals);

    const newCache = setSegmentBackfillMeta({
      activities: allActivities,
      segmentData,
      segmentEffortsFull,
      segmentRanks: cache.segmentRanks,
      segmentRankMeta: cache.segmentRankMeta,
      segmentDetails: cache.segmentDetails,
      segmentDetailMeta: cache.segmentDetailMeta,
      segmentEffortSync: cache.segmentEffortSync,
      segmentEffortMeta: cache.segmentEffortMeta,
      elapsedBackfill: cache.elapsedBackfill,
      engagementBackfill: cache.engagementBackfill,
      photoBackfill: cache.photoBackfill,
      athleteSnapshots: cache.athleteSnapshots,
      activityCounts,
      gearTotals,
      gearDetails,
      annualStats,
      bikeYearStats
    }, {
      enabled: false,
      nextIndex: 0,
      completed: false,
      lastRunAt: null,
      totalEligible: allActivities.filter(a => a.sport_type === "Ride").length,
      fetchedThisRun: 0,
      remaining: allActivities.filter(a => a.sport_type === "Ride").length
    });

    saveCache(newCache);

    return res.json({
      cached: false,
      ...newCache,
      prBackfill: getPrBackfillStatus(),
      message: `Full data pull complete. (${requestCount} API calls, ${allActivities.length} activities)`
    });
  }

  if (resume) {
    if (!cache || !cache.activities || cache.activities.length === 0) {
      return res.json({ error: "No cache to resume from. Run a full pull first." });
    }

    const oldestCached = cache.activities[cache.activities.length - 1];
    const olderActivities = await fetchActivitiesBefore(oldestCached.start_date);

    if (!olderActivities || olderActivities.length === 0) {
      return res.json({
        cached: true,
        ...cache,
        prBackfill: getPrBackfillStatus(),
        message: "Resume: No older activities found. Cache appears complete."
      });
    }

    const allActivities = cache.activities.concat(olderActivities);
    const segmentEffortsFull = { ...(cache.segmentEffortsFull || {}) };
    const segmentData = await fetchSegmentEffortsForActivities(olderActivities, cache.segmentData || {}, fetchSegments, { fullMarks: segmentEffortsFull });
    const { activityCounts, gearTotals, annualStats, bikeYearStats } = computeAnalytics(allActivities, segmentData);
    const gearDetails = await fetchMissingGearDetails(cache.gearDetails, gearTotals);

    const rideCount = allActivities.filter(a => a.sport_type === "Ride").length;
    const remaining = allActivities.filter(a => a.sport_type === "Ride" && !(a.id in segmentData)).length;

    const newCache = setSegmentBackfillMeta({
      ...cache,
      activities: allActivities,
      segmentData,
      segmentEffortsFull,
      activityCounts,
      gearTotals,
      gearDetails,
      annualStats,
      bikeYearStats
    }, {
      enabled: true,
      nextIndex: cache.segmentBackfill?.nextIndex || 0,
      completed: remaining === 0,
      lastRunAt: cache.segmentBackfill?.lastRunAt || null,
      totalEligible: rideCount,
      fetchedThisRun: 0,
      remaining
    });

    saveCache(newCache);

    return res.json({
      cached: false,
      ...newCache,
      prBackfill: getPrBackfillStatus(),
      message: `Resume complete. Added ${olderActivities.length} older activities. (${requestCount} API calls, ${allActivities.length} total activities)`
    });
  }

  if (!refresh && cache && cache.activities.length) {
    return res.json({
      cached: true,
      ...cache,
      prBackfill: getPrBackfillStatus(),
      message: `Loaded from cache.json (${cache.activities.length} activities)`
    });
  }

  if (!cache || !cache.activities || cache.activities.length === 0) {
    const allActivities = await fetchAllActivitiesOnce();

    if (!allActivities || allActivities.length === 0) {
      return res.json({
        error: "Strava returned no activities. Check authentication, scope, or rate limits."
      });
    }

    const segmentEffortsFull = {};
    const segmentData = await fetchSegmentEffortsForActivities(allActivities, {}, fetchSegments, { fullMarks: segmentEffortsFull });
    const { activityCounts, gearTotals, annualStats, bikeYearStats } = computeAnalytics(allActivities, segmentData);
    const gearDetails = await fetchMissingGearDetails({}, gearTotals);

    const rideCount = allActivities.filter(a => a.sport_type === "Ride").length;

    const newCache = setSegmentBackfillMeta({
      activities: allActivities,
      segmentData,
      segmentEffortsFull,
      segmentRanks: cache.segmentRanks,
      segmentRankMeta: cache.segmentRankMeta,
      segmentDetails: cache.segmentDetails,
      segmentDetailMeta: cache.segmentDetailMeta,
      segmentEffortSync: cache.segmentEffortSync,
      segmentEffortMeta: cache.segmentEffortMeta,
      elapsedBackfill: cache.elapsedBackfill,
      engagementBackfill: cache.engagementBackfill,
      photoBackfill: cache.photoBackfill,
      athleteSnapshots: cache.athleteSnapshots,
      activityCounts,
      gearTotals,
      gearDetails,
      annualStats,
      bikeYearStats
    }, {
      enabled: false,
      nextIndex: 0,
      completed: false,
      lastRunAt: null,
      totalEligible: rideCount,
      fetchedThisRun: 0,
      remaining: rideCount
    });

    saveCache(newCache);

    return res.json({
      cached: false,
      ...newCache,
      prBackfill: getPrBackfillStatus(),
      message: `Initial full fetch complete. (${requestCount} API calls, ${allActivities.length} activities)`
    });
  }

  if (updated) {
    const recentActivities = await fetchRecentActivitiesPage();
    const { changed, added } = findChangedActivities(recentActivities, cache.activities);

    if ((!recentActivities || recentActivities.length === 0) && (!added.length && !changed.length)) {
      return res.json({
        cached: true,
        ...cache,
        prBackfill: getPrBackfillStatus(),
        message: `No updated activities found. (${cache.activities.length} activities in cache)`
      });
    }

    const changedRideIds = changed
      .filter(activity => activity.sport_type === "Ride")
      .map(activity => activity.id);

    const previousRideIdsThatChanged = changed
      .map(activity => {
        const existing = (cache.activities || []).find(cached => String(cached.id) === String(activity.id));
        return existing?.sport_type === "Ride" ? existing.id : null;
      })
      .filter(Boolean);

    const segmentData = { ...(cache.segmentData || {}) };

    const segmentEffortsFull = { ...(cache.segmentEffortsFull || {}) };

    for (const id of previousRideIdsThatChanged) {
      delete segmentData[id];
      delete segmentEffortsFull[id];
    }

    const mergedActivities = mergeActivitiesById(recentActivities, cache.activities);

    const refreshedSegmentData = await fetchSegmentEffortsForActivities(
      changed,
      segmentData,
      fetchSegments,
      { forceActivityIds: changedRideIds, fullMarks: segmentEffortsFull }
    );

    const { activityCounts, gearTotals, annualStats, bikeYearStats } = computeAnalytics(mergedActivities, refreshedSegmentData);
    const gearDetails = await fetchMissingGearDetails(cache.gearDetails, gearTotals);

    const rideCount = mergedActivities.filter(a => a.sport_type === "Ride").length;
    const remaining = mergedActivities.filter(a => a.sport_type === "Ride" && !(a.id in refreshedSegmentData)).length;

    const newCache = setSegmentBackfillMeta({
      ...cache,
      activities: mergedActivities,
      segmentData: refreshedSegmentData,
      segmentEffortsFull,
      activityCounts,
      gearTotals,
      gearDetails,
      annualStats,
      bikeYearStats
    }, {
      enabled: true,
      nextIndex: cache.segmentBackfill?.nextIndex || 0,
      completed: remaining === 0,
      lastRunAt: cache.segmentBackfill?.lastRunAt || null,
      totalEligible: rideCount,
      fetchedThisRun: 0,
      remaining
    });

    saveCache(newCache);

    return res.json({
      cached: false,
      ...newCache,
      prBackfill: getPrBackfillStatus(),
      message: `Refresh complete. Added ${added.length} new and re-synced ${changed.length - added.length} updated activities. (${requestCount} API calls, ${mergedActivities.length} total)`
    });
  }

  const newestDate = cache.activities[0].start_date;
  const newActs = await fetchNewActivitiesSince(newestDate);

  if (!newActs || newActs.length === 0) {
    return res.json({
      cached: true,
      ...cache,
      prBackfill: getPrBackfillStatus(),
      message: `No new activities. (${cache.activities.length} activities in cache)`
    });
  }

  const allActivities = newActs.concat(cache.activities);
  const segmentEffortsFull = { ...(cache.segmentEffortsFull || {}) };
  const segmentData = await fetchSegmentEffortsForActivities(newActs, cache.segmentData || {}, fetchSegments, { fullMarks: segmentEffortsFull });
  const { activityCounts, gearTotals, annualStats, bikeYearStats } = computeAnalytics(allActivities, segmentData);
  const gearDetails = await fetchMissingGearDetails(cache.gearDetails, gearTotals);

  const rideCount = allActivities.filter(a => a.sport_type === "Ride").length;
  const remaining = allActivities.filter(a => a.sport_type === "Ride" && !(a.id in segmentData)).length;

  const newCache = setSegmentBackfillMeta({
    ...cache,
    activities: allActivities,
    segmentData,
    segmentEffortsFull,
    activityCounts,
    gearTotals,
    gearDetails,
    annualStats,
    bikeYearStats
  }, {
    enabled: true,
    nextIndex: cache.segmentBackfill?.nextIndex || 0,
    completed: remaining === 0,
    lastRunAt: cache.segmentBackfill?.lastRunAt || null,
    totalEligible: rideCount,
    fetchedThisRun: 0,
    remaining
  });

  saveCache(newCache);

  res.json({
    cached: false,
    ...newCache,
    prBackfill: getPrBackfillStatus(),
    message: `Added ${newActs.length} new activities. (${requestCount} API calls, ${allActivities.length} total)`
  });
  } finally {
    activeAnalyticsPulls--;
  }
});

/* START */

/* BIKE IMAGES */

const path = require("path");
const BIKE_IMAGES_DIR = path.join(__dirname, "public", "images", "bikes");
const BIKE_MANIFEST_PATH = path.join(BIKE_IMAGES_DIR, "manifest.json");
const GEAR_ID_RE = /^[A-Za-z0-9_-]+$/;
const FILENAME_RE = /^[A-Za-z0-9_-]+\.(jpg|png|webp|gif)$/;
const IMAGE_EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
const bikeImageUpload = express.raw({ type: "image/*", limit: "15mb" });

function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buf.toString("ascii", 0, 3) === "GIF") return "image/gif";
  return null;
}

function readBikeManifest() {
  try {
    const data = JSON.parse(fs.readFileSync(BIKE_MANIFEST_PATH, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch (err) {
    return {};
  }
}

function writeBikeManifest(manifest) {
  fs.mkdirSync(BIKE_IMAGES_DIR, { recursive: true });
  const tmp = `${BIKE_MANIFEST_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2));
  fs.renameSync(tmp, BIKE_MANIFEST_PATH);
}

function bikeImageUrls(manifest, gearId) {
  return (manifest[gearId] || []).map(f => `/dashboard/images/bikes/${gearId}/${f}`);
}

function validateBikeImageRequest(req, res) {
  const { gearId } = req.params;
  if (!GEAR_ID_RE.test(gearId)) {
    res.status(400).json({ error: "Invalid gear id" });
    return null;
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(415).json({ error: "Body must be a jpeg, png, webp or gif image" });
    return null;
  }
  const mime = detectImageType(req.body);
  const declared = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (!mime || !IMAGE_EXT[declared] || mime !== declared) {
    res.status(415).json({ error: "Unsupported or mismatched image type" });
    return null;
  }
  return { gearId, ext: IMAGE_EXT[mime] };
}

function resolveBikeImage(manifest, gearId, filename) {
  const name = path.basename(String(filename));
  if (!GEAR_ID_RE.test(gearId) || name !== filename || !FILENAME_RE.test(name)) return null;
  const list = manifest[gearId] || [];
  const index = list.indexOf(name);
  if (index === -1) return null;
  return { name, index, file: path.join(BIKE_IMAGES_DIR, gearId, name) };
}

app.get("/api/bike-images", (req, res) => {
  const manifest = readBikeManifest();
  const out = {};
  Object.keys(manifest).forEach(gid => {
    if (GEAR_ID_RE.test(gid)) out[gid] = bikeImageUrls(manifest, gid);
  });
  res.json(out);
});

app.post("/api/bike-images/:gearId", bikeImageUpload, (req, res) => {
  const v = validateBikeImageRequest(req, res);
  if (!v) return;
  try {
    const dir = path.join(BIKE_IMAGES_DIR, v.gearId);
    fs.mkdirSync(dir, { recursive: true });
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${v.ext}`;
    fs.writeFileSync(path.join(dir, name), req.body);
    const manifest = readBikeManifest();
    manifest[v.gearId] = [...(manifest[v.gearId] || []), name];
    writeBikeManifest(manifest);
    res.status(201).json({ gearId: v.gearId, images: bikeImageUrls(manifest, v.gearId) });
  } catch (err) {
    console.error("Bike image upload failed:", err);
    res.status(500).json({ error: "Failed to save image" });
  }
});

app.put("/api/bike-images/:gearId/:filename", bikeImageUpload, (req, res) => {
  const manifest = readBikeManifest();
  const target = resolveBikeImage(manifest, req.params.gearId, req.params.filename);
  if (!target) return res.status(404).json({ error: "Image not found" });
  const v = validateBikeImageRequest(req, res);
  if (!v) return;
  try {
    const dir = path.join(BIKE_IMAGES_DIR, v.gearId);
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${v.ext}`;
    fs.writeFileSync(path.join(dir, name), req.body);
    manifest[v.gearId][target.index] = name;
    writeBikeManifest(manifest);
    fs.rmSync(target.file, { force: true });
    res.json({ gearId: v.gearId, images: bikeImageUrls(manifest, v.gearId) });
  } catch (err) {
    console.error("Bike image replace failed:", err);
    res.status(500).json({ error: "Failed to replace image" });
  }
});

app.delete("/api/bike-images/:gearId/:filename", (req, res) => {
  const manifest = readBikeManifest();
  const target = resolveBikeImage(manifest, req.params.gearId, req.params.filename);
  if (!target) return res.status(404).json({ error: "Image not found" });
  try {
    manifest[req.params.gearId].splice(target.index, 1);
    if (!manifest[req.params.gearId].length) delete manifest[req.params.gearId];
    writeBikeManifest(manifest);
    fs.rmSync(target.file, { force: true });
    res.json({ gearId: req.params.gearId, images: bikeImageUrls(manifest, req.params.gearId) });
  } catch (err) {
    console.error("Bike image delete failed:", err);
    res.status(500).json({ error: "Failed to delete image" });
  }
});

app.use("/api/bike-images", (err, req, res, next) => {
  if (err && err.type === "entity.too.large") return res.status(413).json({ error: "Image exceeds 15 MB limit" });
  if (err) return res.status(400).json({ error: "Invalid request" });
  next();
});

const SETTINGS_FILE = require("path").join(__dirname, "settings.json");
const THEME_ID_RE = /^[a-z0-9-]{1,40}$/;
const MAX_HIDDEN_THEMES = 100;

function loadSettings(strict = false) {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    if (strict && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))) throw new Error("Settings must be an object");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    console.error("Settings corrupted:", err);
    if (strict) throw err;
    return {};
  }
}

function getRouteMatchingConfig() {
  try {
    return routeMatching.validateMatchConfig(loadSettings().routeMatching || {});
  } catch (err) {
    console.error("Invalid routeMatching settings; using defaults:", err.message);
    return {};
  }
}

function saveSettings(data) {
  const tmp = SETTINGS_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, SETTINGS_FILE);
}

app.use("/api/bike-attributes", require("./lib/bikeAttributes").createBikeAttributesRouter({
  definitionsFile: path.join(__dirname, "bike-attributes.json"),
  loadSettings: () => loadSettings(true),
  saveSettings
}));

app.get("/api/settings", (req, res) => {
  const settings = loadSettings();
  const out = {};
  if (Array.isArray(settings.hiddenThemes)) {
    out.hiddenThemes = settings.hiddenThemes.filter(id => typeof id === "string" && THEME_ID_RE.test(id));
  } else {
    out.hiddenThemes = [];
  }
  res.json(Object.assign(out, {
    hasHiddenThemes: Array.isArray(settings.hiddenThemes),
    routeMatching: { ...routeMatching.DEFAULT_MATCH_CONFIG, ...getRouteMatchingConfig() }
  }));
});

app.put("/api/settings/route-matching", (req, res) => {
  let routeMatchingConfig;
  try {
    routeMatchingConfig = routeMatching.validateMatchConfig(req.body && req.body.routeMatching);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  try {
    const settings = loadSettings();
    settings.routeMatching = routeMatchingConfig;
    saveSettings(settings);
    const cache = loadCache();
    if (cache && Array.isArray(cache.activities)) {
      cache.routeClusters = routeMatching.emptyRouteClusters(routeMatchingConfig);
      saveCache(cache);
    }
    res.json({ routeMatching: { ...routeMatching.DEFAULT_MATCH_CONFIG, ...routeMatchingConfig } });
  } catch (err) {
    console.error("Failed to save route-matching settings:", err);
    res.status(500).json({ error: "Failed to save route-matching settings" });
  }
});

app.put("/api/settings/hidden-themes", (req, res) => {
  const list = req.body && req.body.hiddenThemes;
  if (!Array.isArray(list) || list.length > MAX_HIDDEN_THEMES ||
      !list.every(id => typeof id === "string" && THEME_ID_RE.test(id))) {
    return res.status(400).json({ error: "hiddenThemes must be an array of up to 100 theme IDs ([a-z0-9-], 1-40 chars)" });
  }
  try {
    const settings = loadSettings();
    settings.hiddenThemes = [...new Set(list)];
    saveSettings(settings);
    res.json({ hiddenThemes: settings.hiddenThemes });
  } catch (err) {
    console.error("Failed to save settings:", err);
    res.status(500).json({ error: "Failed to save settings" });
  }
});

const SEGMENT_ID_RE = /^\d{1,15}$/;
const MAX_EXCLUDED_SEGMENTS = 5000;

app.get("/api/settings/excluded-segments", (req, res) => {
  const stored = loadSettings().excludedSegments;
  const list = Array.isArray(stored) ? stored.filter(id => typeof id === "string" && SEGMENT_ID_RE.test(id)) : [];
  res.json({ excludedSegments: list });
});

app.get("/api/settings/watched-segments", (req, res) => {
  const stored = loadSettings().watchedSegments;
  res.json({ watchedSegments: Array.isArray(stored) ? stored.filter(id => typeof id === "string" && SEGMENT_ID_RE.test(id)) : [] });
});

app.put("/api/settings/watched-segments", (req, res) => {
  const list = req.body && req.body.watchedSegments;
  if (!Array.isArray(list) || list.length > MAX_EXCLUDED_SEGMENTS ||
      !list.every(id => typeof id === "string" && SEGMENT_ID_RE.test(id))) {
    return res.status(400).json({ error: "watchedSegments must be an array of up to 5000 numeric segment ID strings" });
  }
  try {
    const settings = loadSettings();
    settings.watchedSegments = [...new Set(list)];
    saveSettings(settings);
    res.json({ watchedSegments: settings.watchedSegments });
  } catch (err) {
    console.error("Failed to save settings:", err);
    res.status(500).json({ error: "Failed to save settings" });
  }
});

app.put("/api/settings/excluded-segments", (req, res) => {
  const list = req.body && req.body.excludedSegments;
  if (!Array.isArray(list) || list.length > MAX_EXCLUDED_SEGMENTS ||
      !list.every(id => typeof id === "string" && SEGMENT_ID_RE.test(id))) {
    return res.status(400).json({ error: "excludedSegments must be an array of up to 5000 numeric segment ID strings" });
  }
  try {
    const settings = loadSettings();
    settings.excludedSegments = [...new Set(list)];
    saveSettings(settings);
    res.json({ excludedSegments: settings.excludedSegments });
  } catch (err) {
    console.error("Failed to save settings:", err);
    res.status(500).json({ error: "Failed to save settings" });
  }
});

const MAX_FOCUS_ENTRIES = 50;
const clamp01 = n => Math.min(1, Math.max(0, n));

function sanitizeBikePhotoPrefs(input) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  if (typeof input.cover === "string" && FILENAME_RE.test(input.cover)) out.cover = input.cover;
  const focus = {};
  if (input.focus && typeof input.focus === "object" && !Array.isArray(input.focus)) {
    Object.keys(input.focus).forEach(name => {
      const pt = input.focus[name];
      if (!FILENAME_RE.test(name) || !pt || typeof pt !== "object") return;
      if (typeof pt.x !== "number" || typeof pt.y !== "number" || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
      focus[name] = { x: clamp01(pt.x), y: clamp01(pt.y) };
    });
  }
  if (Object.keys(focus).length) out.focus = focus;
  return out;
}

app.get("/api/bike-photo-prefs", (req, res) => {
  const stored = loadSettings().bikePhotoPrefs;
  const out = {};
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    Object.keys(stored).forEach(gid => {
      if (!GEAR_ID_RE.test(gid)) return;
      const prefs = sanitizeBikePhotoPrefs(stored[gid]);
      if (prefs.cover || prefs.focus) out[gid] = prefs;
    });
  }
  res.json(out);
});

app.put("/api/bike-photo-prefs/:gearId", (req, res) => {
  const gearId = req.params.gearId;
  const body = req.body;
  if (!GEAR_ID_RE.test(gearId)) return res.status(400).json({ error: "Invalid gear id" });
  if (!body || typeof body !== "object" || Array.isArray(body)) return res.status(400).json({ error: "Body must be a JSON object" });
  const prefs = {};
  if (body.cover !== undefined && body.cover !== null) {
    if (typeof body.cover !== "string" || !FILENAME_RE.test(body.cover)) return res.status(400).json({ error: "cover must be null or a valid image filename" });
    prefs.cover = body.cover;
  }
  if (body.focus !== undefined) {
    const focus = body.focus;
    if (!focus || typeof focus !== "object" || Array.isArray(focus)) return res.status(400).json({ error: "focus must be an object keyed by image filename" });
    const names = Object.keys(focus);
    if (names.length > MAX_FOCUS_ENTRIES) return res.status(400).json({ error: `focus may have at most ${MAX_FOCUS_ENTRIES} entries` });
    const clean = {};
    for (const name of names) {
      const pt = focus[name];
      if (!FILENAME_RE.test(name)) return res.status(400).json({ error: "focus keys must be valid image filenames" });
      if (!pt || typeof pt !== "object" || typeof pt.x !== "number" || typeof pt.y !== "number" || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
        return res.status(400).json({ error: "focus values must be { x, y } with finite numbers" });
      }
      clean[name] = { x: clamp01(pt.x), y: clamp01(pt.y) };
    }
    if (names.length) prefs.focus = clean;
  }
  try {
    const settings = loadSettings();
    const all = settings.bikePhotoPrefs && typeof settings.bikePhotoPrefs === "object" && !Array.isArray(settings.bikePhotoPrefs) ? settings.bikePhotoPrefs : {};
    if (prefs.cover || prefs.focus) all[gearId] = prefs; else delete all[gearId];
    settings.bikePhotoPrefs = all;
    saveSettings(settings);
    res.json({ gearId, prefs });
  } catch (err) {
    console.error("Failed to save bike photo prefs:", err);
    res.status(500).json({ error: "Failed to save settings" });
  }
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Server running on port ${port}`);
  const configured = Object.keys(bike_types).length;
  console.log(`[Config] Loaded ${configured} bike_types entries (restart the server after editing config.local.js).`);
  if (configured) {
    const cache = loadCache();
    const seen = new Set((cache?.activities || []).map(a => a.gear_id).filter(Boolean));
    Object.keys(cache?.gearDetails || {}).forEach(id => seen.add(id));
    if (seen.size) {
      const unmatched = findUnmatchedBikeTypes([...seen]);
      if (unmatched.length) console.warn(`[Config] bike_types ids not found in cache: ${unmatched.join(", ")}`);
    }
  }
});
