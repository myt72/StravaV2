import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { SEGMENT_RANKINGS_ENABLED } from "../lib/features.js";
import * as api from "../lib/api.js";
import { applyGlobalFilters, deriveRideInsights } from "../lib/analytics.js";
import { readStored, usePersistentState } from "../lib/storage.js";
import { getGearName } from "../lib/format.js";

const Ctx = createContext(null);
export const filenameOf = url => String(url).split("?")[0].split("/").pop();
export const focusPosition = focus => (focus ? `${focus.x * 100}% ${focus.y * 100}%` : "50% 50%");
export const useAppData = () => useContext(Ctx);

export const DATE_RANGES = [
  { value: "all", label: "All time" },
  { value: "365", label: "Last 365 days" },
  { value: "180", label: "Last 180 days" },
  { value: "90", label: "Last 90 days" },
  { value: "30", label: "Last 30 days" }
];

export const isBackfillActive = s => Boolean(s && (s.running || s.mode === "waiting" || s.mode === "starting"));
const POLL_MS = 15000;

export function AppDataProvider({ children }) {
  const [raw, setRaw] = useState(null);
  // status: loading | ready | empty | unauth | error
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState("");
  const [serverMessage, setServerMessage] = useState("");
  const [lastSync, setLastSync] = useState(null);

  const [dateRange, setDateRange] = usePersistentState("dateRange", "all");
  const [activityType, setActivityType] = usePersistentState("activityType", "all");
  const [bike, setBike] = usePersistentState("bike", "all");
  const [primaryMetric, setPrimaryMetric] = usePersistentState("primaryMetric", "distance");
  const [excludedSegments, setExcludedSegmentsState] = useState([]);
  const excludedRef = useRef([]);
  const [watchedSegments, setWatchedSegmentsState] = useState([]);
  const watchedRef = useRef([]);
  const [minEfforts, setMinEfforts] = usePersistentState("segmentMinEfforts", 10);

  const [prBackfill, setPrBackfill] = useState(null);
  const [geoBackfill, setGeoBackfill] = useState(null);
  const [elapsedBackfill, setElapsedBackfill] = useState(null);
  const [engagementBackfill, setEngagementBackfill] = useState(null);
  const [photoBackfill, setPhotoBackfill] = useState(null);
  const [segmentRank, setSegmentRank] = useState(null);
  const [segmentDetail, setSegmentDetail] = useState(null);
  const [segmentEffort, setSegmentEffort] = useState(null);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
  const [bikeImages, setBikeImages] = useState({});
  const [bikePhotoPrefs, setBikePhotoPrefsState] = useState({});
  const prefsRef = useRef({});

  const pollTimer = useRef(null);
  const geoPollTimer = useRef(null);
  const elapsedPollTimer = useRef(null);
  const engagementPollTimer = useRef(null);
  const photoPollTimer = useRef(null);
  const rankPollTimer = useRef(null);
  const detailPollTimer = useRef(null);
  const effortPollTimer = useRef(null);
  const wasPhotoActive = useRef(false);
  const wasRankActive = useRef(false);
  const wasDetailActive = useRef(false);
  const wasEffortActive = useRef(false);
  const wasGeoActive = useRef(false);
  const wasElapsedActive = useRef(false);
  const wasEngagementActive = useRef(false);
  const wasActive = useRef(false);
  const mounted = useRef(true);

  /* ----- data loading ----- */
  const applyPayload = useCallback(data => {
    if (data.prBackfill) setPrBackfill(data.prBackfill);
    if (data.geoBackfillStatus) setGeoBackfill(data.geoBackfillStatus);
    if (data.elapsedBackfillStatus) setElapsedBackfill(data.elapsedBackfillStatus);
    if (data.engagementBackfillStatus) setEngagementBackfill(data.engagementBackfillStatus);
    if (data.photoBackfillStatus) setPhotoBackfill(data.photoBackfillStatus);
    if (SEGMENT_RANKINGS_ENABLED && data.segmentRankStatus) setSegmentRank(data.segmentRankStatus);
    if (data.segmentDetailStatus) setSegmentDetail(data.segmentDetailStatus);
    if (data.segmentEffortStatus) setSegmentEffort(data.segmentEffortStatus);
    setServerMessage(data.message || "");
    if (Array.isArray(data.activities)) {
      setRaw(data);
      setStatus("ready");
      setError("");
    } else {
      setStatus("empty");
    }
    setLastSync(new Date());
  }, []);

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setStatus("loading");
    try {
      const data = await api.fetchAnalyticsAuto();
      if (!mounted.current) return;
      if (data.error) throw new api.ApiError(data.error);
      applyPayload(data);
    } catch (err) {
      if (!mounted.current || quiet) return;
      if (err.unauthenticated) setStatus("unauth");
      else {
        setError(err.message || "Failed to load data");
        setStatus("error");
      }
    }
  }, [applyPayload]);

  useEffect(() => {
    mounted.current = true;
    load();
    api.fetchBikeImages().then(m => mounted.current && setBikeImages(m));
    api.fetchBikePhotoPrefs().then(p => {
      if (!mounted.current) return;
      prefsRef.current = p;
      setBikePhotoPrefsState(p);
    });
    api.fetchWatchedSegments().then(list => {
      if (!mounted.current) return;
      watchedRef.current = list;
      setWatchedSegmentsState(list);
    });
    api.fetchExcludedSegments().then(async serverList => {
      if (!mounted.current) return;
      let list = serverList;
      if (!serverList.length) {
        const legacy = readStored("excludedSegments", []);
        const migrated = Array.isArray(legacy)
          ? [...new Set(legacy.map(String).filter(id => /^\d{1,15}$/.test(id)))]
          : [];
        if (migrated.length) {
          try {
            await api.saveExcludedSegments(migrated);
            list = migrated;
            try { localStorage.removeItem("stravaV2:excludedSegments"); } catch { /* ignore */ }
          } catch (err) {
            console.warn("Could not migrate excluded segments", err);
          }
        }
      }
      if (!mounted.current) return;
      excludedRef.current = list;
      setExcludedSegmentsState(list);
    });
    return () => {
      mounted.current = false;
      clearTimeout(pollTimer.current);
      clearTimeout(geoPollTimer.current);
      clearTimeout(elapsedPollTimer.current);
      clearTimeout(engagementPollTimer.current);
      clearTimeout(photoPollTimer.current);
      clearTimeout(rankPollTimer.current);
      clearTimeout(detailPollTimer.current);
      clearTimeout(effortPollTimer.current);
    };
  }, [load]);

  /* ----- PR backfill polling (same behaviour as V1: 15s while active) ----- */
  const pollPrBackfill = useCallback(async () => {
    clearTimeout(pollTimer.current);
    try {
      const s = await api.fetchPrBackfillStatus();
      if (!mounted.current) return;
      setPrBackfill(s);
      if (isBackfillActive(s)) pollTimer.current = setTimeout(pollPrBackfill, POLL_MS);
    } catch (err) {
      console.error(err);
    }
  }, []);

  const pollElapsedBackfill = useCallback(async () => {
    clearTimeout(elapsedPollTimer.current);
    try {
      const s = await api.fetchElapsedBackfillStatus();
      if (!mounted.current) return;
      setElapsedBackfill(s);
      if (isBackfillActive(s)) elapsedPollTimer.current = setTimeout(pollElapsedBackfill, POLL_MS);
    } catch (err) {
      console.error(err);
    }
  }, []);

  const pollEngagementBackfill = useCallback(async () => {
    clearTimeout(engagementPollTimer.current);
    try {
      const s = await api.fetchEngagementBackfillStatus();
      if (!mounted.current) return;
      setEngagementBackfill(s);
      if (isBackfillActive(s)) engagementPollTimer.current = setTimeout(pollEngagementBackfill, POLL_MS);
    } catch (err) {
      console.error(err);
    }
  }, []);

  const pollPhotoBackfill = useCallback(async () => {
    clearTimeout(photoPollTimer.current);
    try {
      const s = await api.fetchPhotoBackfillStatus();
      if (!mounted.current) return;
      setPhotoBackfill(s);
      if (isBackfillActive(s)) photoPollTimer.current = setTimeout(pollPhotoBackfill, POLL_MS);
    } catch (err) {
      console.error(err);
    }
  }, []);

  const pollGeoBackfill = useCallback(async () => {
    clearTimeout(geoPollTimer.current);
    try {
      const s = await api.fetchGeoBackfillStatus();
      if (!mounted.current) return;
      setGeoBackfill(s);
      if (isBackfillActive(s)) geoPollTimer.current = setTimeout(pollGeoBackfill, POLL_MS);
    } catch (err) {
      console.error(err);
    }
  }, []);

  const pollSegmentDetail = useCallback(async () => {
    clearTimeout(detailPollTimer.current);
    try {
      const s = await api.fetchSegmentDetailStatus();
      if (!mounted.current) return;
      setSegmentDetail(s);
      if (isBackfillActive(s)) detailPollTimer.current = setTimeout(pollSegmentDetail, POLL_MS);
    } catch (err) {
      console.error(err);
    }
  }, []);
  const pollSegmentEffort = useCallback(async () => {
    clearTimeout(effortPollTimer.current);
    try {
      const s = await api.fetchSegmentEffortStatus();
      if (!mounted.current) return;
      setSegmentEffort(s);
      if (isBackfillActive(s)) effortPollTimer.current = setTimeout(pollSegmentEffort, POLL_MS);
    } catch (err) {
      console.error(err);
    }
  }, []);
  const pollSegmentRank = useCallback(async () => {
    clearTimeout(rankPollTimer.current);
    try {
      const s = await api.fetchSegmentRankStatus();
      if (!mounted.current) return;
      setSegmentRank(s);
      if (isBackfillActive(s)) rankPollTimer.current = setTimeout(pollSegmentRank, POLL_MS);
    } catch (err) {
      console.error(err);
    }
  }, []);

  /* Verifies the admin password by fetching backfill status; throws on failure. */
  const unlockAdmin = useCallback(async () => {
    const s = await api.fetchPrBackfillStatus();
    if (mounted.current) setPrBackfill(s);
  }, []);

  const active = isBackfillActive(prBackfill);
  useEffect(() => {
    if (active && !wasActive.current) pollPrBackfill();
    if (!active && wasActive.current) load({ quiet: true });
    wasActive.current = active;
  }, [active, pollPrBackfill, load]);

  const geoActive = isBackfillActive(geoBackfill);
  useEffect(() => {
    if (geoActive && !wasGeoActive.current) pollGeoBackfill();
    if (!geoActive && wasGeoActive.current) load({ quiet: true });
    wasGeoActive.current = geoActive;
  }, [geoActive, pollGeoBackfill, load]);

  const elapsedActive = isBackfillActive(elapsedBackfill);
  useEffect(() => {
    if (elapsedActive && !wasElapsedActive.current) pollElapsedBackfill();
    if (!elapsedActive && wasElapsedActive.current) load({ quiet: true });
    wasElapsedActive.current = elapsedActive;
  }, [elapsedActive, pollElapsedBackfill, load]);

  const engagementActive = isBackfillActive(engagementBackfill);
  useEffect(() => {
    if (engagementActive && !wasEngagementActive.current) pollEngagementBackfill();
    if (!engagementActive && wasEngagementActive.current) load({ quiet: true });
    wasEngagementActive.current = engagementActive;
  }, [engagementActive, pollEngagementBackfill, load]);

  const photoActive = isBackfillActive(photoBackfill);
  useEffect(() => {
    if (photoActive && !wasPhotoActive.current) pollPhotoBackfill();
    if (!photoActive && wasPhotoActive.current) load({ quiet: true });
    wasPhotoActive.current = photoActive;
  }, [photoActive, pollPhotoBackfill, load]);

  const rankActive = SEGMENT_RANKINGS_ENABLED && isBackfillActive(segmentRank);
  useEffect(() => {
    if (rankActive && !wasRankActive.current) pollSegmentRank();
    if (!rankActive && wasRankActive.current) load({ quiet: true });
    wasRankActive.current = rankActive;
  }, [rankActive, pollSegmentRank, load]);

  const detailActive = isBackfillActive(segmentDetail);
  useEffect(() => {
    if (detailActive && !wasDetailActive.current) pollSegmentDetail();
    if (!detailActive && wasDetailActive.current) load({ quiet: true });
    wasDetailActive.current = detailActive;
  }, [detailActive, pollSegmentDetail, load]);

  const effortActive = isBackfillActive(segmentEffort);
  useEffect(() => {
    if (effortActive && !wasEffortActive.current) pollSegmentEffort();
    if (!effortActive && wasEffortActive.current) load({ quiet: true });
    wasEffortActive.current = effortActive;
  }, [effortActive, pollSegmentEffort, load]);

  /* ----- admin actions ----- */
  /* Runs beside the Strava refresh result, so a Garmin problem never turns a good refresh into a failed one. */
  const syncAxs = useCallback(async () => {
    try {
      let s = await api.startAxs("refresh");
      if (!s.running) return;
      while (s.running && mounted.current) {
        await new Promise(resolve => setTimeout(resolve, 3000));
        s = await api.fetchAxsStatus();
      }
      if (!mounted.current) return;
      await load({ quiet: true });
      if (s.failed) setNotice({ type: "error", text: `AXS sync: ${s.message}` });
    } catch (err) {
      setNotice({ type: "error", text: `AXS sync: ${err.message}` });
    }
  }, [load]);

  const pull = useCallback(async kind => {
    const labels = { refresh: "Refresh", resume: "Resume pull", full: "Full pull" };
    setBusy(kind);
    setNotice({ type: "info", text: `${labels[kind]} in progress… this can take a while.` });
    try {
      const data = await api.runPull(kind);
      applyPayload(data);
      const result = { type: "success", text: data.message || `${labels[kind]} complete.` };
      setNotice(result);
      if (kind === "refresh") void syncAxs();
      return result;
    } catch (err) {
      if (err.unauthenticated) setStatus("unauth");
      const result = { type: "error", text: err.message || `${labels[kind]} failed.` };
      setNotice(result);
      return result;
    } finally {
      setBusy(null);
    }
  }, [applyPayload, syncAxs]);

  const startBackfill = useCallback(async () => {
    setBusy("start");
    setNotice({ type: "info", text: "Starting PR backfill background job…" });
    try {
      const data = await api.startPrBackfill();
      if (data.prBackfill) setPrBackfill(data.prBackfill);
      setNotice({ type: "success", text: data.message || "PR backfill started." });
      pollPrBackfill();
    } catch (err) {
      setNotice({ type: "error", text: err.message || "Failed to start PR backfill." });
    } finally {
      setBusy(null);
    }
  }, [pollPrBackfill]);

  const stopBackfill = useCallback(async () => {
    setBusy("stop");
    setNotice({ type: "info", text: "Stopping PR backfill…" });
    try {
      const data = await api.stopPrBackfill();
      if (data.prBackfill) setPrBackfill(data.prBackfill);
      setNotice({ type: "success", text: data.message || "PR backfill stop requested." });
      // The job stops after its current batch; keep polling so the status updates.
      pollPrBackfill();
    } catch (err) {
      setNotice({ type: "error", text: err.message || "Failed to stop PR backfill." });
    } finally {
      setBusy(null);
    }
  }, [pollPrBackfill]);

  const runGeoAction = useCallback(async (start, pending, done, fail) => {
    setBusy("geo");
    setNotice({ type: "info", text: pending });
    try {
      const data = await start();
      if (data.geoBackfill) setGeoBackfill(data.geoBackfill);
      setNotice({ type: "success", text: data.message || done });
      pollGeoBackfill();
    } catch (err) {
      setNotice({ type: "error", text: err.message || fail });
    } finally {
      setBusy(null);
    }
  }, [pollGeoBackfill]);
  const startGeoBackfill = useCallback(
    () => runGeoAction(api.startGeoBackfill, "Starting geo backfill background job…", "Geo backfill started.", "Failed to start geo backfill."),
    [runGeoAction]
  );
  const stopGeoBackfill = useCallback(
    () => runGeoAction(api.stopGeoBackfill, "Stopping geo backfill…", "Geo backfill stop requested.", "Failed to stop geo backfill."),
    [runGeoAction]
  );
  const runElapsedAction = useCallback(async (start, pending, done, fail) => {
    setBusy("elapsed");
    setNotice({ type: "info", text: pending });
    try {
      const data = await start();
      if (data.elapsedBackfill) setElapsedBackfill(data.elapsedBackfill);
      setNotice({ type: "success", text: data.message || done });
      pollElapsedBackfill();
    } catch (err) {
      setNotice({ type: "error", text: err.message || fail });
    } finally {
      setBusy(null);
    }
  }, [pollElapsedBackfill]);
  const startElapsedBackfill = useCallback(
    () => runElapsedAction(api.startElapsedBackfill, "Starting elapsed time backfill…", "Elapsed time backfill started.", "Failed to start elapsed time backfill."),
    [runElapsedAction]
  );
  const stopElapsedBackfill = useCallback(
    () => runElapsedAction(api.stopElapsedBackfill, "Stopping elapsed time backfill…", "Elapsed time backfill stop requested.", "Failed to stop elapsed time backfill."),
    [runElapsedAction]
  );
  const runEngagementAction = useCallback(async (start, pending, done, fail) => {
    setBusy("engagement");
    setNotice({ type: "info", text: pending });
    try {
      const data = await start();
      if (data.engagementBackfill) setEngagementBackfill(data.engagementBackfill);
      setNotice({ type: "success", text: data.message || done });
      pollEngagementBackfill();
    } catch (err) {
      setNotice({ type: "error", text: err.message || fail });
    } finally {
      setBusy(null);
    }
  }, [pollEngagementBackfill]);
  const startEngagementBackfill = useCallback(
    refresh => runEngagementAction(() => api.startEngagementBackfill({ refresh }), refresh ? "Starting engagement refresh…" : "Starting engagement backfill…", "Engagement backfill started.", "Failed to start engagement backfill."),
    [runEngagementAction]
  );
  const stopEngagementBackfill = useCallback(
    () => runEngagementAction(api.stopEngagementBackfill, "Stopping engagement backfill…", "Engagement backfill stop requested.", "Failed to stop engagement backfill."),
    [runEngagementAction]
  );
  const runPhotoAction = useCallback(async (start, pending, done, fail) => {
    setBusy("photos");
    setNotice({ type: "info", text: pending });
    try {
      const data = await start();
      if (data.photoBackfill) setPhotoBackfill(data.photoBackfill);
      setNotice({ type: "success", text: data.message || done });
      pollPhotoBackfill();
    } catch (err) {
      setNotice({ type: "error", text: err.message || fail });
    } finally {
      setBusy(null);
    }
  }, [pollPhotoBackfill]);
  const startPhotoBackfill = useCallback(
    mode => runPhotoAction(() => api.startPhotoBackfill({ mode }), mode === "recheck" ? "Starting photo re-check…" : mode === "recent" ? "Checking new activities…" : "Starting photo backfill…", "Photo backfill started.", "Failed to start photo backfill."),
    [runPhotoAction]
  );
  const stopPhotoBackfill = useCallback(
    () => runPhotoAction(api.stopPhotoBackfill, "Stopping photo backfill…", "Photo backfill stop requested.", "Failed to stop photo backfill."),
    [runPhotoAction]
  );
  const runRankAction = useCallback(async (start, pending, done, fail) => {
    setBusy("ranks");
    setNotice({ type: "info", text: pending });
    try {
      const data = await start();
      if (data.segmentRanks) setSegmentRank(data.segmentRanks);
      setNotice({ type: "success", text: data.message || done });
      pollSegmentRank();
    } catch (err) {
      setNotice({ type: "error", text: err.message || fail });
    } finally {
      setBusy(null);
    }
  }, [pollSegmentRank]);
  const startSegmentRanks = useCallback(
    refresh => runRankAction(() => api.startSegmentRanks({ refresh }), refresh ? "Starting segment rank refresh…" : "Starting segment rank backfill…", "Segment rank backfill started.", "Failed to start segment rank backfill."),
    [runRankAction]
  );
  const stopSegmentRanks = useCallback(
    () => runRankAction(api.stopSegmentRanks, "Stopping segment rank backfill…", "Segment rank backfill stop requested.", "Failed to stop segment rank backfill."),
    [runRankAction]
  );
  const runDetailAction = useCallback(async (start, pending, done, fail) => {
    setBusy("segmentDetails");
    setNotice({ type: "info", text: pending });
    try {
      const data = await start();
      if (data.segmentDetails) setSegmentDetail(data.segmentDetails);
      setNotice({ type: "success", text: data.message || done });
      pollSegmentDetail();
    } catch (err) {
      setNotice({ type: "error", text: err.message || fail });
    } finally {
      setBusy(null);
    }
  }, [pollSegmentDetail]);
  const startSegmentDetails = useCallback(
    (refresh, retrySkipped = false) => runDetailAction(() => api.startSegmentDetails({ refresh, retrySkipped }), retrySkipped ? "Retrying skipped segment details…" : refresh ? "Starting segment detail refresh…" : "Starting segment detail backfill…", "Segment detail backfill started.", "Failed to start segment detail backfill."),
    [runDetailAction]
  );
  const fetchSegmentById = useCallback(async id => {
    setBusy("segmentFetch");
    setNotice({ type: "info", text: "Fetching segment details and efforts…" });
    try {
      const result = await api.fetchSegmentById(id);
      await load({ quiet: true });
      setNotice({
        type: result.skipped ? "info" : "success",
        text: `Segment ${id}: ${result.fetched} efforts returned, ${result.added} added.${result.skipped ? ` ${result.skipped} efforts belong to rides without cached segment data; run PR backfill and fetch this segment again.` : ""}`
      });
    } catch (err) {
      setNotice({ type: "error", text: err.message || "Failed to fetch segment." });
    } finally {
      setBusy(null);
    }
  }, [load]);
  const stopSegmentDetails = useCallback(
    () => runDetailAction(api.stopSegmentDetails, "Stopping segment detail backfill…", "Segment detail backfill stop requested.", "Failed to stop segment detail backfill."),
    [runDetailAction]
  );
  const runEffortAction = useCallback(async (start, pending, done, fail) => {
    setBusy("segmentEfforts");
    setNotice({ type: "info", text: pending });
    try {
      const data = await start();
      if (data.segmentEfforts) setSegmentEffort(data.segmentEfforts);
      setNotice({ type: "success", text: data.message || done });
      pollSegmentEffort();
    } catch (err) {
      setNotice({ type: "error", text: err.message || fail });
    } finally {
      setBusy(null);
    }
  }, [pollSegmentEffort]);
  const startSegmentEfforts = useCallback(
    (refresh, minTries) => runEffortAction(() => api.startSegmentEfforts({ refresh, minTries }), refresh ? "Starting segment effort re-check…" : "Starting segment effort backfill…", "Segment effort backfill started.", "Failed to start segment effort backfill."),
    [runEffortAction]
  );
  const stopSegmentEfforts = useCallback(
    () => runEffortAction(api.stopSegmentEfforts, "Stopping segment effort backfill…", "Segment effort backfill stop requested.", "Failed to stop segment effort backfill."),
    [runEffortAction]
  );
  const recomputeRoutes = useCallback(async () => {
    setBusy("routes");
    setNotice({ type: "info", text: "Recomputing route clusters…" });
    try {
      const data = await api.recomputeMatchedRides();
      setNotice({ type: "success", text: `${data.message}: ${data.clusters} routes, ${data.repeatedRoutes} ridden more than once.` });
      await load({ quiet: true });
    } catch (err) {
      setNotice({ type: "error", text: err.message || "Recompute failed." });
    } finally {
      setBusy(null);
    }
  }, [load]);

  /* ----- derived data ----- */
  const filters = useMemo(() => ({ dateRange, activityType, bike }), [dateRange, activityType, bike]);
  const filtered = useMemo(() => (raw ? applyGlobalFilters(raw, filters) : null), [raw, filters]);
  const insights = useMemo(() => (filtered ? deriveRideInsights(filtered) : null), [filtered]);
  const excludedSet = useMemo(() => new Set(excludedSegments), [excludedSegments]);

  const activityTypes = useMemo(
    () => Array.from(new Set((raw?.activities || []).map(a => a.sport_type).filter(Boolean))).sort(),
    [raw]
  );
  const bikes = useMemo(
    () => Object.keys(raw?.gearTotals || {})
      .map(gid => ({ gid, name: getGearName(raw.gearDetails || {}, gid) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [raw]
  );

  // Drop persisted filter values that no longer exist in the data.
  useEffect(() => {
    if (!raw) return;
    if (activityType !== "all" && !activityTypes.includes(activityType)) setActivityType("all");
    if (bike !== "all" && !bikes.some(b => b.gid === bike)) setBike("all");
  }, [raw, activityType, bike, activityTypes, bikes, setActivityType, setBike]);

  const filtersActive = dateRange !== "all" || activityType !== "all" || bike !== "all";
  const resetFilters = useCallback(() => {
    setDateRange("all");
    setActivityType("all");
    setBike("all");
  }, [setDateRange, setActivityType, setBike]);

  const setBikePhotoPrefs = useCallback(async (gid, prefs) => {
    const previous = prefsRef.current;
    const next = { ...previous };
    if (prefs && (prefs.cover || Object.keys(prefs.focus || {}).length)) next[gid] = prefs; else delete next[gid];
    prefsRef.current = next;
    setBikePhotoPrefsState(next);
    try {
      await api.saveBikePhotoPrefs(gid, { cover: prefs?.cover || null, focus: prefs?.focus || {} });
      return true;
    } catch (err) {
      if (!mounted.current) return false;
      const reverted = { ...prefsRef.current };
      if (previous[gid]) reverted[gid] = previous[gid]; else delete reverted[gid];
      prefsRef.current = reverted;
      setBikePhotoPrefsState(reverted);
      setNotice({ type: "error", text: `Could not save photo settings: ${err.message}` });
      return false;
    }
  }, []);

  const updateExcluded = useCallback(async compute => {
    const previous = excludedRef.current;
    const next = compute(previous);
    if (next === previous) return;
    excludedRef.current = next;
    setExcludedSegmentsState(next);
    try {
      await api.saveExcludedSegments(next);
    } catch (err) {
      if (!mounted.current) return;
      excludedRef.current = previous;
      setExcludedSegmentsState(previous);
      setNotice({ type: "error", text: `Could not save excluded segments: ${err.message}` });
    }
  }, []);
  const toggleWatchSegment = useCallback(async id => {
    const previous = watchedRef.current;
    const key = String(id);
    const next = previous.includes(key) ? previous.filter(x => x !== key) : [...previous, key];
    watchedRef.current = next;
    setWatchedSegmentsState(next);
    try {
      await api.saveWatchedSegments(next);
    } catch (err) {
      if (!mounted.current) return;
      watchedRef.current = previous;
      setWatchedSegmentsState(previous);
      setNotice({ type: "error", text: `Could not save watched segments: ${err.message}` });
    }
  }, []);
  const watchedSet = useMemo(() => new Set(watchedSegments), [watchedSegments]);
  const excludeSegment = useCallback(id => updateExcluded(prev => (prev.includes(String(id)) ? prev : [...prev, String(id)])), [updateExcluded]);
  const restoreSegment = useCallback(id => updateExcluded(prev => (prev.includes(String(id)) ? prev.filter(x => x !== String(id)) : prev)), [updateExcluded]);

  const getCoverPhoto = useCallback(gid => {
    const urls = bikeImages[gid] || [];
    if (!urls.length) return { url: null, focus: null };
    const prefs = bikePhotoPrefs[gid] || {};
    const url = urls.find(u => filenameOf(u) === prefs.cover) || urls[0];
    return { url, focus: prefs.focus?.[filenameOf(url)] || null };
  }, [bikeImages, bikePhotoPrefs]);

  const value = {
    raw, filtered, insights, status, error, serverMessage, lastSync, reload: load,
    filters, setDateRange, setActivityType, setBike, filtersActive, resetFilters, activityTypes, bikes,
    primaryMetric, setPrimaryMetric,
    excludedSegments, excludedSet, minEfforts, setMinEfforts,
    excludeSegment, restoreSegment, watchedSegments, watchedSet, toggleWatchSegment,
    prBackfill, backfillActive: active, busy, notice, setNotice, pull, startBackfill, stopBackfill, unlockAdmin,
    geoBackfill, geoActive, startGeoBackfill, stopGeoBackfill, recomputeRoutes,
    elapsedBackfill, elapsedActive, startElapsedBackfill, stopElapsedBackfill,
    engagementBackfill, engagementActive, startEngagementBackfill, stopEngagementBackfill,
    photoBackfill, photoActive, startPhotoBackfill, stopPhotoBackfill,
    segmentRank, rankActive, startSegmentRanks, stopSegmentRanks,
    segmentDetail, detailActive, startSegmentDetails, stopSegmentDetails, fetchSegmentById,
    segmentEffort, effortActive, startSegmentEfforts, stopSegmentEfforts,
    bikeImages, setBikeImages, bikePhotoPrefs, setBikePhotoPrefs, getCoverPhoto,
    gearName: gid => getGearName(raw?.gearDetails, gid)
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
