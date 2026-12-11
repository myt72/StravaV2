import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUnits } from "../context/Units.jsx";
import { listenForCoverSwipes, requestVideoFullscreen } from "../lib/activityVideos.js";
import { formatDate, formatDuration, getStravaActivityUrl } from "../lib/format.js";
import { polylineToSvgPath } from "../lib/polyline.js";
import { flipbookIndex, flipbookRideKey, flipbookRides } from "../lib/rideFlipbook.js";
import { Card } from "./ui.jsx";

const SPEEDS = [{ label: "Slow", ms: 3000 }, { label: "Normal", ms: 1500 }, { label: "Fast", ms: 750 }, { label: "Faster", ms: 375 }];

function RideCard({ ride, units, expanded }) {
  const stageRef = useRef(null);
  const titleRef = useRef(null);
  const route = polylineToSvgPath(ride.summary_polyline, 200, 12, 300);
  useEffect(() => {
    const stage = stageRef.current;
    const title = titleRef.current;
    if (!expanded || !stage || !title) return;
    const fitTitle = () => {
      let low = 1;
      let high = Math.max(stage.clientWidth, stage.clientHeight);
      while (high - low > 1) {
        const size = Math.floor((low + high) / 2);
        title.style.fontSize = `${size}px`;
        if (title.scrollHeight <= stage.clientHeight && title.scrollWidth <= title.clientWidth) low = size;
        else high = size;
      }
      title.style.fontSize = `${low}px`;
    };
    fitTitle();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fitTitle);
    if (observer) observer.observe(stage);
    else window.addEventListener("resize", fitTitle);
    return () => {
      if (observer) observer.disconnect();
      else window.removeEventListener("resize", fitTitle);
      title.style.removeProperty("font-size");
    };
  }, [expanded, ride.name]);
  return <span className="ride-flipbook-paper ride-flipbook-turn">
    <span className="ride-flipbook-date">{ride.start_date ? formatDate(ride.start_date) : "Date unavailable"}</span>
    <span className="ride-flipbook-art" ref={stageRef}>
      <strong className="ride-flipbook-title" ref={titleRef}>{ride.name || "Ride"}</strong>
      {route ? <svg viewBox="0 0 200 200" className="ride-flipbook-route" role="img" aria-label={`Route for ${ride.name || "ride"}`}>
        <path className="ride-flipbook-route-halo" d={route} fill="none" stroke="var(--surface)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
        <path d={route} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg> : <span className="ride-flipbook-no-route">No route available</span>}
    </span>
    <span className="ride-flipbook-metrics">
      <span><span className="ride-flipbook-metric-label">Distance</span>{ride.distance == null ? "—" : units.fmtDistance(ride.distance)}</span>
      <span><span className="ride-flipbook-metric-label">Elevation</span>{ride.total_elevation_gain == null ? "—" : units.fmtElevation(ride.total_elevation_gain)}</span>
      <span><span className="ride-flipbook-metric-label">Moving time</span>{ride.moving_time == null ? "—" : formatDuration(ride.moving_time)}</span>
    </span>
  </span>;
}

export default function RideFlipbook({ activities }) {
  const units = useUnits();
  const rides = useMemo(() => flipbookRides(activities), [activities]);
  const rideKey = useMemo(() => flipbookRideKey(rides), [rides]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1500);
  const [expanded, setExpanded] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const panelRef = useRef(null);
  const pageRef = useRef(null);
  const expandRef = useRef(null);
  const closeRef = useRef(null);
  const wasExpanded = useRef(false);

  const move = useCallback(direction => {
    setIndex(current => flipbookIndex(current, direction, rides.length));
  }, [rides.length]);
  useEffect(() => {
    setIndex(0);
    setPlaying(false);
  }, [rideKey]);
  useEffect(() => {
    if (!playing || rides.length < 2) return;
    const timer = setInterval(() => move(1), speed);
    return () => clearInterval(timer);
  }, [playing, speed, rides.length, move]);
  useEffect(() => {
    if (!pageRef.current || rides.length < 2) return;
    return listenForCoverSwipes(pageRef.current, direction => { setPlaying(false); move(direction); });
  }, [move, rides.length]);

  useEffect(() => {
    const onFullscreenChange = () => {
      if ((document.fullscreenElement || document.webkitFullscreenElement) === panelRef.current) {
        setExpanded(true);
      } else if (!fallback) {
        setExpanded(false);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    };
  }, [fallback]);
  useEffect(() => {
    if (!fallback) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = event => {
      if (event.key === "Escape") { setFallback(false); setExpanded(false); }
      if (event.key === "Tab") {
        const focusable = panelRef.current?.querySelectorAll('button:not([disabled]), select:not([disabled]), a[href]');
        if (!focusable?.length) return;
        if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable[focusable.length - 1].focus(); }
        else if (!event.shiftKey && document.activeElement === focusable[focusable.length - 1]) { event.preventDefault(); focusable[0].focus(); }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    closeRef.current?.focus();
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", onKeyDown); };
  }, [fallback]);
  useEffect(() => {
    if (expanded) closeRef.current?.focus();
    else if (wasExpanded.current) expandRef.current?.focus();
    wasExpanded.current = expanded;
  }, [expanded]);

  async function expand() {
    if (expanded) return;
    setFullscreenError("");
    try {
      await requestVideoFullscreen(panelRef.current, document, navigator.userAgent);
      setExpanded(true);
    } catch {
      setFallback(true);
      setExpanded(true);
    }
  }
  async function close() {
    if (fallback) {
      setFallback(false);
      setExpanded(false);
    } else {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (!exit) { setFullscreenError("Could not close fullscreen. Use your browser's fullscreen controls."); return; }
      try { await exit.call(document); }
      catch { setFullscreenError("Could not close fullscreen. Use your browser's fullscreen controls."); }
    }
  }

  const currentIndex = rides.length ? index % rides.length : 0;
  const ride = rides[currentIndex];
  const link = ride && getStravaActivityUrl(ride.id);
  const manualMove = direction => { setPlaying(false); move(direction); };

  return <Card title="Ride flipbook" className="ride-flipbook-card">
    <div ref={panelRef} className={`ride-flipbook${fallback ? " ride-flipbook-expanded" : ""}`} role={fallback ? "dialog" : "region"} aria-modal={fallback || undefined} aria-label="Ride flipbook">
      {ride ? <>
        <div className="ride-flipbook-top">
          <span className="small muted">{currentIndex + 1} of {rides.length} · newest first</span>
          {expanded
            ? <button ref={closeRef} type="button" className="btn sm" onClick={close}>Close expanded view</button>
            : <button ref={expandRef} type="button" className="btn sm" onClick={expand}>Expand</button>}
        </div>
        <div className="ride-flipbook-book">
          <button ref={pageRef} type="button" className="ride-flipbook-page" onClick={expand} aria-label={expanded ? `Route for ${ride.name || "ride"}` : "Expand ride flipbook"}>
            <RideCard ride={ride} units={units} expanded={expanded} key={ride.id} />
          </button>
        </div>
        <div className="ride-flipbook-controls">
          <button type="button" className="btn sm" disabled={rides.length < 2} onClick={() => manualMove(-1)} aria-label="Previous ride">Previous</button>
          <button type="button" className="btn sm primary" disabled={rides.length < 2} onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play"}</button>
          <button type="button" className="btn sm" disabled={rides.length < 2} onClick={() => manualMove(1)} aria-label="Next ride">Next</button>
          <label className="ride-flipbook-speed">Speed <select aria-label="Flipbook speed" value={speed} onChange={event => setSpeed(Number(event.target.value))}>
            {SPEEDS.map(option => <option key={option.ms} value={option.ms}>{option.label}</option>)}
          </select></label>
        </div>
        <div className="ride-flipbook-footer">
          <span className="hint">Swipe or use the controls to turn pages. Playback loops.</span>
          {link && <a href={link} target="_blank" rel="noopener noreferrer">Open ride on Strava</a>}
        </div>
        {fallback && <p className="hint" role="status">Fullscreen unavailable; showing expanded view instead.</p>}
        {fullscreenError && <p role="alert">{fullscreenError}</p>}
      </> : <p className="muted">No rides match the current activity filters.</p>}
    </div>
  </Card>;
}
