import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUnits } from "../context/Units.jsx";
import { listenForCoverSwipes, requestVideoFullscreen } from "../lib/activityVideos.js";
import { formatDate, formatDuration, getStravaActivityUrl } from "../lib/format.js";
import { polylineToSvgPath } from "../lib/polyline.js";
import { flipbookIndex, flipbookRides, listenForWheelSwipes } from "../lib/rideFlipbook.js";
import { Card, Segmented } from "./ui.jsx";

const SPEEDS = [{ label: "Slow", ms: 3000 }, { label: "Normal", ms: 1500 }, { label: "Fast", ms: 750 }, { label: "Faster", ms: 375 }];

function WheelPreview({ ride, side }) {
  const path = polylineToSvgPath(ride.summary_polyline, 100, 8, 120);
  return <div className={`ride-wheel-preview ride-wheel-${side}`} aria-hidden="true">
    <span>{ride.start_date ? formatDate(ride.start_date) : "Date unavailable"}</span>
    <strong>{ride.name || "Ride"}</strong>
    {path ? <svg viewBox="0 0 100 100"><path d={path} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
      : <span className="ride-wheel-missing">No route available</span>}
  </div>;
}

export default function RideFlipbook({ activities }) {
  const units = useUnits();
  const rides = useMemo(() => flipbookRides(activities), [activities]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [speed, setSpeed] = useState(1500);
  const [style, setStyle] = useState("book");
  const [direction, setDirection] = useState(1);
  const [drag, setDrag] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const panelRef = useRef(null);
  const pageRef = useRef(null);
  const wheelRef = useRef(null);
  const spinTimer = useRef(null);
  const expandRef = useRef(null);
  const closeRef = useRef(null);
  const wasExpanded = useRef(false);

  const stopSpin = useCallback(() => { clearTimeout(spinTimer.current); spinTimer.current = null; setSpinning(false); }, []);
  const move = useCallback(direction => {
    setDirection(direction);
    setIndex(current => flipbookIndex(current, direction, rides.length));
  }, [rides.length]);
  useEffect(() => { setIndex(0); setPlaying(false); stopSpin(); }, [rides, stopSpin]);
  useEffect(() => () => clearTimeout(spinTimer.current), []);
  useEffect(() => {
    if (!playing || rides.length < 2) return;
    const timer = setInterval(() => move(1), speed);
    return () => clearInterval(timer);
  }, [playing, speed, rides.length, move]);
  useEffect(() => {
    if (style !== "book" || !pageRef.current || rides.length < 2) return;
    return listenForCoverSwipes(pageRef.current, direction => { setPlaying(false); move(direction); });
  }, [move, rides.length, style]);
  useEffect(() => {
    if (style !== "wheel" || !wheelRef.current || rides.length < 2) return;
    return listenForWheelSwipes(wheelRef.current, {
      onDrag: dx => {
        if (dx) { setPlaying(false); stopSpin(); }
        setDrag(Math.max(-60, Math.min(60, dx)));
      },
      onSwipe: (steps, delay) => {
        setPlaying(false);
        stopSpin();
        const direction = Math.sign(steps);
        let remaining = Math.min(Math.abs(steps), rides.length - 1);
        setSpinning(remaining > 1);
        const tick = () => {
          move(direction);
          if (--remaining > 0) spinTimer.current = setTimeout(tick, delay);
          else { spinTimer.current = null; setSpinning(false); }
        };
        tick();
      }
    });
  }, [style, rides.length, move, stopSpin]);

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
  const route = ride ? polylineToSvgPath(ride.summary_polyline, 200, 12, 300) : "";
  const link = ride && getStravaActivityUrl(ride.id);
  const manualMove = direction => { setPlaying(false); stopSpin(); move(direction); };
  const switchStyle = value => { stopSpin(); setDrag(0); setStyle(value); };

  return <Card title="Ride flipbook" className="ride-flipbook-card">
    <div ref={panelRef} className={`ride-flipbook${fallback ? " ride-flipbook-expanded" : ""}`} role={fallback ? "dialog" : "region"} aria-modal={fallback || undefined} aria-label="Ride flipbook">
      {ride ? <>
        <div className="ride-flipbook-top">
          <span className="small muted">{currentIndex + 1} of {rides.length} · newest first</span>
          <Segmented label="Ride display style" value={style} onChange={switchStyle} options={[{ value: "book", label: "Book" }, { value: "wheel", label: "Wheel" }]} />
          {expanded
            ? <button ref={closeRef} type="button" className="btn sm" onClick={close}>Close expanded view</button>
            : <button ref={expandRef} type="button" className="btn sm" onClick={expand}>Expand</button>}
        </div>
        <div ref={wheelRef} className={`ride-flipbook-book${style === "wheel" ? ` ride-wheel${rides.length < 2 ? " ride-wheel-single" : ""}` : ""}`} style={style === "wheel" ? { "--wheel-drag": `${drag}px`, "--wheel-preview-drag": `${drag * 0.35}px` } : undefined}>
          {style === "wheel" && rides.length > 1 && <>
            <WheelPreview ride={rides[flipbookIndex(currentIndex, -1, rides.length)]} side="previous" />
            <WheelPreview ride={rides[flipbookIndex(currentIndex, 1, rides.length)]} side="next" />
          </>}
          <button ref={pageRef} type="button" className="ride-flipbook-page" onClick={expand} aria-label={expanded ? `Route for ${ride.name || "ride"}` : "Expand ride flipbook"}>
            <span className={`ride-flipbook-paper${style === "wheel" ? ` ride-wheel-current ride-wheel-enter-${direction > 0 ? "next" : "previous"}` : ""}`} key={ride.id}>
              <span className="ride-flipbook-date">{ride.start_date ? formatDate(ride.start_date) : "Date unavailable"}</span>
              <strong className="ride-flipbook-title">{ride.name || "Ride"}</strong>
              {route ? <svg viewBox="0 0 200 200" className="ride-flipbook-route" role="img" aria-label={`Route for ${ride.name || "ride"}`}>
                <path d={route} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              </svg> : <span className="ride-flipbook-no-route">No route available</span>}
              <span className="ride-flipbook-metrics">
                <span><span className="ride-flipbook-metric-label">Distance</span>{ride.distance == null ? "—" : units.fmtDistance(ride.distance)}</span>
                <span><span className="ride-flipbook-metric-label">Elevation</span>{ride.total_elevation_gain == null ? "—" : units.fmtElevation(ride.total_elevation_gain)}</span>
                <span><span className="ride-flipbook-metric-label">Moving time</span>{ride.moving_time == null ? "—" : formatDuration(ride.moving_time)}</span>
              </span>
            </span>
          </button>
        </div>
        <div className="ride-flipbook-controls">
          <button type="button" className="btn sm" disabled={rides.length < 2} onClick={() => manualMove(-1)} aria-label="Previous ride">Previous</button>
          <button type="button" className="btn sm primary" disabled={rides.length < 2} onClick={() => { stopSpin(); setPlaying(!playing && !spinning); }}>{playing || spinning ? "Pause" : "Play"}</button>
          <button type="button" className="btn sm" disabled={rides.length < 2} onClick={() => manualMove(1)} aria-label="Next ride">Next</button>
          <label className="ride-flipbook-speed">Speed <select aria-label="Flipbook speed" value={speed} onChange={event => setSpeed(Number(event.target.value))}>
            {SPEEDS.map(option => <option key={option.ms} value={option.ms}>{option.label}</option>)}
          </select></label>
        </div>
        <div className="ride-flipbook-footer">
          <span className="hint">{style === "wheel" ? "Swipe slowly or flick to rotate the wheel." : "Swipe or use the controls to turn pages."} Playback loops.</span>
          {link && <a href={link} target="_blank" rel="noopener noreferrer">Open ride on Strava</a>}
        </div>
        {fallback && <p className="hint" role="status">Fullscreen unavailable; showing expanded view instead.</p>}
        {fullscreenError && <p role="alert">{fullscreenError}</p>}
      </> : <p className="muted">No rides match the current activity filters.</p>}
    </div>
  </Card>;
}
