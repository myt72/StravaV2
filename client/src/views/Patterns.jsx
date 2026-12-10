import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAppData } from "../context/AppData.jsx";
import {
  getMetrics, longRideBandLabels, activityYears, buildGeoCoverage, buildRouteLeaderboard, buildSegmentConsistency, buildSegmentLeaderboard,
  buildSegmentBikeComparison, buildRouteBikeSpeed, buildSegmentBikeSpeed, getGearName, MIN_RIDES_PER_BIKE, normalizeBikeSpeedBasis,
  buildLongRideBands, buildMonthHighlights, buildMonthYearMatrix, buildWeeklyDistanceAverages,
  buildSeasonalityIndex, buildTimeOfDayBreakdown, buildWeekdayBreakdown
} from "../lib/analytics.js";
import { comma, formatDate, formatDuration, formatDurationHms, getStravaActivityUrl, getStravaSegmentUrl, MONTHS } from "../lib/format.js";
import { climbCategoryColumn, segmentClimbCategories } from "../lib/climbCategory.js";
import { polylineToSvgPath } from "../lib/polyline.js";
import { navigate } from "../lib/router.js";
import { usePersistentState } from "../lib/storage.js";
import { useUnits } from "../context/Units.jsx";
import { Card, ChartTip, DataTable, Empty, PageHead, Segmented } from "../components/ui.jsx";
import { RidePatternPanels } from "../components/RidePanels.jsx";
import { PatternsGarmin } from "../components/GarminContext.jsx";

const metricOptions = units => [
  { value: "distance", label: units.metric ? "Kilometers" : "Miles" },
  { value: "moving_time", label: "Hours" },
  { value: "count", label: "Count" }
];

function PatternChart({ data, metric, color, paramKey, label, format, className = "" }) {
  const m = getMetrics(useUnits())[metric];
  return (
    <div className={`chart-box ${className}`.trim()} role="img" aria-label={label}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 12 }} />
          <YAxis tick={{ fontSize: 12 }} width={48} tickFormatter={v => comma(Math.round(v))} />
          <Tooltip wrapperStyle={{ zIndex: 1000, pointerEvents: "none" }} allowEscapeViewBox={{ x: true, y: true }} content={<ChartTip format={format || m.fmt} />} cursor={{ fill: "var(--surface-hover)" }} />
          <Bar dataKey="value" name={m.label} fill={color} radius={[4, 4, 0, 0]} cursor={paramKey ? "pointer" : "default"}
            onClick={paramKey ? d => navigate("/activities", { [paramKey]: d.label }) : undefined} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const LIMIT_OPTIONS = [10, 25, 50, 100].map(n => ({ value: n, label: String(n) }));
const normalizeMatchedLimit = value => {
  if (value == null || value === "") return 25;
  const number = Number(value);
  if (!Number.isFinite(number)) return 25;
  return LIMIT_OPTIONS.reduce((nearest, option) => (
    Math.abs(option.value - number) < Math.abs(nearest - number) ? option.value : nearest
  ), LIMIT_OPTIONS[0].value);
};
const PERIOD_OPTIONS = [{ value: "all", label: "All time" }, { value: "year", label: "Year" }, { value: "month", label: "Month" }];
const ROUTE_PERIOD_OPTIONS = [...PERIOD_OPTIONS, { value: "bikeSpeed", label: "Bike speed" }];
const SEGMENT_PERIOD_OPTIONS = [...PERIOD_OPTIONS, { value: "consistency", label: "Consistency" }, { value: "bike", label: "By bike" }, { value: "bikeSpeed", label: "Bike speed" }];
const MAX_BIKE_COLUMNS = 6;
const SPEED_BASIS_OPTIONS = [
  { value: "avgSpeed", label: "Avg speed" },
  { value: "bestSpeed", label: "Fastest speed" },
  { value: "avgTime", label: "Avg time" },
  { value: "bestTime", label: "Fastest time" }
];
const NEEDS_TWO_BIKES = "Needs rides on at least two bikes over the same route or segment.";
const KIND_OPTIONS = [{ value: "routes", label: "Routes" }, { value: "segments", label: "Segments" }];
const tooltipProps = { wrapperStyle: { zIndex: 1000, pointerEvents: "none" }, allowEscapeViewBox: { x: true, y: true } };

function MonthYearMatrix({ activities, metric }) {
  const units = useUnits();
  const METRICS = getMetrics(units);
  const { years, rows, yearTotals } = useMemo(() => buildMonthYearMatrix(activities, metric, units), [activities, metric, units]);
  const maximum = Math.max(0, ...rows.flatMap(row => years.map(year => row[year] || 0)));
  if (!years.length) return null;
  const columns = `repeat(${years.length + 1}, minmax(64px, 1fr))`;
  return (
    <div className="pattern-matrix-scroll">
      <div className="pattern-matrix" role="table" aria-label="Activity by month and year" style={{ "--matrix-columns": columns }}>
        <div className="pattern-matrix-row" role="row">
          <span role="columnheader">Month</span>
          {years.map(year => <span role="columnheader" key={year}>{year}</span>)}
        </div>
        {rows.map(row => (
          <div className="pattern-matrix-row" role="row" key={row.month}>
            <span role="rowheader">{row.label}</span>
            {years.map(year => {
              const value = row[year] || 0;
              const intensity = maximum ? value / maximum : 0;
              const label = `${row.label} ${year}: ${METRICS[metric].fmt(value)}`;
              return (
                <button type="button" role="cell" key={year} title={label} aria-label={label}
                  style={{ background: `color-mix(in srgb, var(--chart-1) ${Math.round(12 + intensity * 72)}%, var(--surface))` }}
                  onClick={() => navigate("/activities", { month: `${year}-${String(row.month + 1).padStart(2, "0")}` })}>
                  {value ? METRICS[metric].fmt(value) : "—"}
                </button>
              );
            })}
          </div>
        ))}
        <div className="pattern-matrix-row pattern-matrix-total" role="row">
          <span role="rowheader">Total</span>
          {years.map(year => {
            const label = `Total ${year}: ${METRICS[metric].fmt(yearTotals[year] || 0)}`;
            return (
              <button type="button" role="cell" key={year} title={label} aria-label={label}
                onClick={() => navigate("/activities", { year: String(year) })}>
                {yearTotals[year] ? METRICS[metric].fmt(yearTotals[year]) : "—"}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function MonthPatterns({ activities, metric }) {
  const units = useUnits();
  const highlights = useMemo(() => buildMonthHighlights(activities, metric, units), [activities, metric, units]);
  const seasonality = useMemo(() => buildSeasonalityIndex(activities, metric, units), [activities, metric, units]);
  const m = getMetrics(units)[metric];
  const rolling = highlights.rolling;
  const bestLabel = row => row ? MONTHS[row.month - 1] : "—";
  return (
    <>
      <div className="patterns-split">
        <Card title="Monthly highlights" className="patterns-highlights">
          {highlights.highlights.length ? (
            <div className="table-wrap scroll-region" role="region" aria-label="Best and lowest months by year" tabIndex={0}>
              <table className="data">
                <caption className="sr-only">Best and lowest activity months by year</caption>
                <thead><tr><th scope="col">Year</th><th scope="col">Best month</th><th scope="col">Lowest month</th></tr></thead>
                <tbody>{highlights.highlights.map(row => (
                  <tr key={row.year}>
                    <td>{row.year}</td>
                    <td>{bestLabel(row.best)} · {m.fmt(row.best.value)}</td>
                    <td>{bestLabel(row.worst)} · {m.fmt(row.worst.value)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="muted">No monthly activity to summarize.</p>}
        </Card>
        <div className="patterns-stack">
          <Card title="Seasonality">
            <PatternChart className="compact" data={seasonality} metric="count" color="var(--chart-4)" label="Monthly seasonality index" format={value => `${value.toFixed(1)}%`} />
            <p className="hint">Average share of each year’s {m.label.toLowerCase()} that falls in each month.</p>
          </Card>
          {rolling.length > 0 && (
            <Card title="Rolling 12-month totals">
              <div className="chart-box compact" role="img" aria-label={`Rolling 12-month ${m.label.toLowerCase()}`}>
                <ResponsiveContainer>
                  <BarChart data={rolling} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 12 }} interval="preserveStartEnd" />
                    <YAxis tick={{ fontSize: 12 }} width={48} tickFormatter={value => comma(Math.round(value))} />
                    <Tooltip {...tooltipProps} content={<ChartTip format={m.fmt} />} cursor={{ fill: "var(--surface-hover)" }} />
                    <Bar dataKey="value" name={m.label} fill="var(--chart-2)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function WeeklyAverages({ activities }) {
  const units = useUnits();
  const rows = useMemo(() => buildWeeklyDistanceAverages(activities, new Date(), units), [activities, units]);
  if (!rows.length) return null;
  const chartData = rows.map(r => ({ label: String(r.year), value: r.average }));
  return (
    <Card title="Weekly distance average per year">
      <div className="grid two">
        <div className="table-wrap scroll-region tall" role="region" aria-label="Weekly distance average per year" tabIndex={0}>
          <table className="data">
            <caption className="sr-only">Average distance per week by year, newest first</caption>
            <thead><tr><th scope="col">Year</th><th scope="col" className="r">{units.distUnit} / week</th><th scope="col" className="r">vs prior year</th><th scope="col" className="r">Total {units.distUnit}</th><th scope="col" className="r">Weeks</th></tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.year}>
                <td>{r.year}{r.partial ? " (YTD)" : ""}</td>
                <td className="r num"><strong>{r.average.toFixed(1)}</strong></td>
                <td className="r num">{r.delta == null ? <span className="muted">—</span> : <span className={r.delta >= 0 ? "positive" : "negative"}>{r.delta >= 0 ? "▲ +" : "▼ "}{r.delta.toFixed(1)}</span>}</td>
                <td className="r num">{comma(r.total.toFixed(0))}</td>
                <td className="r num">{r.weeks}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <PatternChart className="tall" data={chartData} metric="distance" color="var(--chart-1)" label="Weekly distance average per year"
          format={v => `${v.toFixed(1)} ${units.distUnit}/wk`} />
      </div>
      <p className="hint">Total distance in the year ÷ weeks in the year: full 52/53 ISO weeks for completed years, weeks elapsed so far (day of year ÷ 7, rounded up) for the current year. Follows the global filters.</p>
    </Card>
  );
}

const LONG_RIDE_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)", "color-mix(in srgb, var(--chart-1) 55%, var(--chart-4))"];

function LongRidesByYear({ activities }) {
  const units = useUnits();
  const LONG_RIDE_BANDS = longRideBandLabels(units);
  const rows = useMemo(() => buildLongRideBands(activities, new Date(), units), [activities, units]);
  if (!rows.length) return null;
  return (
    <Card title="Long rides by year">
      <div className="grid two">
        <div className="table-wrap scroll-region tall" role="region" aria-label="Long rides by distance band and year" tabIndex={0}>
          <table className="data">
            <caption className="sr-only">Long rides by exclusive distance band and year, newest first</caption>
            <thead><tr><th scope="col">Year</th>{LONG_RIDE_BANDS.map(band => <th scope="col" className="r" key={band}>{band} {units.distUnit}</th>)}<th scope="col" className="r">Total</th></tr></thead>
            <tbody>{rows.map(row => (
              <tr key={row.year}>
                <td>{row.year}{row.partial ? " (YTD)" : ""}</td>
                {LONG_RIDE_BANDS.map(band => (
                  <td className="r num" key={band}>{row.bands[band] ? comma(row.bands[band]) : <span className="muted" aria-label={`No rides ${band} ${units.metric ? "kilometers" : "miles"}`}>—</span>}</td>
                ))}
                <td className="r num">{comma(row.total)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="chart-box tall" role="img" aria-label="Grouped bar chart of long rides by exclusive distance band and year">
          <ResponsiveContainer>
            <BarChart data={rows.map(row => ({ ...row, label: `${row.year}${row.partial ? " (YTD)" : ""}` }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} width={48} tickFormatter={value => comma(Math.round(value))} />
              <Tooltip {...tooltipProps} content={<ChartTip format={value => comma(value)} />} cursor={{ fill: "var(--surface-hover)" }} />
              <Legend />
              {LONG_RIDE_BANDS.map((band, i) => <Bar key={band} dataKey={`bands.${band}`} name={`${band} ${units.distUnit}`} fill={LONG_RIDE_COLORS[i]} />)}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <p className="hint">Bands are exclusive: each ride is counted once. Rides under {LONG_RIDE_BANDS[0].split("-")[0]} {units.distUnit} are not counted. Follows the global filters.</p>
    </Card>
  );
}

function RouteThumb({ polyline, name }) {
  const d = polylineToSvgPath(polyline);
  if (!d) return <span className="muted small" aria-hidden="true">—</span>;
  return (
    <svg width="48" height="48" viewBox="0 0 48 48" role="img" aria-label={`Shape of ${name}`}>
      <path d={d} fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MatchedRides() {
  const { raw, filtered, status } = useAppData();
  const units = useUnits();
  const [savedLimit, setLimit] = usePersistentState("matchedLimit", 25);
  const limit = normalizeMatchedLimit(savedLimit);
  const [savedPeriod, setPeriod] = usePersistentState("matchedPeriod", "all");
  const [year, setYear] = usePersistentState("matchedYear", null);
  const [month, setMonth] = usePersistentState("matchedMonth", new Date().getMonth() + 1);
  const [savedKind, setKind] = usePersistentState("matchedKind", "routes");
  const [savedSpeedBasis, setSpeedBasis] = usePersistentState("matchedSpeedMode", "avgSpeed");
  const [indexOpen, setIndexOpen] = usePersistentState("matchedIndexOpen", false);
  const speedBasis = normalizeBikeSpeedBasis(savedSpeedBasis);
  const averageBasis = speedBasis === "avgSpeed" || speedBasis === "avgTime";
  const timeBasis = speedBasis === "avgTime" || speedBasis === "bestTime";
  const [open, setOpen] = useState(() => new Set());
  useEffect(() => {
    if (savedLimit !== limit) setLimit(limit);
  }, [savedLimit, limit, setLimit]);
  useEffect(() => {
    if (savedSpeedBasis !== speedBasis) setSpeedBasis(speedBasis);
  }, [savedSpeedBasis, speedBasis, setSpeedBasis]);

  // The card follows the global activity-type filter; segments only exist for rides.
  const hasRides = useMemo(() => filtered.activities.some(a => a.sport_type === "Ride"), [filtered.activities]);
  const hasFoot = useMemo(() => filtered.activities.some(a => a.sport_type === "Walk" || a.sport_type === "Hike"), [filtered.activities]);
  const kind = hasRides ? savedKind : "routes";
  const noun = hasFoot && !hasRides ? "Walked" : hasFoot ? "Done" : "Ridden";

  const consistency = kind === "segments" && savedPeriod === "consistency";
  const bikeCmp = kind === "segments" && savedPeriod === "bike";
  const bikeSpeed = savedPeriod === "bikeSpeed";
  const special = consistency || bikeCmp || bikeSpeed;
  const period = kind === "routes" && (savedPeriod === "consistency" || savedPeriod === "bike") ? "all" : savedPeriod;
  const years = useMemo(() => activityYears(filtered.activities), [filtered.activities]);
  const activeYear = years.includes(year) ? year : years[0] ?? null;
  const opts = useMemo(() => ({
    limit,
    year: period === "all" || special ? null : activeYear,
    month: period === "month" ? month : null
  }), [limit, period, special, activeYear, month]);

  const coverage = useMemo(() => buildGeoCoverage(raw?.activities), [raw]);
  const categories = useMemo(() => segmentClimbCategories(raw?.segmentData), [raw?.segmentData]);
  const categoryColumn = climbCategoryColumn(r => categories.get(r.segmentId));
  const consistencyRows = useMemo(() => (
    consistency ? buildSegmentConsistency(raw?.segmentData, filtered.activities, null, { limit }) : []
  ), [consistency, raw, filtered.activities, limit]);
  const consistencyColumns = [
    { key: "rank", label: "#", sortable: false, render: r => consistencyRows.indexOf(r) + 1 },
    { key: "name", label: "Segment", wrap: true, render: r => <a href={getStravaSegmentUrl(r.segmentId)} target="_blank" rel="noopener noreferrer">{r.name}</a> },
    categoryColumn,
    ...years.map(y => ({
      key: `y${y}`, label: String(y), align: "r", value: r => r.counts[y] || 0,
      render: r => (r.counts[y] ? comma(r.counts[y]) : <span className="muted" aria-label="No efforts">—</span>)
    })),
    { key: "yearsActive", label: "Years active", align: "r", render: r => comma(r.yearsActive) },
    { key: "total", label: "Total", align: "r", render: r => comma(r.total) }
  ];
  const gearLabel = gid => getGearName(raw?.gearDetails, gid);
  const bikeCmpData = useMemo(() => (
    bikeCmp ? buildSegmentBikeComparison(raw?.segmentData, filtered.activities, null, { limit }) : null
  ), [bikeCmp, raw, filtered.activities, limit]);
  const speedData = useMemo(() => {
    if (!bikeSpeed) return null;
    return kind === "routes"
      ? buildRouteBikeSpeed(raw?.routeClusters, filtered.activities, { limit, basis: speedBasis })
      : buildSegmentBikeSpeed(raw?.segmentData, filtered.activities, null, { limit, basis: speedBasis });
  }, [bikeSpeed, kind, raw, filtered.activities, limit, speedBasis]);
  const none = () => null;
  const bikeCmpColumns = (() => {
    if (!bikeCmpData) return [];
    const shown = bikeCmpData.bikes.slice(0, MAX_BIKE_COLUMNS);
    return [
      { key: "name", label: "Segment", wrap: true, render: r => <a href={getStravaSegmentUrl(r.segmentId)} target="_blank" rel="noopener noreferrer">{r.name}</a> },
      categoryColumn,
      ...shown.map(gid => ({
        key: `b${gid}`, label: gearLabel(gid), align: "r", value: r => r.bikes[gid]?.best ?? null,
        render: r => {
          const b = r.bikes[gid];
          if (!b) return <span className="muted" aria-label="No efforts">—</span>;
          return (
            <span title={`${b.count} effort${b.count === 1 ? "" : "s"}`}>
              <strong style={r.bestBike === gid ? { color: "var(--chart-1)" } : undefined}>{formatDuration(b.best)}</strong>
              <br /><span className="muted small">{comma(b.count)} effort{b.count === 1 ? "" : "s"}</span>
            </span>
          );
        }
      })),
      { key: "bestBike", label: "Best bike", value: r => gearLabel(r.bestBike), render: r => gearLabel(r.bestBike) },
      { key: "gap", label: "Gap", align: "r", value: r => r.gapSeconds, render: r => `${formatDuration(r.gapSeconds)} (${r.gapPct.toFixed(1)}%)` },
      { key: "total", label: "Efforts", align: "r", render: r => comma(r.total) }
    ];
  })();
  const speedColumns = (() => {
    if (!speedData) return [];
    const hi = { color: "var(--chart-1)" };
    const nameLink = r => (kind === "segments" ? <a href={getStravaSegmentUrl(r.segmentId)} target="_blank" rel="noopener noreferrer">{r.name}</a> : r.name);
    const unranked = b => !b.ranked && averageBasis;
    const metricCell = (c, r, key, format, lowerIsBetter = false) => {
      const values = r.bikeList.map(b => b[key]).filter(value => value > 0);
      const best = values.length ? (lowerIsBetter ? Math.min(...values) : Math.max(...values)) : null;
      return <span className="num">{c[key] === best ? <strong style={hi}>{format(c[key])}</strong> : format(c[key])}</span>;
    };
    return [
      { key: "name", label: kind === "routes" ? "Route" : "Segment", wrap: true, render: nameLink, renderChild: c => (
        <span className={unranked(c) ? "muted" : undefined}>{gearLabel(c.gid)}
          {unranked(c) && <span className="small" aria-label={`Needs at least ${MIN_RIDES_PER_BIKE} rides to be ranked on average values`} title={`Needs at least ${MIN_RIDES_PER_BIKE} rides to be ranked on average values`}> {c.rides} ride{c.rides === 1 ? "" : "s"} - not ranked</span>}
        </span>
      ) },
      ...(kind === "segments" ? [categoryColumn] : []),
      { key: "bikes", label: "Bikes", align: "r", value: r => r.bikeCount, render: r => comma(r.bikeCount), renderChild: none },
      { key: "fastest", label: "Fastest bike", value: r => gearLabel(r.fastestBike), render: r => gearLabel(r.fastestBike), renderChild: none },
      { key: "diff", label: "Difference", align: "r", value: r => r.diffPct, render: r => `+${r.diffPct.toFixed(1)}%`,
        renderChild: (c, r) => (c.ranked && c.gid !== r.fastestBike ? <span className="muted">{`${((c.rankValue / r.bikes[r.fastestBike].rankValue - 1) * 100).toFixed(1)}%`}</span> : null) },
      { key: "avgSpeed", label: `Avg speed${speedBasis === "avgSpeed" ? " ★" : ""}`, align: "r", sortable: false, render: none,
        renderChild: (c, r) => metricCell(c, r, "avgSpeed", units.fmtSpeed) },
      { key: "bestSpeed", label: `Fastest speed${speedBasis === "bestSpeed" ? " ★" : ""}`, align: "r", sortable: false, render: none,
        renderChild: (c, r) => metricCell(c, r, "bestSpeed", units.fmtSpeed) },
      { key: "avgTime", label: `Avg time${speedBasis === "avgTime" ? " ★" : ""}`, align: "r", sortable: false, render: none,
        renderChild: (c, r) => metricCell(c, r, "avgTime", formatDurationHms, true) },
      { key: "bestTime", label: `Fastest time${speedBasis === "bestTime" ? " ★" : ""}`, align: "r", sortable: false, render: none,
        renderChild: (c, r) => metricCell(c, r, "bestTime", formatDurationHms, true) },
      { key: "rides", label: "Rides", align: "r", value: r => r.total, render: r => comma(r.total), renderChild: c => comma(c.rides) },
      { key: "bestDate", label: "Fastest on", sortable: false, render: none, renderChild: c => {
        if (!c.bestDate) return "—";
        const date = formatDate(c.bestDate);
        const url = getStravaActivityUrl(c.bestActivityId);
        return url
          ? <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open activity from ${date} on Strava`}>{date}</a>
          : date;
      } }
    ];
  })();
  const rows = useMemo(() => (
    kind === "routes"
      ? buildRouteLeaderboard(raw?.routeClusters, filtered.activities, opts)
      : buildSegmentLeaderboard(raw?.segmentData, filtered.activities, null, opts)
  ), [kind, raw, filtered.activities, opts]);
  const toggle = key => setOpen(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const columns = [
    { key: "rank", label: "#", sortable: false, render: r => rows.indexOf(r) + 1, renderChild: none },
    {
      key: "name", label: kind === "routes" ? "Route" : "Segment", wrap: true,
      ...(kind === "segments" ? { render: r => <a href={getStravaSegmentUrl(r.segmentId)} target="_blank" rel="noopener noreferrer">{r.name}</a> } : {}),
      renderChild: c => (
        <a href={c.activity.url} target="_blank" rel="noopener noreferrer">{c.activity.name || "Activity"}</a>
      )
    },
    ...(kind === "segments" ? [categoryColumn] : []),
    ...(kind === "routes" ? [{ key: "thumb", label: "Shape", sortable: false, render: r => <RouteThumb polyline={r.polyline} name={r.name} />, renderChild: none }] : []),
    { key: "count", label: "Rides", align: "r", render: r => comma(r.count), renderChild: none },
    { key: "firstRidden", label: `First ${noun.toLowerCase()}`, value: r => new Date(r.firstRidden).getTime(), render: r => formatDate(r.firstRidden), renderChild: c => formatDate(c.activity.start_date) },
    { key: "lastRidden", label: `Last ${noun.toLowerCase()}`, value: r => new Date(r.lastRidden).getTime(), render: r => formatDate(r.lastRidden), renderChild: none },
    { key: "distance", label: "Distance", align: "r", render: r => (r.distance ? units.fmtDistance(r.distance) : "—"), renderChild: c => units.fmtDistance(c.activity.distance) },
    { key: "elevation", label: "Elevation", align: "r", render: r => (r.elevation ? units.fmtElevation(r.elevation) : "—"), renderChild: c => units.fmtElevation(c.activity.total_elevation_gain) }
  ];

  return (
    <Card title="Matched rides" right={
      <div className="toolbar">
        {hasRides && <Segmented label="Leaderboard type" value={kind} options={KIND_OPTIONS} onChange={setKind} />}
        <Segmented label="Rows" value={limit} options={LIMIT_OPTIONS} onChange={setLimit} />
        <Segmented label="Period" value={period} options={kind === "segments" ? SEGMENT_PERIOD_OPTIONS : ROUTE_PERIOD_OPTIONS} onChange={setPeriod} />
        {!special && period !== "all" && (
          <select aria-label="Year" value={activeYear ?? ""} onChange={e => setYear(Number(e.target.value))}>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        )}
        {!special && period === "month" && (
          <select aria-label="Month" value={month} onChange={e => setMonth(Number(e.target.value))}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        )}
      </div>
    }>
      {kind === "routes" && coverage.pending > 0 && (
        <div className="notice" role="status" style={{ marginBottom: 12 }}>
          {comma(coverage.total - coverage.pending)} of {comma(coverage.total)} rides have been checked for GPS data
          ({comma(coverage.withGps)} with a route). Route matching is incomplete until the geo backfill finishes.{" "}
          <button type="button" className="cell-link" onClick={() => navigate("/admin")}>Open Data &amp; Admin</button>
        </div>
      )}
      {status === "loading" ? <p className="muted" role="status">Loading…</p> : bikeCmp ? (
        <>
          {bikeCmpData.rows.length > 0 && (
            <div className="table-wrap" style={{ marginBottom: 12 }}>
              <ul role="list" aria-label="Segments won by bike" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6, gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
                {bikeCmpData.bikes.map(gid => {
                  const won = bikeCmpData.wins[gid] || 0;
                  const total = bikeCmpData.sharedCounts[gid];
                  const lead = won > 0 && bikeCmpData.bikes.every(g => (bikeCmpData.wins[g] || 0) <= won);
                  return (
                    <li key={gid} className={`milestone-tile${lead ? " done" : ""}`} aria-label={`${gearLabel(gid)}: ${won} of ${total} segments won`}>
                      <span>{gearLabel(gid)}</span>
                      <span><strong>{comma(won)}</strong> of {comma(total)} segments won</span>
                    </li>
                  );
                })}
              </ul>
              <p className="hint">Wins count shared segments where the bike holds the best time; the total is the shared segments that bike has ridden.</p>
            </div>
          )}
          <DataTable columns={bikeCmpColumns} rows={bikeCmpData.rows} rowKey={r => r.key} caption="Best segment time by bike"
            initialSort={{ key: "total", dir: "desc" }} empty={NEEDS_TWO_BIKES} />
        </>
      ) : bikeSpeed ? (
        <>
          <div className="toolbar matched-speed-basis" style={{ marginBottom: 8 }}>
            <Segmented label="Rank by" value={speedBasis} options={SPEED_BASIS_OPTIONS} onChange={setSpeedBasis} />
          </div>
          {speedData.index.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <h3 className="small" style={{ margin: "0 0 4px" }}>
                <button type="button" className="cell-link" aria-expanded={indexOpen} aria-controls="matched-bike-speed-index"
                  onClick={() => setIndexOpen(value => !value)}>
                  {indexOpen ? "▾" : "▸"} {timeBasis ? "Time index" : "Speed index"}
                </button>
              </h3>
              <div id="matched-bike-speed-index">
                {indexOpen && (
                  <>
                    <ol aria-label={`${timeBasis ? "Time" : "Speed"} index ranking`} style={{ margin: 0, paddingLeft: 20 }}>
                      {speedData.index.map(b => (
                        <li key={b.gid}>
                          {gearLabel(b.gid)}: <strong className="num">{b.index >= 0 ? "+" : ""}{b.index.toFixed(1)}%</strong>
                          <span className="muted small"> vs course average {timeBasis ? "time" : "speed"} · {comma(b.courses)} course{b.courses === 1 ? "" : "s"} · {comma(b.rides)} rides</span>
                        </li>
                      ))}
                    </ol>
                    <p className="hint">Average percent difference from the course-average {timeBasis ? "time" : "speed"} on shared routes/segments. Positive means faster; lower times count as better.</p>
                  </>
                )}
              </div>
            </div>
          )}
          <DataTable columns={speedColumns} rows={speedData.rows} rowKey={r => r.key}
            caption={`${SPEED_BASIS_OPTIONS.find(o => o.value === speedBasis)?.label} by bike on the same ${kind === "routes" ? "routes" : "segments"}`}
            initialSort={{ key: "rides", dir: "desc" }} empty={NEEDS_TWO_BIKES}
            expand={{
              position: "start",
              isOpen: r => open.has(`speed:${r.key}`),
              toggle: r => toggle(`speed:${r.key}`),
              label: r => `Show ${r.bikeCount} bike${r.bikeCount === 1 ? "" : "s"} for ${r.name}`,
              children: r => r.bikeList.map(b => ({ ...b, key: b.gid, fastest: r.fastestBike }))
            }} />
        </>
      ) : consistency ? (
        <DataTable columns={consistencyColumns} rows={consistencyRows} rowKey={r => r.key} caption="Segment consistency by year"
          empty="No segments with efforts in multiple years." />
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={r => r.key} caption="Matched rides leaderboard"
          empty={kind === "routes" ? "No matched routes for this period yet." : "No segment efforts for this period."}
          expand={{
            isOpen: r => open.has(r.key),
            toggle: r => toggle(r.key),
            label: r => `Show ${r.count} rides for ${r.name}`,
            children: r => r.rides.map(a => ({ key: a.id, activity: a }))
          }} />
      )}
      <p className="hint">
        Routes are matched from GPS summaries (start/finish, Hausdorff, DTW, overlap and, for rides, shared segments); reversed rides count as a different route.
        Rides, and Walks + Hikes, are matched separately. Counts follow the global filters above, including the activity type. Expand a row to see its rides.
        {kind === "segments" && " Excluded segments are included in this panel."}
        {bikeCmp && " By bike shows your fastest time per bike on segments ridden on 2+ bikes (up to six bikes shown). Wind, group rides and e-bikes affect fairness; bikes with few efforts are less reliable."}
        {bikeSpeed && ` Bike speed compares bikes on the same ${kind === "routes" ? "route" : "segment"}; expand a row to see only the bikes that rode it. Average speed = total distance / total time; fastest speed = the fastest single ${kind === "routes" ? "ride" : "effort"}. Average time = total time / rides; fastest time = the quickest single effort. Rank by sets the ranking basis (★), fastest bike, difference and index. Average bases need ${MIN_RIDES_PER_BIKE}+ rides per bike; “1 ride - not ranked” means the bike needs more rides to qualify for averages. Fastest bases need one. Wind, group rides, e-bikes and few shared rides can skew results.`}
        {bikeSpeed && kind === "routes" && timeBasis && " Time comparisons on route clusters can be unfair because rides may differ by about 10% in distance; speed is the fairer basis for routes."}
        {consistency && " Consistency ranks segments ridden in 2+ years by years with efforts, then the most even yearly counts (lowest coefficient of variation), then total efforts."}
      </p>
    </Card>
  );
}

export default function Patterns() {
  const { filtered, raw } = useAppData();
  const units = useUnits();
  const [metric, setMetric] = usePersistentState("patternMetric", "distance");
  const weekday = useMemo(() => buildWeekdayBreakdown(filtered.activities, metric, units), [filtered.activities, metric, units]);
  const tod = useMemo(() => buildTimeOfDayBreakdown(filtered.activities, metric, units), [filtered.activities, metric, units]);

  const counts = Object.entries(filtered.activityCounts || {}).sort((a, b) => b[1] - a[1]);
  const total = counts.reduce((s, [, c]) => s + c, 0);

  return (
    <div className="content">
      <PageHead title="Patterns" right={<Segmented label="Metric" value={metric} options={metricOptions(units)} onChange={setMetric} />}>
        When you ride. Click a bar to list those activities. Times use your browser’s local time zone.
      </PageHead>
      <PatternsGarmin activities={raw.activities} />
      {!filtered.activities.length ? <Empty /> : (
        <>
          <Card title="Month by year">
            <MonthYearMatrix activities={filtered.activities} metric={metric} />
          </Card>
          <WeeklyAverages activities={filtered.activities} />
          <RidePatternPanels activities={filtered.activities} />
          <LongRidesByYear activities={filtered.activities} />
          <div className="grid two">
            <Card title="Day of week"><PatternChart data={weekday} metric={metric} color="var(--chart-1)" paramKey="dow" className="dow" label="Bar chart by day of week" /></Card>
            <Card title="Time of day">
              <PatternChart data={tod} metric={metric} color="var(--chart-3)" paramKey="tod" className="dow" label="Bar chart by time of day" />
              <p className="hint">Early AM 0–6 · Morning 6–12 · Afternoon 12–17 · Evening 17–21 · Night 21–24</p>
            </Card>
          </div>
          <MonthPatterns activities={filtered.activities} metric={metric} />
          <Card title="Activity types">
            <div className="grid three">
              {counts.map(([type, count]) => {
                const pct = total ? (count / total) * 100 : 0;
                return (
                  <div key={type}>
                    <div className="stat-row" style={{ border: 0, padding: "2px 0" }}>
                      <span>{type}</span><span className="num muted small">{comma(count)} • {pct.toFixed(1)}%</span>
                    </div>
                    <div className="progress" role="img" aria-label={`${type}: ${pct.toFixed(1)}%`}><div style={{ width: `${pct}%` }} /></div>
                  </div>
                );
              })}
            </div>
          </Card>
          <MatchedRides />
        </>
      )}
    </div>
  );
}
