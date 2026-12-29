// All calls use relative URLs so the app always talks to the server that served it.

export class ApiError extends Error {
  constructor(message, { status, unauthenticated } = {}) {
    super(message);
    this.status = status;
    this.unauthenticated = Boolean(unauthenticated);
  }
}

const ADMIN_PW_KEY = "adminPw";

/** fetch() for Data / Admin endpoints: sends the shared admin password (prompted once, kept in localStorage). */
export async function adminFetch(url, options = {}) {
  let pw = null;
  try { pw = localStorage.getItem(ADMIN_PW_KEY); } catch { /* storage unavailable */ }
  if (!pw) {
    pw = window.prompt("Admin password:");
    if (!pw) throw new ApiError("Admin password required.", { status: 401 });
    try { localStorage.setItem(ADMIN_PW_KEY, pw); } catch { /* storage unavailable */ }
  }
  const res = await fetch(url, { ...options, headers: { ...(options.headers || {}), "x-admin-password": pw } });
  if (res.status === 401) {
    const body = await res.clone().json().catch(() => null);
    if (body?.error === "Unauthorized") {
      try { localStorage.removeItem(ADMIN_PW_KEY); } catch { /* ignore */ }
      throw new ApiError("Wrong password", { status: 401 });
    }
  }
  return res;
}

async function request(url, options, fetcher = fetch) {
  let res;
  try {
    res = await fetcher(url, options);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError("Could not reach the server. Is `node server.js` running?");
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (res.status === 429) throw new ApiError(data?.error || "Too many attempts", { status: 429 });
  if (res.status === 401) throw new ApiError(data?.error || "Not authenticated", { status: 401, unauthenticated: true });
  if (!res.ok && !data) throw new ApiError(`Request failed (${res.status})`, { status: res.status });
  return { data: data || {}, ok: res.ok, status: res.status };
}

export async function fetchAnalyticsAuto() {
  const { data } = await request("/api/analytics/auto");
  return data;
}

export async function fetchYearEndArt(options) {
  const { data, ok, status } = await request("/api/year-end-art", options);
  if (!ok || data.error) throw new ApiError(data.error || "Could not load background art.", { status });
  if (!Array.isArray(data.images) || !data.images.every(image => typeof image === "string")) {
    throw new ApiError("Invalid background art response.");
  }
  return data.images;
}

export const PULLS = {
  refresh: "/api/analytics?refresh=1&segments=1&updated=1",
  resume: "/api/analytics?resume=1",
  full: "/api/analytics?full=1"
};

export async function runPull(kind) {
  const { data } = await request(PULLS[kind], undefined, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function fetchGarminWellness(statusOnly = false) {
  const { data } = await request(`/api/garmin-wellness${statusOnly ? "?status=1" : ""}`, undefined, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function startGarminWellness(startDate) {
  const { data } = await request("/api/garmin-wellness/start", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startDate })
  }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

async function axsRequest(path, method = "GET", body) {
  const { data } = await request(`/api/axs/${path}`, {
    method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export const fetchAxsStatus = () => axsRequest("status");
export const saveAxsBikes = bikes => axsRequest("bikes", "PUT", { bikes });
export const startAxs = mode => axsRequest("start", "POST", { mode });
export const stopAxs = () => axsRequest("stop", "POST");
export const matchAxsRide = (activityId, garminId) => axsRequest("match", "POST", { activityId, garminId });

export async function fetchPrBackfillStatus() {
  const { data } = await request("/api/pr-backfill/status", undefined, adminFetch);
  return data.prBackfill;
}

export async function startPrBackfill() {
  const { data } = await request("/api/pr-backfill/start", { method: "POST" }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function stopPrBackfill() {
  const { data } = await request("/api/pr-backfill/stop", { method: "POST" }, adminFetch);
  return data;
}

export async function fetchGeoBackfillStatus() {
  const { data } = await request("/api/geo-backfill/status", undefined, adminFetch);
  return data.geoBackfill;
}

export async function startGeoBackfill() {
  const { data } = await request("/api/geo-backfill/start", { method: "POST" }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function stopGeoBackfill() {
  const { data } = await request("/api/geo-backfill/stop", { method: "POST" }, adminFetch);
  return data;
}

export async function fetchElapsedBackfillStatus() {
  const { data } = await request("/api/elapsed-backfill/status", undefined, adminFetch);
  return data.elapsedBackfill;
}

export async function startElapsedBackfill() {
  const { data } = await request("/api/elapsed-backfill/start", { method: "POST" }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function stopElapsedBackfill() {
  const { data } = await request("/api/elapsed-backfill/stop", { method: "POST" }, adminFetch);
  return data;
}

export async function fetchEngagementBackfillStatus() {
  const { data } = await request("/api/engagement-backfill/status", undefined, adminFetch);
  return data.engagementBackfill;
}

export async function startEngagementBackfill({ refresh = false } = {}) {
  const { data } = await request(`/api/engagement-backfill/start${refresh ? "?refresh=1" : ""}`, { method: "POST" }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function stopEngagementBackfill() {
  const { data } = await request("/api/engagement-backfill/stop", { method: "POST" }, adminFetch);
  return data;
}

export async function fetchPhotoBackfillStatus() {
  const { data } = await request("/api/photo-backfill/status", undefined, adminFetch);
  return data.photoBackfill;
}

/* mode: "all" (every unverified activity), "recent" (unverified among the newest), "recheck" (newest, even if verified) */
export async function startPhotoBackfill({ mode = "all" } = {}) {
  const query = mode === "recheck" ? "?recheck=1" : mode === "recent" ? "?recent=1" : "";
  const { data } = await request(`/api/photo-backfill/start${query}`, { method: "POST" }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function stopPhotoBackfill() {
  const { data } = await request("/api/photo-backfill/stop", { method: "POST" }, adminFetch);
  return data;
}

export async function fetchSegmentRankStatus() {
  const { data } = await request("/api/segment-ranks/status", undefined, adminFetch);
  return data.segmentRanks;
}

export async function startSegmentRanks({ refresh = false } = {}) {
  const { data } = await request(`/api/segment-ranks/start${refresh ? "?refresh=1" : ""}`, { method: "POST" }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function stopSegmentRanks() {
  const { data } = await request("/api/segment-ranks/stop", { method: "POST" }, adminFetch);
  return data;
}

export async function fetchSegmentDetailStatus() {
  const { data } = await request("/api/segment-details/status", undefined, adminFetch);
  return data.segmentDetails;
}

export async function fetchSegmentById(segmentId) {
  const { data } = await request("/api/segment-fetch", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ segmentId })
  }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function startSegmentDetails({ refresh = false, retrySkipped = false } = {}) {
  const query = retrySkipped ? "?retrySkipped=1" : refresh ? "?refresh=1" : "";
  const { data } = await request(`/api/segment-details/start${query}`, { method: "POST" }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function stopSegmentDetails() {
  const { data } = await request("/api/segment-details/stop", { method: "POST" }, adminFetch);
  return data;
}

export async function recomputeMatchedRides() {
  const { data } = await request("/api/matched-rides/recompute", { method: "POST" }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function fetchFeaturedActivities() {
  try {
    const res = await fetch("/dashboard/featured-activities.json", { cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/* Bike images: raw image body with the file's Content-Type. */
export const BIKE_IMAGES_API = "/api/bike-images";
export const BIKE_MAX_BYTES = 15 * 1024 * 1024;

export async function fetchBikeImages() {
  try {
    const res = await fetch(BIKE_IMAGES_API);
    return res.ok ? await res.json() : {};
  } catch (err) {
    console.warn("Could not load bike images", err);
    return {};
  }
}

export async function bikeImageRequest(method, gid, filename, file) {
  const url = `${BIKE_IMAGES_API}/${encodeURIComponent(gid)}${filename ? `/${encodeURIComponent(filename)}` : ""}`;
  const res = await fetch(url, {
    method,
    headers: file ? { "Content-Type": file.type, "X-Filename": encodeURIComponent(file.name) } : {},
    body: file || undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/* Bike photo prefs (cover + focal point), stored server-side in settings.json. */
export async function fetchBikeAttributes(gid) {
  const { data, ok, status } = await request(`/api/bike-attributes/${encodeURIComponent(gid)}`);
  if (!ok) throw new ApiError(data.error || `Request failed (${status})`);
  return data;
}

export async function saveBikeAttributes(gid, section, values) {
  const { data, ok, status } = await request(`/api/bike-attributes/${encodeURIComponent(gid)}/${encodeURIComponent(section)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(values)
  });
  if (!ok) throw new ApiError(data.error || `Request failed (${status})`);
  return data.values;
}

export const BIKE_PHOTO_PREFS_API = "/api/bike-photo-prefs";

export async function fetchBikePhotoPrefs() {
  try {
    const res = await fetch(BIKE_PHOTO_PREFS_API);
    const data = res.ok ? await res.json() : {};
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch (err) {
    console.warn("Could not load bike photo prefs", err);
    return {};
  }
}

export async function saveBikePhotoPrefs(gid, prefs) {
  const res = await fetch(`${BIKE_PHOTO_PREFS_API}/${encodeURIComponent(gid)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(prefs)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const EXCLUDED_SEGMENTS_API = "/api/settings/excluded-segments";

export async function fetchExcludedSegments() {
  try {
    const res = await fetch(EXCLUDED_SEGMENTS_API);
    const data = res.ok ? await res.json() : {};
    return Array.isArray(data.excludedSegments) ? data.excludedSegments : [];
  } catch (err) {
    console.warn("Could not load excluded segments", err);
    return [];
  }
}

export async function saveExcludedSegments(list) {
  const res = await fetch(EXCLUDED_SEGMENTS_API, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ excludedSegments: list })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const WATCHED_SEGMENTS_API = "/api/settings/watched-segments";

export async function fetchWatchedSegments() {
  try {
    const res = await fetch(WATCHED_SEGMENTS_API);
    const data = res.ok ? await res.json() : {};
    return Array.isArray(data.watchedSegments) ? data.watchedSegments : [];
  } catch (err) {
    console.warn("Could not load watched segments", err);
    return [];
  }
}

export async function saveWatchedSegments(list) {
  const res = await fetch(WATCHED_SEGMENTS_API, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ watchedSegments: list })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function fetchSegmentEffortStatus() {
  const { data } = await request("/api/segment-efforts/status", undefined, adminFetch);
  return data.segmentEfforts;
}

export async function startSegmentEfforts({ refresh = false, minTries } = {}) {
  const params = new URLSearchParams();
  if (refresh) params.set("refresh", "1");
  if (minTries) params.set("minTries", String(minTries));
  const query = params.toString();
  const { data } = await request(`/api/segment-efforts/start${query ? `?${query}` : ""}`, { method: "POST" }, adminFetch);
  if (data.error) throw new ApiError(data.error);
  return data;
}

export async function stopSegmentEfforts() {
  const { data } = await request("/api/segment-efforts/stop", { method: "POST" }, adminFetch);
  return data;
}
