import { useEffect, useMemo, useRef, useState } from "react";
import { useUnits } from "../context/Units.jsx";
import { comma, formatDurationGrouped } from "../lib/format.js";
import { yearBikeCount, yearBikeRides, yearBikeRouteColor, yearBikeTotals } from "../lib/yearBike.js";
import "../styles/year-bike.css";

export default function YearBike({ activities, year, onClose }) {
  const dialogRef = useRef(null);
  const units = useUnits();
  const rides = useMemo(() => yearBikeRides(activities, year), [activities, year]);
  const totals = useMemo(() => yearBikeTotals(rides), [rides]);
  const [count, setCount] = useState(0);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches) {
      setCount(rides.length);
      return;
    }
    setCount(0);
    const start = performance.now();
    let frame;
    const tick = now => {
      const next = yearBikeCount(now - start, rides.length);
      setCount(next);
      if (next < rides.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [rides]);

  const total = totals[Math.min(count, rides.length)];
  const mappedCount = rides.filter(ride => ride.path).length;

  return <dialog ref={dialogRef} className={`year-bike-dialog${expanded ? " year-bike-expanded" : ""}`}
    aria-labelledby="year-bike-title" onClose={onClose} onClick={event => {
      event.stopPropagation();
      if (!event.target.closest("button")) dialogRef.current.close();
    }}>
    <div className="year-bike-panel">
      <div className="year-bike-controls">
        <button type="button" onClick={() => setExpanded(value => !value)}
          aria-label={expanded ? "Restore panel size" : "Maximize panel"}
          aria-pressed={expanded}>{expanded ? "Restore" : "Maximize"}</button>
        <button type="button" aria-label="Close My Year on the Bike" onClick={() => dialogRef.current.close()}>×</button>
      </div>
      <div className="year-bike-art">
        <svg viewBox="0 0 100 100" aria-label={`${mappedCount} mapped rides`} role="img">
          <defs><clipPath id="year-bike-circle"><circle cx="50" cy="50" r="49" /></clipPath></defs>
          <g clipPath="url(#year-bike-circle)" fill="none" strokeLinecap="round" strokeLinejoin="round">
            {rides.slice(0, count).map((ride, index) => ride.path && <path key={index} d={ride.path}
              className={`year-bike-route-${yearBikeRouteColor(index, count, rides.length)}`} />)}
          </g>
        </svg>
        {!mappedCount && <p className="year-bike-empty">No mapped rides for {year}.</p>}
      </div>
      <div className="year-bike-summary">
        <h2 id="year-bike-title">My Year on the Bike</h2>
        <div className="year-bike-year-row">
          <strong className="year-bike-year">{year}</strong>
          <div className="year-bike-count"><strong>{comma(count)}</strong><span>Activities</span><em>Jan — Dec</em></div>
        </div>
        <div className="year-bike-metrics">
          <div><span>Total distance</span><strong>{units.fmtDistance(total.distance, 0)}</strong></div>
          <div><span>Moving time</span><strong>{formatDurationGrouped(total.movingTime)}</strong></div>
          <div><span>Elevation gain</span><strong>{units.fmtElevation(total.elevation)}</strong></div>
        </div>
        {mappedCount < rides.length && <p className="year-bike-note">{comma(rides.length - mappedCount)} rides without a route are included in totals.</p>}
      </div>
    </div>
  </dialog>;
}
