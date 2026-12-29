import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { filenameOf, focusPosition, useAppData } from "../context/AppData.jsx";
import {
  buildBikeTypeStats, buildUnmappedBikes, buildBikePrSegments, buildBikeSummaryRows
} from "../lib/analytics.js";
import {
  comma, formatDate, formatDayDifference, formatDuration, formatHms, formatShortDate, formatSpeed, getMondayForIsoWeek, getStravaSegmentUrl
} from "../lib/format.js";
import { useUnits } from "../context/Units.jsx";
import { buildHref, navigate } from "../lib/router.js";
import { usePersistentState } from "../lib/storage.js";
import { ActivityLink, Card, ChartTip, DataTable, Drawer, Empty, Icon, PageHead, Segmented } from "../components/ui.jsx";
import { formatClimbCategory, segmentClimbCategories } from "../lib/climbCategory.js";
import PhotoGallery from "../components/PhotoGallery.jsx";
import BikeTimeline from "../components/BikeTimeline.jsx";
import BikeMilestones from "../components/BikeMilestones.jsx";
import { BikeAttributePanel, useBikeAttributes } from "../components/BikeAttributes.jsx";
import BikeSpecifications from "../components/BikeSpecifications.jsx";
import AxsShifting from "../components/AxsShifting.jsx";

const SORTS = [
  { value: "distance-desc", label: "Distance (high to low)" },
  { value: "distance-asc", label: "Distance (low to high)" },
  { value: "rides-desc", label: "Activities (high to low)" },
  { value: "rides-asc", label: "Activities (low to high)" },
  { value: "name-asc", label: "Name (A–Z)" },
  { value: "name-desc", label: "Name (Z–A)" }
];

const typeMetrics = units => [
  { value: "distance", label: units.metric ? "Kilometers" : "Miles" },
  { value: "elevation", label: "Elevation" },
  { value: "count", label: "Rides" },
  { value: "hours", label: "Hours" }
];
const typeMetricValue = (row, metric, units) => (
  metric === "distance" ? units.distance(row.distance)
    : metric === "elevation" ? units.elevation(row.elevation)
      : metric === "hours" ? row.hours
        : row.count
);

const plural = (n, w) => `${comma(n)} ${w}${n === 1 ? "" : "s"}`;
function GarageAnalytics({ activities, selectedType, onSelectType }) {
  const units = useUnits();
  const TYPE_METRICS = typeMetrics(units);
  const rides = useMemo(() => activities.filter(a => a.sport_type === "Ride"), [activities]);
  const bikeTypes = useMemo(() => buildBikeTypeStats(rides, units), [rides, units]);
  const unmapped = useMemo(() => buildUnmappedBikes(rides), [rides]);
  const [typeMetric, setTypeMetric] = usePersistentState("bikeTypeMetric", "distance");
  const typeMax = Math.max(0, ...bikeTypes.map(row => typeMetricValue(row, typeMetric, units)));

  if (!rides.length) return null;
  return (
    <>
      <Card title="Bike type comparison" right={<Segmented label="Bar metric" value={typeMetric} options={TYPE_METRICS} onChange={setTypeMetric} />}>
        <p className="hint">Select a type to filter the All bikes summary.</p>
        {bikeTypes.length ? (
          <div className="table-wrap">
            <table className="data type-table">
              <caption className="sr-only">Ride totals by bike type</caption>
              <thead><tr>
                <th scope="col">Type</th><th scope="col" className="r">Rides</th><th scope="col" className="r">{units.metric ? "Kilometers" : "Miles"}</th>
                <th scope="col" className="r">Elevation ({units.elevUnit})</th><th scope="col" className="r">Avg ride ({units.distUnit})</th>
                <th scope="col" className="r">{units.elevUnit} / {units.distUnit}</th><th scope="col" className="r">Avg {units.speedUnit}</th>
                <th scope="col">{TYPE_METRICS.find(o => o.value === typeMetric).label}</th>
              </tr></thead>
              <tbody>{bikeTypes.map(row => {
                const value = typeMetricValue(row, typeMetric, units);
                return (
                  <tr key={row.type}>
                    <th scope="row" style={{ position: "static" }}><button type="button" className="cell-link" aria-pressed={selectedType === row.type} onClick={() => onSelectType(selectedType === row.type ? null : row.type)}>{row.type}</button></th>
                    <td className="r num">{comma(row.count)}</td>
                    <td className="r num">{comma(units.distance(row.distance).toFixed(1))}</td>
                    <td className="r num">{comma(units.elevation(row.elevation).toFixed(0))}</td>
                    <td className="r num">{row.avgRide.toFixed(1)}</td>
                    <td className="r num">{row.elevationPerDistance.toFixed(0)}</td>
                    <td className="r num">{row.avgSpeed > 0 ? row.avgSpeed.toFixed(1) : "—"}</td>
                    <td className="bar-cell">
                      <div className="bar-track" role="img" aria-label={`${row.type}: ${comma(value.toFixed(typeMetric === "count" ? 0 : 1))} ${TYPE_METRICS.find(o => o.value === typeMetric).label.toLowerCase()}`}>
                        <div className="bar-fill" style={{ width: `${typeMax ? (value / typeMax) * 100 : 0}%` }} />
                      </div>
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        ) : <p className="muted">No bike type data for the current filters.</p>}
        {unmapped.length > 0 && (
          <p className="hint">
            {plural(unmapped.length, "bike")} {unmapped.length === 1 ? "has" : "have"} no type. Add {unmapped.length === 1 ? "it" : "them"} to bike_types in config.local.js (then restart the server):{" "}
            {unmapped.map(b => `${b.gear_id}${b.name && b.name !== b.gear_id ? ` (${b.name})` : ""}`).join(", ")}
          </p>
        )}
      </Card>

    </>
  );
}

function useBikes() {
  const { filtered } = useAppData();
  const [pinned, setPinned] = usePersistentState("pinnedBikes", []);
  const [selected, setSelected] = usePersistentState("compareBikes", []);
  const [manualRetired, setManualRetired] = usePersistentState("retiredBikes", []);
  const details = filtered.gearDetails || {};
  // Strava gear details carry a boolean `retired`; only fall back to a manual toggle if no bike has that field.
  const hasRetiredField = Object.values(details).some(d => typeof d?.retired === "boolean");
  const rows = useMemo(() => {
    const activityTypes = new Map(filtered.activities.filter(a => a.gear_id).map(a => [a.gear_id, a.bike_type || "unknown"]));
    return Object.keys(filtered.bikeYearStats || {}).map(gid => ({
      gid,
      name: details[gid]?.name || gid,
      type: details[gid]?.bike_type || activityTypes.get(gid) || "unknown",
      isRetired: hasRetiredField ? details[gid]?.retired === true : manualRetired.includes(gid),
      total: filtered.gearTotals[gid],
      bikeYearStats: filtered.bikeYearStats[gid],
      years: Object.keys(filtered.bikeYearStats[gid]).sort((a, b) => b - a),
      isPinned: pinned.includes(gid)
    })).filter(r => r.total);
  }, [filtered, pinned, details, hasRetiredField, manualRetired]);
  const toggle = (list, set) => id => set(list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
  return { rows, canToggleRetired: !hasRetiredField, toggleRetired: toggle(manualRetired, setManualRetired), pinned, togglePin: toggle(pinned, setPinned), selected, toggleSelected: toggle(selected, setSelected), setSelected };
}

export function BikeStats({ total, gid, name, showLongestRide = false }) {
  const units = useUnits();
  const speed = formatSpeed(total.avg_speed_mph, "Ride", units);
  return (
    <div className="metrics num">
      <span>{units.fmtDistance(total.distance)}</span>
      <span>{units.fmtElevation(total.elevation)}</span>
      <span>
        <a href={`#/activities?bike=${encodeURIComponent(gid)}`} aria-label={`View ${plural(total.count, "activity").replace("activitys", "activities")} for ${name}`}>
          {plural(total.count, "activity").replace("activitys", "activities")}
        </a>
      </span>
      <span>{formatDuration(total.moving_time)}</span>
      <span>{plural(total.pr_count || 0, "PR")}</span>
      {speed && <span>{speed}</span>}
      {showLongestRide && <span>Longest ride: {total.longest_ride > 0
        ? total.longest_ride_activity_id != null && total.longest_ride_activity_id !== ""
          ? <a href={buildHref("/activities", { id: total.longest_ride_activity_id })} aria-label={`View longest ride for ${name}`}>{units.fmtDistance(total.longest_ride)}</a>
          : units.fmtDistance(total.longest_ride)
        : "—"}</span>}
    </div>
  );
}

function Thumb({ gid, alt }) {
  const { getCoverPhoto } = useAppData();
  const { url, focus } = getCoverPhoto(gid);
  return (
    <div className="bike-thumb">
      {url ? <img src={url} alt={alt} loading="lazy" style={{ objectPosition: focusPosition(focus) }} /> : <Icon name="bike" size={40} className="" />}
    </div>
  );
}

function PrSegmentsDrawer({ bike, onClose }) {
  const { raw, filtered } = useAppData();
  const categories = useMemo(() => segmentClimbCategories(raw?.segmentData), [raw?.segmentData]);
  const segments = useMemo(
    () => buildBikePrSegments(raw?.segmentData, filtered.activities, bike.gid),
    [raw, filtered.activities, bike.gid]
  );
  const total = segments.reduce((n, r) => n + r.count, 0);
  return (
    <Drawer title={`PR segments: ${bike.name}`} onClose={onClose} wide>
      {segments.length ? (
        <div className="table-wrap">
          <table className="data">
            <caption className="sr-only">Segments where {bike.name} has a PR</caption>
            <thead><tr>
              <th scope="col">Segment</th><th scope="col" className="c">Climb category</th><th scope="col" className="r">PR efforts</th><th scope="col" className="r">Best time</th>
              <th scope="col">Latest PR</th><th scope="col">Activity</th>
            </tr></thead>
            <tbody>{segments.map(r => (
              <tr key={r.segmentId}>
                <td className="wrap"><a href={getStravaSegmentUrl(r.segmentId)} target="_blank" rel="noopener noreferrer">{r.name}</a></td>
                <td className="c">{formatClimbCategory(categories.get(r.segmentId), "")}</td>
                <td className="r num">{comma(r.count)}</td>
                <td className="r num">{r.bestTime ? formatHms(r.bestTime) : "—"}</td>
                <td>{formatDate(r.latestDate)}</td>
                <td className="wrap"><ActivityLink activity={r.latestActivity} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="muted">No PR segment efforts are cached for this bike with the current filters.</p>}
      <p className="hint">
        {comma(segments.length)} segments, {comma(total)} PR efforts (rank 1), following the global filters.
        {" "}<a href={`#/activities?bike=${encodeURIComponent(bike.gid)}`} onClick={onClose}>View this bike’s activities</a>
      </p>
    </Drawer>
  );
}

export function BikeSummary({ bikes, selectedType, onSelectType }) {
  const units = useUnits();
  const [sort, setSort] = useState({ key: "distance", dir: "desc" });
  const [retiredOpen, setRetiredOpen] = usePersistentState("bikeSummaryRetiredOpen", false);
  const [combined, setCombined] = usePersistentState("bikeSummaryCombined", false);
  const [prBike, setPrBike] = useState(null);
  const selectedRows = useMemo(() => bikes.rows.filter(r => selectedType == null || r.type === selectedType), [bikes.rows, selectedType]);
  const { rows, total } = useMemo(() => buildBikeSummaryRows(
    Object.fromEntries(selectedRows.map(r => [r.gid, r.total])),
    Object.fromEntries(selectedRows.map(r => [r.gid, { name: r.name }])),
    gid => selectedRows.find(r => r.gid === gid)?.isRetired,
    units
  ), [selectedRows, units]);
  const f1 = n => comma(n.toFixed(1));
  const f0 = n => comma(n.toFixed(0));
  const speed = n => (n > 0 ? n.toFixed(1) : "-"); // avgSpeed is already in the display unit
  const columns = [
    { key: "name", label: "Name", render: r => r.name },
    ...(combined ? [{ key: "retired", label: "Status", render: r => r.gid ? (r.retired ? "Retired" : "Active") : "" }] : []),
    { key: "count", label: "Count", align: "r", render: r => r.gid
      ? <a href={`#/activities?bike=${encodeURIComponent(r.gid)}`} aria-label={`View ${comma(r.count)} activities for ${r.name}`}>{comma(r.count)}</a>
      : comma(r.count) },
    { key: "distance", label: `Total distance (${units.distUnit})`, align: "r", render: r => f1(r.distance) },
    { key: "avgDistance", label: `Avg distance (${units.distUnit})`, align: "r", render: r => f1(r.avgDistance) },
    { key: "elevation", label: `Total elevation (${units.elevUnit})`, align: "r", render: r => f0(r.elevation) },
    { key: "avgElevation", label: `Avg elevation (${units.elevUnit})`, align: "r", render: r => f0(r.avgElevation) },
    { key: "time", label: "Total time", align: "r", render: r => formatHms(r.time) },
    { key: "avgTime", label: "Avg time", align: "r", render: r => formatHms(r.avgTime) },
    { key: "avgSpeed", label: `Avg speed (${units.speedUnit})`, align: "r", render: r => speed(r.avgSpeed) },
    // PR counts open the list of PR segments for that bike (segmentData joined with the bike's activities).
    { key: "prs", label: "PRs", align: "r", render: r => r.gid && r.prs > 0
      ? <button type="button" className="cell-link" aria-haspopup="dialog" aria-label={`Show ${comma(r.prs)} PR segments for ${r.name}`} onClick={() => setPrBike(r)}>{comma(r.prs)}</button>
      : comma(r.prs) }
  ];
  const active = rows.filter(r => !r.retired);
  const retired = rows.filter(r => r.retired);
  const tableProps = { columns, rowKey: r => r.gid || "total", sort, onSortChange: setSort };
  return (
    <Card title="All bikes" right={<Segmented label="Bike summary layout" value={combined ? "combined" : "split"} options={[{ value: "split", label: "Separate" }, { value: "combined", label: "Combined" }]} onChange={value => setCombined(value === "combined")} />}>
      {selectedType != null && <p>Type: <strong>{selectedType}</strong>{" "}<button type="button" className="cell-link" onClick={() => onSelectType(null)}>Show all bikes</button></p>}
      {!rows.length ? <p className="muted">No bikes match this type.</p> : combined ? (
        <DataTable {...tableProps} rows={rows} caption="All bikes summary" pinnedRows={[{ ...total, name: `Total (${rows.length} bikes)` }]} />
      ) : (
        <>
          <h3 className="subhead">Active bikes ({active.length})</h3>
          <DataTable {...tableProps} rows={active} caption="Active bikes summary" empty="No active bikes."
            pinnedRows={[{ ...total, name: `Total (${rows.length} bikes)` }]} />
          {retired.length > 0 && (
            <>
              <h3 className="subhead">
                <button type="button" className="cell-link" aria-expanded={retiredOpen} aria-controls="all-bikes-retired" onClick={() => setRetiredOpen(o => !o)}>
                  {retiredOpen ? "▾" : "▸"} Retired bikes ({retired.length})
                </button>
              </h3>
              {retiredOpen && <div id="all-bikes-retired"><DataTable {...tableProps} rows={retired} caption="Retired bikes summary" /></div>}
            </>
          )}
        </>
      )}
      {prBike && <PrSegmentsDrawer bike={prBike} onClose={() => setPrBike(null)} />}
    </Card>
  );
}

function GarageList({ bikes, activities }) {
  const { raw, gearName } = useAppData();
  const units = useUnits();
  const [search, setSearch] = usePersistentState("bikeSearch", "");
  const [sort, setSort] = usePersistentState("bikeSort", "distance-desc");
  const [selectedType, setSelectedType] = useState(null);
  const [specificationsOpen, setSpecificationsOpen] = useState(false);

  const [retiredOpen, setRetiredOpen] = useState(true);

  const rows = useMemo(() => {
    const q = search.toLowerCase().trim();
    const [field, direction] = sort.split("-");
    const dir = direction === "asc" ? 1 : -1;
    return bikes.rows.filter(r => r.name.toLowerCase().includes(q)).sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (field === "name") return a.name.localeCompare(b.name) * dir;
      if (field === "rides") return (a.total.count - b.total.count) * dir;
      return (a.total.distance - b.total.distance) * dir;
    });
  }, [bikes.rows, search, sort]);

  const current = rows.filter(r => !r.isRetired);
  const retired = rows.filter(r => r.isRetired);

  const renderCard = r => (
    <Card key={r.gid} className="bike-card">
      <button type="button" style={{ all: "unset", cursor: "pointer", display: "block" }} onClick={() => navigate(`/garage/${r.gid}`)} aria-label={`Open ${r.name}`}>
        <Thumb gid={r.gid} alt="" />
      </button>
      <a className="bike-title" href={`#/garage/${encodeURIComponent(r.gid)}`}>{r.name}</a>
      <BikeStats total={r.total} gid={r.gid} name={r.name} showLongestRide />
      <div className="card-actions">
        <label className="check"><input type="checkbox" checked={bikes.selected.includes(r.gid)} onChange={() => bikes.toggleSelected(r.gid)} /> Compare</label>
        <button type="button" className="btn sm" aria-pressed={r.isPinned} onClick={() => bikes.togglePin(r.gid)}>{r.isPinned ? "Pinned" : "Pin"}</button>
        {bikes.canToggleRetired && (
          <button type="button" className="btn sm" onClick={() => bikes.toggleRetired(r.gid)}>{r.isRetired ? "Unretire" : "Retire"}</button>
        )}
      </div>
    </Card>
  );

  const selectedCount = bikes.selected.filter(id => bikes.rows.some(r => r.gid === id)).length;

  return (
    <div className="content">
      <PageHead title="Garage"
        right={selectedCount
          ? <a className="btn" href="#/garage/compare">Compare bikes ({selectedCount})</a>
          : <button type="button" className="btn" disabled>Compare bikes (0)</button>}>
        Pick a bike for its yearly history and photos, or tick “Compare” on several bikes.
      </PageHead>
      <GarageAnalytics activities={activities} selectedType={selectedType} onSelectType={setSelectedType} />
      <BikeSummary bikes={bikes} selectedType={selectedType} onSelectType={setSelectedType} />
      <CollapsibleGaragePanel title="Bike milestone race">
        <BikeMilestones key={units.system} activities={raw.activities} gearName={gearName} embedded />
      </CollapsibleGaragePanel>
      <CollapsibleGaragePanel title="Bikes through time">
        <BikeTimeline activities={activities} bikes={bikes.rows} embedded />
      </CollapsibleGaragePanel>
      <CollapsibleGaragePanel title="AXS shifting">
        <AxsShifting activities={activities} />
      </CollapsibleGaragePanel>
      <div className="toolbar">
        <input type="search" placeholder="Search bikes…" aria-label="Search bikes" value={search} onChange={e => setSearch(e.target.value)} />
        <label className="toolbar">Sort
          <select value={sort} onChange={e => setSort(e.target.value)}>
            {SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
      </div>
      {bikes.rows.length > 0 && (
        <section className="garage-section" aria-labelledby="garage-current">
          <div className="garage-current-heading">
            <h2 id="garage-current" className="garage-heading">Current ({current.length})</h2>
            <button type="button" className="btn sm" aria-expanded={specificationsOpen} aria-controls="bike-specifications" onClick={() => setSpecificationsOpen(open => !open)}>{specificationsOpen ? "Hide bike specifications" : "Show bike specifications"}</button>
          </div>
          {specificationsOpen && <BikeSpecifications bikes={bikes.rows} />}
          <div className="grid garage-grid">{current.map(renderCard)}</div>
        </section>
      )}
      {!rows.length ? <Empty>No bikes match the current filters.</Empty> : (
        <>
          {retired.length > 0 && (
            <section className="garage-section" aria-labelledby="garage-retired">
              <h2 id="garage-retired" className="garage-heading">
                <button type="button" className="cell-link" aria-expanded={retiredOpen} aria-controls="garage-retired-grid" onClick={() => setRetiredOpen(o => !o)}>
                  {retiredOpen ? "▾" : "▸"} Retired ({retired.length})
                </button>
              </h2>
              {retiredOpen && <div id="garage-retired-grid" className="grid garage-grid">{retired.map(renderCard)}</div>}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function CollapsibleGaragePanel({ title, children }) {
  const [open, setOpen] = useState(false);
  return <details className="card collapsible-garage-panel" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{title}</summary>
    {open && children}
  </details>;
}

function YearRow({ gid, year, y }) {
  const units = useUnits();
  const [open, setOpen] = useState(false);
  const weeks = useMemo(() => Object.entries(y.weeks || {}).map(([key, value]) => {
    const n = Number(key);
    const iso = !Number.isNaN(n) && n > 0 ? getMondayForIsoWeek(Number(year), n) : null;
    const label = value.week_start ? formatDate(value.week_start) : iso ? formatShortDate(iso) : value.label || key;
    const sortDate = value.week_start ? new Date(value.week_start).getTime() : iso ? iso.getTime() : n || 0;
    return { ...value, label, sortDate };
  }).sort((a, b) => b.sortDate - a.sortDate), [y, year]);
  const speed = formatSpeed(y.avg_speed_mph, "Ride", units);

  return (
    <>
      <tr>
        <td className="expand-cell expand-cell-leading">
          <button type="button" className="expand-btn" aria-expanded={open} aria-controls={`weeks-${gid}-${year}`}
            aria-label={`Show weekly breakdown for ${year}`} title={`Show weekly breakdown for ${year}`} onClick={() => setOpen(o => !o)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </td>
        <td>{year}</td>
        <td className="r num">{units.fmtDistance(y.distance)}</td>
        <td className="r num">{units.fmtElevation(y.elevation)}</td>
        <td className="r num">{comma(y.count)}</td>
        <td className="r num">{formatDuration(y.moving_time)}</td>
        <td className="r num">{comma(y.pr_count || 0)}</td>
        <td className="r num">{speed ? speed.replace("avg ", "") : "—"}</td>
      </tr>
      {open && (
        <tr id={`weeks-${gid}-${year}`}>
          <td colSpan={8}>
            <div className="week-list">
              {weeks.length ? weeks.map(w => (
                <div className="week-row num" key={w.sortDate + w.label}>
                  <span>{w.label}</span>
                  <span>{units.fmtDistance(w.distance)}</span>
                  <span>{units.fmtElevation(w.elevation)}</span>
                  <span>{comma(w.count)} act.</span>
                  <span>{formatDuration(w.moving_time)}</span>
                  {w.trend ? <span className={w.trend > 0 ? "positive" : "negative"}>{w.trend > 0 ? "▲" : "▼"} {Math.abs(w.trend * 100).toFixed(0)}%</span> : null}
                </div>
              )) : <span className="muted">No weekly data</span>}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function BikeDetail({ bike, bikes }) {
  const units = useUnits();
  const { insights, bikeImages, setBikeImages, bikePhotoPrefs, getCoverPhoto } = useAppData();
  const [galleryAt, setGalleryAt] = useState(null);
  const attributes = useBikeAttributes(bike.gid);
  const hasAxs = useAppData().raw?.axs?.bikes?.includes(bike.gid);
  const urls = bikeImages[bike.gid] || [];
  const cover = getCoverPhoto(bike.gid);
  const ins = insights.perBike[bike.gid] || {};
  const chart = [...bike.years].reverse().map(y => ({ label: y, value: units.distance(bike.bikeYearStats[y].distance) }));

  const onImagesChange = (gid, images) => setBikeImages(prev => {
    const next = { ...prev };
    if (images.length) next[gid] = images; else delete next[gid];
    return next;
  });

  const insightCards = [
    ["Biggest mileage week", ins.biggestMileageWeek ? units.fmtDistance(ins.biggestMileageWeek.distance) : "-", ins.biggestMileageWeek?.label],
    ["Biggest climbing week", ins.biggestClimbingWeek ? units.fmtElevation(ins.biggestClimbingWeek.elevation) : "-", ins.biggestClimbingWeek?.label],
    ["Most active week", ins.mostActiveWeek ? `${comma(ins.mostActiveWeek.count)} rides` : "-", ins.mostActiveWeek?.label],
    ["Share of ride mileage", `${((ins.distanceShare || 0) * 100).toFixed(1)}%`, units.metric ? "Of all Ride kilometers" : "Of all Ride miles"],
    ["Share of ride count", `${((ins.countShare || 0) * 100).toFixed(1)}%`, "Of all Ride activities"],
    ["First / last ride", formatDate(ins.firstRide), `${formatDate(ins.lastRide)} · ${formatDayDifference(ins.firstRide, ins.lastRide)}`]
  ];

  return (
    <div className="content">
      <a className="crumb" href="#/garage">← All bikes</a>
      <PageHead title={bike.name}
        right={(
          <div className="toolbar">
            <label className="check"><input type="checkbox" checked={bikes.selected.includes(bike.gid)} onChange={() => bikes.toggleSelected(bike.gid)} /> Compare</label>
            <button type="button" className="btn sm" aria-pressed={bike.isPinned} onClick={() => bikes.togglePin(bike.gid)}>{bike.isPinned ? "Pinned" : "Pin"}</button>
          </div>
        )} />
      <BikeStats total={bike.total} gid={bike.gid} name={bike.name} />

      <BikeAttributePanel title="Bike details" section="details" attributes={attributes} />

      <div className="grid three">
        {insightCards.map(([label, value, sub]) => (
          <Card key={label}>
            <div className="record-label">{label}</div>
            <div className="record-value num">{value}</div>
            {sub && <div className="record-sub">{sub}</div>}
          </Card>
        ))}
      </div>

      <div className="grid two">
        <Card title={`${units.metric ? "Kilometers" : "Miles"} per year`}>
          <div className="chart-box short" role="img" aria-label={`${units.metric ? "Kilometers" : "Miles"} per year for ${bike.name}`}>
            <ResponsiveContainer>
              <BarChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} width={48} tickFormatter={v => comma(Math.round(v))} />
                <Tooltip wrapperStyle={{ zIndex: 1000, pointerEvents: "none" }} allowEscapeViewBox={{ x: true, y: true }} content={<ChartTip format={v => units.fmtDistanceValue(v, 1)} />} cursor={{ fill: "var(--surface-hover)" }} />
                <Bar dataKey="value" name="Distance" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title={`Photos (${urls.length})`}
          right={<button type="button" className="btn sm primary" onClick={() => setGalleryAt(0)}>{urls.length ? "Open gallery" : "Add photos"}</button>}>
          {urls.length ? (
            <div className="photo-grid">
              {urls.slice(0, 6).map((u, i) => (
                <button key={u} type="button" aria-label={`Open photo ${i + 1} of ${urls.length}`} onClick={() => setGalleryAt(i)}><img src={u} alt="" loading="lazy" style={{ objectPosition: focusPosition(bikePhotoPrefs[bike.gid]?.focus?.[filenameOf(u)]) }} />{u === cover.url && urls.length > 1 && <span className="cover-badge">★ Cover</span>}</button>
              ))}
            </div>
          ) : <p className="muted">No photos yet.</p>}
        </Card>
      </div>

      <Card title="History by year">
        <div className="table-wrap">
          <table className="data">
            <caption className="sr-only">Yearly statistics for {bike.name}. Select a year to show its weekly breakdown.</caption>
            <thead><tr>
              <th scope="col" className="expand-cell expand-cell-leading"><span className="sr-only">Expand</span></th>
              <th scope="col">Year</th><th scope="col" className="r">Distance</th><th scope="col" className="r">Elevation</th>
              <th scope="col" className="r">Activities</th><th scope="col" className="r">Time</th><th scope="col" className="r">PRs</th><th scope="col" className="r">Avg speed</th>
            </tr></thead>
            <tbody>{bike.years.map(y => <YearRow key={y} gid={bike.gid} year={y} y={bike.bikeYearStats[y]} />)}</tbody>
          </table>
        </div>
      </Card>

      {hasAxs && (
        <CollapsibleGaragePanel title="AXS shifting">
          <AxsShifting gid={bike.gid} />
        </CollapsibleGaragePanel>
      )}

      <BikeAttributePanel title="Components" section="components" attributes={attributes} />
      <BikeAttributePanel title="Geometry" section="geometry" attributes={attributes} />

      {galleryAt !== null && (
        <PhotoGallery gid={bike.gid} name={bike.name} urls={urls} startIndex={galleryAt}
          onImagesChange={onImagesChange} onClose={() => setGalleryAt(null)} />
      )}
    </div>
  );
}

function Compare({ bikes }) {
  const units = useUnits();
  const picked = bikes.selected.map(id => bikes.rows.find(r => r.gid === id)).filter(Boolean);
  const metrics = [
    ["Distance", t => units.fmtDistance(t.distance)],
    ["Elevation", t => units.fmtElevation(t.elevation)],
    ["Activities", t => comma(t.count)],
    ["Time", t => formatDuration(t.moving_time || 0)],
    ["PRs", t => `${comma(t.pr_count || 0)} PRs`],
    ["Avg speed", t => (t.avg_speed_mph ? units.fmtSpeed(t.avg_speed_mph) : "—")]
  ];
  return (
    <div className="content">
      <a className="crumb" href="#/garage">← All bikes</a>
      <PageHead title="Compare bikes" right={picked.length ? <button type="button" className="btn" onClick={() => bikes.setSelected([])}>Clear comparison</button> : null}>
        Side-by-side totals for the current filters.
      </PageHead>
      {!picked.length ? <Empty>No bikes selected. Tick “Compare” on bike cards in the Garage.</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th scope="col">Metric</th>{picked.map(b => (
              <th scope="col" key={b.gid}><a href={`#/garage/${encodeURIComponent(b.gid)}`}>{b.name}</a>{" "}
                <button type="button" className="btn sm ghost" aria-label={`Remove ${b.name} from comparison`} onClick={() => bikes.toggleSelected(b.gid)}>✕</button></th>
            ))}</tr></thead>
            <tbody>{metrics.map(([label, fn]) => (
              <tr key={label}><th scope="row" style={{ position: "static" }}>{label}</th>{picked.map(b => <td key={b.gid} className="num">{fn(b.total)}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function Garage({ route }) {
  const bikes = useBikes();
  const { filtered } = useAppData();
  const sub = route.segments[1];
  if (sub === "compare") return <Compare bikes={bikes} />;
  if (sub) {
    const bike = bikes.rows.find(r => r.gid === sub);
    if (!bike) {
      return (
        <div className="content">
          <a className="crumb" href="#/garage">← All bikes</a>
          <Empty>That bike has no activities in the current filters.</Empty>
        </div>
      );
    }
    return <BikeDetail key={bike.gid} bike={bike} bikes={bikes} />;
  }
  return <GarageList bikes={bikes} activities={filtered.activities} />;
}
