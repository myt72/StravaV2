import { useEffect, useMemo, useState } from "react";
import { useAppData } from "../context/AppData.jsx";
import { useUnits } from "../context/Units.jsx";
import { ActivityLink } from "../components/ui.jsx";
import YearBike from "../components/YearBike.jsx";
import { comma, formatDate, formatDurationGrouped, getDateKey, MONTHS, ordinal } from "../lib/format.js";
import { FT_PER_M } from "../lib/units.js";
import { rankYearValues } from "../lib/analytics.js";
import { buildYearEnd, buildYearEndSeries, yearEndPeriodCount } from "../lib/yearEnd.js";
import { GarminDataContent, useGarminData } from "../components/GarminContext.jsx";
import { aggregateGarminWellness, garminDaysInPeriod, garminPeriodTotals } from "../lib/garminWellness.js";
import { randomRouteIndex, yearEndRoutes } from "../lib/yearEndBackground.js";
import { flipbookIndex } from "../lib/rideFlipbook.js";
import { fetchYearEndArt } from "../lib/api.js";
import { usePersistentState } from "../lib/storage.js";
import "../styles/year-end.css";

const GARMIN_LABELS = { steps: "Steps", floors: "Floors climbed", intensity: "Intensity minutes" };
const QUARTER_NAMES = ["Jan - Mar", "Apr - Jun", "Jul - Sep", "Oct - Dec"];

export default function YearEnd() {
  const { raw, gearName } = useAppData();
  const units = useUnits();
  const [sportView, setSportView] = useState("overview");
  const [metricView, setMetricView] = useState("distance");
  const [periodView, setPeriodView] = useState("monthly");
  const [garminMetric, setGarminMetric] = useState(null);
  const [showYearBike, setShowYearBike] = useState(false);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [storedBackground, setBackground] = usePersistentState("yearEndBackground", "routes");
  const background = storedBackground === "night" || storedBackground === "art" ? "art" : "routes";
  const routes = useMemo(() => yearEndRoutes(raw.activities, year), [raw.activities, year]);
  const [routeIndex, setRouteIndex] = useState(-1);
  const [artImages, setArtImages] = useState(null);
  const [artError, setArtError] = useState("");
  const [artIndex, setArtIndex] = useState(0);
  const route = routes[routeIndex] || routes[0];
  useEffect(() => {
    if (background !== "art") return;
    let active = true;
    setArtImages(null);
    setArtError("");
    fetchYearEndArt().then(images => {
      if (active) { setArtImages(images); setArtIndex(Math.floor(Math.random() * images.length)); }
    }).catch(error => {
      if (active) setArtError(error.message || "Could not load background art.");
    });
    return () => { active = false; };
  }, [background]);
  useEffect(() => {
    setRouteIndex(randomRouteIndex(routes));
  }, [routes]);
  useEffect(() => {
    if ((background === "routes" && routes.length < 2) || (background === "art" && (!artImages || artImages.length < 2))) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = setInterval(() => {
      if (document.hidden || (background === "art" && motion.matches)) return;
      if (background === "routes") setRouteIndex(current => randomRouteIndex(routes, current));
      else setArtIndex(current => flipbookIndex(current, 1, artImages.length));
    }, background === "routes" ? 5000 : 10000);
    return () => clearInterval(timer);
  }, [background, routes, artImages]);
  const nextRoute = () => setRouteIndex(current => randomRouteIndex(routes, current));
  const nextArt = () => setArtIndex(current => flipbookIndex(current, 1, artImages.length));
  const garmin = useGarminData();
  const years = useMemo(() => {
    const result = [new Date().getFullYear()];
    for (const activity of raw.activities || []) {
      if (!activity?.start_date) continue;
      const date = new Date(activity.start_date);
      if (Number.isFinite(date.getTime())) result.push(date.getFullYear());
    }
    for (const day of garmin.data?.days || []) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day.date) && day.date >= "2024-01-01") result.push(Number(day.date.slice(0, 4)));
    }
    return { min: Math.min(...result), max: Math.max(...result) };
  }, [raw.activities, garmin.data]);
  const recap = useMemo(() => buildYearEnd(raw.activities, year), [raw.activities, year]);
  const { daily, totalsByYear } = useMemo(() => {
    const daily = new Map();
    const totalsByYear = {};
    for (const activity of raw.activities || []) {
      if (!activity?.start_date) continue;
      const date = new Date(activity.start_date);
      if (!Number.isFinite(date.getTime())) continue;
      const sport = activity.sport_type;
      if (sportView === "rides" && sport !== "Ride") continue;
      if (sportView === "swims" && sport !== "Swim") continue;
      if (sportView === "walks" && sport !== "Walk") continue;
      const activityYear = date.getFullYear();
      const total = totalsByYear[activityYear] ||= { distance: 0, elevation: 0, count: 0, movingTime: 0 };
      const values = {
        distance: activity.distance,
        elevation: activity.total_elevation_gain,
        count: 1,
        movingTime: activity.moving_time
      };
      for (const metric of Object.keys(total)) {
        const value = values[metric];
        total[metric] += typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
      }
      if (activityYear !== year && activityYear !== year - 1) continue;
      const key = getDateKey(date);
      const row = daily.get(key) || { distance: 0, elevation: 0, count: 0, movingTime: 0 };
      for (const metric of Object.keys(row)) {
        const value = values[metric];
        row[metric] += typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
      }
      daily.set(key, row);
    }
    return { daily, totalsByYear };
  }, [raw.activities, sportView, year]);
  const current = totalsByYear[year] || { distance: 0, elevation: 0, count: 0, movingTime: 0 };
  const ranks = Object.fromEntries(["distance", "elevation", "count", "movingTime"].map(metric => {
    const ranked = rankYearValues(Object.fromEntries(Object.entries(totalsByYear).map(([y, totals]) => [y, totals[metric]]))).ranked;
    return [metric, { rank: ranked.find(row => row.year === year)?.rank, count: ranked.length }];
  }));
  const format = {
    distance: value => units.fmtDistance(value),
    elevation: value => units.fmtElevation(value),
    count: value => comma(value),
    movingTime: value => formatDurationGrouped(value),
    everests: value => `${value.toFixed(2)}×`,
    steps: value => comma(value),
    floors: value => comma(value),
    intensity: value => `${comma(value)} min`
  };
  const countLabel = sportView === "rides" ? "Rides" : sportView === "swims" ? "Swims" : sportView === "walks" ? "Walks" : "Activities";
  const labels = { distance: "Total distance", elevation: "Elevation gained", count: countLabel, movingTime: "Moving time", everests: "Everests climbed" };
  const chartMetric = garminMetric || metricView;
  const chartLabel = GARMIN_LABELS[chartMetric] || labels[chartMetric];
  const { series, comparison } = useMemo(() => {
    const entries = garminMetric
      ? aggregateGarminWellness(garmin.data?.days || [], "day").map(row => [row.key, row[garminMetric]])
      : [...daily].map(([key, row]) => [key, metricView === "everests" ? row.elevation * FT_PER_M / 29031.7 : row[metricView]]);
    const previousHasData = garminMetric
      ? entries.some(([key, value]) => key.startsWith(`${year - 1}-`) && typeof value === "number" && Number.isFinite(value))
      : Boolean(totalsByYear[year - 1]);
    return {
      series: buildYearEndSeries(entries, year, periodView, garminMetric ? null : 0),
      comparison: buildYearEndSeries(entries, year - 1, periodView, garminMetric || !previousHasData ? null : 0)
    };
  }, [daily, totalsByYear, metricView, periodView, year, garminMetric, garmin.data]);
  const valuesByMetric = series.buckets;
  const chartLabels = periodView === "monthly" ? MONTHS : valuesByMetric.map((_, i) => `W${i + 1}`);
  const chartMax = Math.max(...valuesByMetric.filter(value => value != null), ...comparison.buckets.filter(value => value != null), 0);
  const chartWidth = 1000;
  const chartHeight = 240;
  const chartBottom = 220;
  const pointsFor = values => values.map((value, i) => value == null ? null : ({
    x: 24 + i * ((chartWidth - 48) / Math.max(chartLabels.length - 1, 1)),
    y: chartBottom - (chartMax ? value / chartMax : 0) * 164
  }));
  const segmentsFor = points => {
    const segments = [];
    for (const point of points) {
      if (!point) { if (segments.length && segments[segments.length - 1].length) segments.push([]); continue; }
      if (!segments.length) segments.push([]);
      segments[segments.length - 1].push(point);
    }
    return segments.filter(segment => segment.length);
  };
  const chartPoints = pointsFor(valuesByMetric);
  const segments = segmentsFor(chartPoints);
  const comparisonSegments = segmentsFor(pointsFor(comparison.buckets));
  const currentMax = Math.max(...valuesByMetric.filter(value => value != null), 0);
  const peakIndex = valuesByMetric.indexOf(currentMax);
  const peak = chartPoints[peakIndex];
  const periodCount = yearEndPeriodCount(year, periodView);
  const averageFormat = (metric, value) => metric === "count"
    ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value)
    : format[metric](value);
  const quarters = [0, 1, 2, 3].map(index => ({
    index, value: series.quarters[index], names: QUARTER_NAMES[index]
  }));
  const recordRows = [
    ["Longest ride", recap.records.distance, a => units.fmtDistance(a.distance)],
    ["Most climbing", recap.records.elevation, a => units.fmtElevation(a.total_elevation_gain)],
    ["Most kudos", recap.records.kudos, a => `${comma(a.kudos_count)} kudos`]
  ];

  return <div className="year-end">
    <div className={`year-end-top year-end-top-${background}`}
      style={background === "art" && artImages?.length ? { "--year-art": `url(${JSON.stringify(artImages[artIndex % artImages.length])})` } : undefined}
      onClick={event => {
        if (event.target.closest("button, a, select, input, textarea, [role='button']")) return;
        if (background === "routes" && routes.length > 1) nextRoute();
        if (background === "art" && artImages?.length > 1) nextArt();
      }}>
    {background === "routes" && (route
      ? <svg className="year-end-route-background" viewBox="0 0 200 112.5" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
        <path key={route.path} d={route.path} fill="none" stroke="currentColor" strokeWidth="0.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      : <p className="year-end-route-empty" role="status">No mapped rides for {year}.</p>)}
    {background === "routes" && route && routes.length === 1 && <p className="year-end-route-empty" role="status">Only one mapped route for {year}.</p>}
    {background === "art" && (artError
      ? <p className="year-end-route-empty" role="alert">{artError}</p>
      : artImages?.length === 0 && <p className="year-end-route-empty" role="status">No images found in the background art folder.</p>)}
    <nav className="year-end-nav" aria-label="Year in Review navigation">
      <div className="year-end-brand"><span className="year-end-brand-mark" aria-hidden="true" /> <strong>Year in Review</strong><small>Strava recap</small></div>
      <div className="year-end-tabs" role="group" aria-label="Dashboard sections">
        {[["overview", "Overview"], ["rides", "Rides"], ["swims", "Swims"], ["walks", "Walks"]].map(([id, label]) =>
          <button type="button" key={id} className={!garminMetric && sportView === id ? "active" : ""} aria-pressed={!garminMetric && sportView === id} onClick={() => { setSportView(id); setGarminMetric(null); }}>{label}</button>
        )}
        <span className="year-end-tab-separator" aria-hidden="true">|</span>
        {Object.entries(GARMIN_LABELS).map(([id, label]) =>
          <button type="button" key={id} className={garminMetric === id ? "active" : ""} aria-pressed={garminMetric === id} onClick={() => setGarminMetric(id)}>{label}</button>
        )}
      </div>
      <div className="year-end-nav-controls">
      <button type="button" className="year-bike-open" aria-haspopup="dialog" onClick={() => setShowYearBike(true)}>My Year on the Bike</button>
      <div className="year-end-background-switch" role="group" aria-label="Background">
        <button type="button" aria-pressed={background === "routes"} onClick={() => setBackground("routes")}>Routes</button>
        <button type="button" aria-pressed={background === "art"} onClick={() => setBackground("art")}>Art</button>
      </div>
      <label>Units <select value={units.system} onChange={e => units.setSystem(e.target.value)}>
        <option value="imperial">Imperial</option><option value="metric">Metric</option>
      </select></label>
      </div>
    </nav>
    {showYearBike && <YearBike activities={raw.activities} year={year} onClose={() => setShowYearBike(false)} />}
    {background === "art" && artImages?.length > 1 &&
      <button type="button" className="sr-only year-end-art-next" onClick={nextArt}>Change background art</button>}
    {background === "routes" && route && <button type="button" className="year-end-route-caption"
      disabled={routes.length < 2} onClick={nextRoute} aria-label={`${route.name}, ${year}${routes.length > 1 ? ". Change background route" : ""}`}>
      <span title={route.name}>{route.name}</span><span>· {year}</span>
    </button>}
    <section className="year-end-hero">
      <div className="year-end-year-block">
        <p>Jan 1 - Dec 31 · All cached activities</p>
        <div className="year-end-year-nav">
          <button type="button" aria-label="Previous year" disabled={year <= years.min} onClick={() => setYear(value => value - 1)}><span aria-hidden="true">◀</span></button>
          <h1>{year}</h1>
          <button type="button" aria-label="Next year" disabled={year >= years.max} onClick={() => setYear(value => value + 1)}><span aria-hidden="true">▶</span></button>
        </div>
        <p className="year-end-hero-average"><strong>{format.movingTime(current.movingTime)}</strong> of {sportView === "overview" ? "activity" : sportView.replace(/s$/, "")} time</p>
      </div>
      <div className="year-end-kpis">
        {Object.keys(labels).map(metric => {
          const value = metric === "everests" ? current.elevation * FT_PER_M / 29031.7 : current[metric];
          return <button type="button" className={`year-end-kpi${!garminMetric && metricView === metric ? " active" : ""}`} key={metric}
            aria-pressed={!garminMetric && metricView === metric} onClick={() => { setMetricView(metric); setGarminMetric(null); }}>
            <div className="year-end-kpi-head"><h2>{labels[metric]}</h2><span>a {periodView === "weekly" ? "week" : "month"}</span></div>
            <div className="year-end-kpi-values"><strong>{format[metric](value)}</strong><span>{periodCount ? averageFormat(metric, value / periodCount) : "—"}</span></div>
            {metric !== "everests" && <small className="year-end-kpi-rank">{ranks[metric].rank ? `${ordinal(ranks[metric].rank)} of ${ranks[metric].count} years` : "No rank"}</small>}
          </button>;
        })}
      </div>
    </section>
      {garminMetric && (!garmin.data?.days?.length || garmin.loading || garmin.error) ? <div className="year-end-garmin-status">
        <GarminDataContent state={garmin}>{() => null}</GarminDataContent>
      </div> :
      <section className="year-end-chart" aria-label={`${periodView} ${chartLabel.toLowerCase()}`}>
        <div className="year-end-chart-head">
          <h2>{chartLabel} by {periodView === "monthly" ? "month" : "week"}</h2>
          <div className="year-end-chart-controls">
            <div className="year-end-period-switch" role="group" aria-label="Graph period">
              <button type="button" className={periodView === "weekly" ? "active" : ""} aria-pressed={periodView === "weekly"} onClick={() => setPeriodView("weekly")}>Weekly</button>
              <button type="button" className={periodView === "monthly" ? "active" : ""} aria-pressed={periodView === "monthly"} onClick={() => setPeriodView("monthly")}>Monthly</button>
            </div>
            <div className="year-end-legend"><span aria-hidden="true" />{year - 1}{comparisonSegments.length === 0 && " · no data"}</div>
          </div>
        </div>
        {currentMax > 0 && peak && <div className="year-end-peak" style={{ left: `${peak.x / chartWidth * 100}%`, top: `${peak.y / chartHeight * 78}%` }}>Peak: {format[chartMetric](currentMax)}</div>}
        {garminMetric && valuesByMetric.every(value => value == null) && <p className="year-end-chart-empty">No {chartLabel.toLowerCase()} data for {year}.</p>}
        <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label={`${chartLabel} by ${periodView}. ${year}: ${valuesByMetric.map((value, i) => `${chartLabels[i]} ${value == null ? "no data" : format[chartMetric](value)}`).join(", ")}. ${year - 1}: ${comparison.buckets.map((value, i) => `${chartLabels[i]} ${value == null ? "no data" : format[chartMetric](value)}`).join(", ")}`} preserveAspectRatio="none">
          <defs>
            <linearGradient id="year-end-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#efff8a" stopOpacity=".42" />
              <stop offset="72%" stopColor="#aebaff" stopOpacity=".16" />
              <stop offset="100%" stopColor="#aebaff" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {segments.filter(segment => segment.length).map((segment, i) => {
            const line = segment.map((point, index) => `${index ? "L" : "M"} ${point.x} ${point.y}`).join(" ");
            return <g key={i}><path className="year-end-chart-area" d={`${line} L ${segment[segment.length - 1].x} ${chartBottom} L ${segment[0].x} ${chartBottom} Z`} /><path className="year-end-chart-line" d={line} />{segment.length === 1 && <circle className="year-end-chart-point" cx={segment[0].x} cy={segment[0].y} r="3" />}</g>;
          })}
          {comparisonSegments.map((segment, i) => {
            const line = segment.map((point, index) => `${index ? "L" : "M"} ${point.x} ${point.y}`).join(" ");
            return <g key={i}><path className="year-end-chart-comparison" d={line} />{segment.length === 1 && <circle className="year-end-chart-comparison-point" cx={segment[0].x} cy={segment[0].y} r="3" />}</g>;
          })}
          {currentMax > 0 && peak && <><circle className="year-end-chart-peak-ring" cx={peak.x} cy={peak.y} r="8" /><circle className="year-end-chart-peak-dot" cx={peak.x} cy={peak.y} r="4" /></>}
        </svg>
        <div className={`year-end-chart-axis${periodView === "weekly" ? " weekly" : ""}`} style={{ gridTemplateColumns: `repeat(${chartLabels.length}, 1fr)` }}>{chartLabels.map((label, i) => periodView === "weekly"
          ? (i % 4 === 0 ? <span key={label}>{label}</span> : <span key={label} />)
          : <span key={label}>{label.slice(0, 3)}</span>)}</div>
      </section>
      }
    </div>
    <div className="year-end-grid">
      {!(garminMetric && (!garmin.data?.days?.length || garmin.loading || garmin.error)) &&
      <section className="year-end-stages" aria-label={`${chartLabel} by quarter`}>
        {quarters.map(quarter => <div className="year-end-stage" key={quarter.index}>
          <div><span>Quarter {quarter.index + 1}</span><small>{quarter.names}</small></div><strong>{quarter.value == null ? "—" : format[chartMetric](quarter.value)}</strong>
        </div>)}
      </section>
      }
      <div className="year-end-detail-grid">
      <section className="year-end-bikes"><h2>Leading bikes <span>· rides only</span></h2>
        {["distance", "elevation", "count"].map(metric => <div className="year-end-row" key={metric}>
          <span>{metric === "count" ? "Most rides" : metric === "distance" ? "Most distance" : "Most climbing"}</span>
          <strong>{recap.leaders[metric].length ? format[metric](recap.leaders[metric][0][metric]) : "—"}</strong>
          {recap.leaders[metric].length > 0 && <small>{recap.leaders[metric].map(bike => gearName(bike.id)).join(", ")}</small>}
        </div>)}
        <p className="year-end-note">Rides without a bike are excluded.</p>
      </section>
      <section className="year-end-records"><h2>Standout rides</h2>
        {recordRows.map(([label, activity, value]) => <div className="year-end-record" key={label}>
          <span>{label}</span>
          {activity ? <><strong>{value(activity)}</strong><div className="year-end-record-title"><ActivityLink activity={activity} /><small>· {formatDate(activity.start_date)}</small></div></> : <strong>—</strong>}
        </div>)}
        <p className="year-end-note">Kudos reflect cached counts; missing counts are excluded.</p>
      </section>
      <section className="year-end-other"><h2>Beyond the bike</h2>
        <div className="year-end-other-grid">
          {["Walk", "Swim"].map(sport => <div key={sport}><span>{sport}s</span>
            <strong>{units.fmtDistance(recap.sports[sport].distance)}</strong>
            <small>{comma(recap.sports[sport].count)} activities</small></div>)}
          <div><span>Active days</span><strong>{comma(recap.activeDays)}</strong><small>all activity types</small></div>
          <div><span>Longest streak</span><strong>{comma(recap.maxStreak)} {recap.maxStreak === 1 ? "day" : "days"}</strong><small>consecutive active days</small></div>
        </div>
      </section>
      </div>
      <section className="year-end-garmin">
        <h2>Garmin wellness <span>· {year}</span></h2>
        <GarminDataContent state={garmin}>{days => {
          const selected = garminDaysInPeriod(days, new Date(year, 0, 1), new Date(year + 1, 0, 1));
          const totals = garminPeriodTotals(selected);
          return selected.length ? <div className="year-end-garmin-grid">
            <div><span>Steps</span><strong>{totals.steps == null ? "—" : comma(totals.steps)}</strong><small>{totals.counts.steps} days with data</small></div>
            <div><span>Floors climbed</span><strong>{totals.floors == null ? "—" : comma(totals.floors)}</strong><small>{totals.counts.floors} days with data</small></div>
            <div><span>Intensity minutes</span><strong>{totals.intensity == null ? "—" : comma(totals.intensity)}</strong><small>{totals.counts.intensity} days with data</small></div>
          </div> : <p className="year-end-note">No Garmin wellness data for {year}.</p>;
        }}</GarminDataContent>
        <p className="year-end-note">Garmin data is independent of sport filters; missing values are excluded. Vigorous intensity minutes count twice.</p>
      </section>
    </div>
    <p className="year-end-footer">Rankings include years with matching activities. Averages use elapsed calendar time for the current year and the full year for past years. Comparisons may be incomplete. Activity dates use your browser's local time zone; weekly buckets start January 1.</p>
  </div>;
}
