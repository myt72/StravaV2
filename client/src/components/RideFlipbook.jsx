import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Swiper, SwiperSlide } from "swiper/react";
import { EffectCards, FreeMode } from "swiper/modules";
import "swiper/css";
import "swiper/css/effect-cards";
import "swiper/css/free-mode";
import { useUnits } from "../context/Units.jsx";
import { listenForCoverSwipes, requestVideoFullscreen } from "../lib/activityVideos.js";
import { formatDate, formatDuration, getStravaActivityUrl } from "../lib/format.js";
import { polylineToSvgPath } from "../lib/polyline.js";
import { flipbookIndex, flipbookRides, isNearbyRide } from "../lib/rideFlipbook.js";
import { Card, Segmented } from "./ui.jsx";

const SPEEDS = [{ label: "Slow", ms: 3000 }, { label: "Normal", ms: 1500 }, { label: "Fast", ms: 750 }, { label: "Faster", ms: 375 }];

function RideCard({ ride, units, className = "", showRoute = true }) {
  const route = showRoute ? polylineToSvgPath(ride.summary_polyline, 200, 12, 300) : "";
  return <span className={`ride-flipbook-paper ${className}`}>
    <span className="ride-flipbook-date">{ride.start_date ? formatDate(ride.start_date) : "Date unavailable"}</span>
    <strong className="ride-flipbook-title">{ride.name || "Ride"}</strong>
    {route ? <svg viewBox="0 0 200 200" className="ride-flipbook-route" role="img" aria-label={`Route for ${ride.name || "ride"}`}>
      <path d={route} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg> : <span className="ride-flipbook-no-route">{showRoute ? "No route available" : ""}</span>}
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
  const ridesKey = useMemo(() => JSON.stringify(rides.map(ride => ride.id)), [rides]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1500);
  const [style, setStyle] = useState("book");
  const [expanded, setExpanded] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const panelRef = useRef(null);
  const pageRef = useRef(null);
  const swiperRef = useRef(null);
  const expandRef = useRef(null);
  const closeRef = useRef(null);
  const wasExpanded = useRef(false);

  const move = useCallback(direction => {
    const swiper = swiperRef.current;
    if (style === "wheel" && swiper && !swiper.destroyed) {
      if (direction > 0) swiper.slideNext(300);
      else swiper.slidePrev(300);
      return;
    }
    setIndex(current => flipbookIndex(current, direction, rides.length));
  }, [rides.length, style]);
  useEffect(() => {
    setIndex(0);
    setPlaying(false);
    const swiper = swiperRef.current;
    if (swiper && !swiper.destroyed) {
      if (swiper.params.loop) swiper.slideToLoop(0, 0);
      else swiper.slideTo(0, 0);
    }
  }, [rides]);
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
  // Cards' loop needs four surrounding slides on each side.
  const cardsLoop = rides.length >= 9;
  const manualMove = direction => { setPlaying(false); move(direction); };
  const switchStyle = value => { swiperRef.current = null; setStyle(value); };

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
        {style === "wheel" ? <div className="ride-flipbook-book ride-wheel">
          <Swiper
            key={ridesKey}
            modules={[EffectCards, FreeMode]}
            effect="cards"
            grabCursor
            slidesPerView={1}
            initialSlide={currentIndex}
            loop={cardsLoop}
            rewind={rides.length > 1 && !cardsLoop}
            freeMode={{ enabled: true, sticky: true, momentumRatio: 0.7, momentumVelocityRatio: 0.7 }}
            allowTouchMove={rides.length > 1}
            onSwiper={swiper => { swiperRef.current = swiper; }}
            onTouchStart={() => setPlaying(false)}
            onRealIndexChange={swiper => setIndex(swiper.realIndex)}
          >
            {rides.map((item, i) => <SwiperSlide key={item.id} className="ride-wheel-slide" aria-label={`${item.name || "Ride"}, ${i + 1} of ${rides.length}`}>
              <div className="ride-wheel-card" onClick={() => { if (i === currentIndex) expand(); }}>
                <RideCard ride={item} units={units} showRoute={isNearbyRide(i, currentIndex, rides.length)} />
              </div>
            </SwiperSlide>)}
          </Swiper>
        </div> : <div className="ride-flipbook-book">
          <button ref={pageRef} type="button" className="ride-flipbook-page" onClick={expand} aria-label={expanded ? `Route for ${ride.name || "ride"}` : "Expand ride flipbook"}>
            <RideCard ride={ride} units={units} className="ride-flipbook-turn" key={ride.id} />
          </button>
        </div>}
        <div className="ride-flipbook-controls">
          <button type="button" className="btn sm" disabled={rides.length < 2} onClick={() => manualMove(-1)} aria-label="Previous ride">Previous</button>
          <button type="button" className="btn sm primary" disabled={rides.length < 2} onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play"}</button>
          <button type="button" className="btn sm" disabled={rides.length < 2} onClick={() => manualMove(1)} aria-label="Next ride">Next</button>
          <label className="ride-flipbook-speed">Speed <select aria-label="Flipbook speed" value={speed} onChange={event => setSpeed(Number(event.target.value))}>
            {SPEEDS.map(option => <option key={option.ms} value={option.ms}>{option.label}</option>)}
          </select></label>
        </div>
        <div className="ride-flipbook-footer">
          <span className="hint">{style === "wheel" ? "Drag or flick to spin the wheel; a harder flick spins further." : "Swipe or use the controls to turn pages."} Playback loops.</span>
          {link && <a href={link} target="_blank" rel="noopener noreferrer">Open ride on Strava</a>}
        </div>
        {fallback && <p className="hint" role="status">Fullscreen unavailable; showing expanded view instead.</p>}
        {fullscreenError && <p role="alert">{fullscreenError}</p>}
      </> : <p className="muted">No rides match the current activity filters.</p>}
    </div>
  </Card>;
}
