import { useMemo, useState } from "react";
import { SEGMENT_RANKINGS_ENABLED } from "../lib/features.js";
import { useAppData } from "../context/AppData.jsx";
import {
  buildSegmentDistanceHighlights, buildSegmentElevationHighlights, buildSegmentRankings, buildSegmentSummaryHighlights, minSegmentElevation
} from "../lib/analytics.js";
import {
  comma, formatDate, formatDuration, formatYearsBetween, getStravaSegmentUrl
} from "../lib/format.js";
import { useUnits } from "../context/Units.jsx";
import { navigate } from "../lib/router.js";
import { dashboardLongestRides } from "../lib/dashboard.js";
import { ActivityLink, Card, DataTable, Empty, PageHead, Segmented } from "../components/ui.jsx";
import LongestRidesList from "../components/LongestRidesList.jsx";

const TABS = [
  { id: "records", label: "Records" },
  { id: "summary", label: "Segment summary" },
  { id: "distance", label: "By distance" },
  { id: "elevation", label: "By elevation" }
];

const RECORD_SECTIONS = [
  { id: "bikes", title: "Bikes" },
  { id: "weeks", title: "Biggest weeks" },
  { id: "activities", title: "Activities" }
];

function buildRecordCards(h, gearName, units) {
  const bike = (group, key, label, b, value, sub = "", hero = false) => ({ group, key, label, hero, bike: b, title: b ? b.name : "-", value: value || "-", sub });
  const act = (key, label, a, value, hero = false) => ({ group: "activities", key, label, hero, activity: a, title: a ? (a.name || a.sport_type || "Activity") : "-", value: value || "-", sub: a ? `${formatDate(a.start_date)} • ${gearName(a.gear_id)}` : "" });
  return [
    bike("bikes", "miles", "Most-used bike by distance", h.mostUsedByMiles, h.mostUsedByMiles && units.fmtDistance(h.mostUsedByMiles.distance), "", true),
    bike("bikes", "count", "Most-used bike by count", h.mostUsedByCount, h.mostUsedByCount && `${comma(h.mostUsedByCount.count)} activities`),
    bike("bikes", "time", "Most total activity time", h.mostTotalTimeBike, h.mostTotalTimeBike && formatDuration(h.mostTotalTimeBike.moving_time)),
    bike("bikes", "fastest", "Fastest bike", h.fastestBike, h.fastestBike && `${units.fmtSpeed(h.fastestBike.avg_speed_mph)} avg`),
    bike("bikes", "climbing", "Best climbing bike", h.climbingBike, h.climbingBike && `${units.fmtElevation(h.climbingBike.avg_elevation_per_ride)}/ride`),
    bike("bikes", "avgride", "Longest average ride bike", h.longestAverageRideBike, h.longestAverageRideBike && `${units.fmtDistance(h.longestAverageRideBike.avg_distance_per_ride)}/ride`),
    bike("bikes", "recent", "Most recent bike", h.mostRecentBike, h.mostRecentBike && formatDate(h.mostRecentBike.lastRide)),
    bike("bikes", "longestused", "Longest-used bike", h.longestUsedBike, h.longestUsedBike && formatYearsBetween(h.longestUsedBike.firstRide, h.longestUsedBike.lastRide),
      h.longestUsedBike ? `${formatDate(h.longestUsedBike.firstRide)} – ${formatDate(h.longestUsedBike.lastRide)}` : ""),
    bike("weeks", "mileweek", "Biggest mileage week", h.biggestMileageWeekBike, h.biggestMileageWeekBike && units.fmtDistance(h.biggestMileageWeekBike.distance), h.biggestMileageWeekBike?.label, true),
    bike("weeks", "climbweek", "Biggest climbing week", h.biggestClimbingWeekBike, h.biggestClimbingWeekBike && units.fmtElevation(h.biggestClimbingWeekBike.elevation), h.biggestClimbingWeekBike?.label),
    act("longest", "Longest single activity", h.longestActivity, h.longestActivity && units.fmtDistance(h.longestActivity.distance || 0), true),
    act("elevation", "Most elevation in a single activity", h.highestElevationActivity, h.highestElevationActivity && units.fmtElevation(h.highestElevationActivity.total_elevation_gain || 0)),
    act("time", "Longest activity time", h.longestMovingTimeActivity, h.longestMovingTimeActivity && formatDuration(h.longestMovingTimeActivity.moving_time || 0)),
    act("speed", "Fastest ride by avg speed", h.fastestRide, h.fastestRide && units.fmtSpeed(h.fastestRide.avg_speed_mph)),
    act("steepest", "Steepest ride", h.steepestRide, h.steepestRide && units.fmtElevPerDist(h.steepestRide.elevation_per_mile))
  ];
}

function RecordTile({ r, hero = false }) {
  return (
    <article className={`record-tile${hero ? " hero" : ""}`} aria-label={r.label}>
      <div className="record-label">{r.label}</div>
      <div className="record-value num">{r.value}</div>
      <div className="record-title">
        {r.activity ? <ActivityLink activity={r.activity} />
          : r.bike?.gid ? <a href={`#/activities?bike=${encodeURIComponent(r.bike.gid)}`}>{r.title}</a>
          : r.title}
      </div>
      {r.sub && <div className="record-sub">{r.sub}</div>}
    </article>
  );
}

function RecordsOverview({ records }) {
  const hero = records.filter(r => r.hero);
  return (
    <>
      {hero.length > 0 && (
        <div className="record-hero-grid" role="group" aria-label="Headline records">
          {hero.map(r => <RecordTile key={r.group + r.key} r={r} hero />)}
        </div>
      )}
      {RECORD_SECTIONS.map(sec => {
        const tiles = records.filter(r => r.group === sec.id && !r.hero);
        if (!tiles.length) return null;
        return (
          <section key={sec.id} className="record-section" aria-labelledby={`records-${sec.id}`}>
            <h2 id={`records-${sec.id}`} className="record-section-title">{sec.title}</h2>
            <div className="record-grid">
              {tiles.map(r => <RecordTile key={r.group + r.key} r={r} />)}
            </div>
          </section>
        );
      })}
    </>
  );
}

export function RecordsLongestRides({ activities, gearName, units, search }) {
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [mode, setMode] = useState("year");
  const matching = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? activities.filter(a => [a.name, a.sport_type, gearName(a.gear_id), formatDate(a.start_date)].some(value => String(value || "").toLowerCase().includes(query))) : activities;
  }, [activities, search, gearName]);
  const years = useMemo(() => {
    const all = new Set([year]);
    activities.forEach(a => {
      if (a.sport_type !== "Ride" || !a.start_date || !(Number(a.distance) > 0)) return;
      const value = new Date(a.start_date).getFullYear();
      if (Number.isFinite(value)) all.add(value);
    });
    return [...all].sort((a, b) => b - a);
  }, [activities, year]);
  const rides = useMemo(() => dashboardLongestRides(matching, year, mode), [matching, year, mode]);
  return <Card title="Longest rides" right={<div className="toolbar">
    <label>Year <select aria-label="Longest rides year" value={year} onChange={event => { setYear(Number(event.target.value)); setMode("year"); }}>
      {years.map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>
    <Segmented label="Longest rides view" value={mode} onChange={setMode} options={[{ value: "year", label: `${year} top 10` }, { value: "winners", label: "By year" }]} />
  </div>}>
    <p className="hint">Ride activities matching the global filters and section search. Select a year for its top 10, or see the longest ride in each year.</p>
    <LongestRidesList rides={rides} mode={mode} gearName={gearName} units={units} />
  </Card>;
}

function SegmentLink({ row }) {
  return <a href={getStravaSegmentUrl(row.segmentId)} target="_blank" rel="noopener noreferrer">{row.segmentName}</a>;
}

const RANK_TIERS = [
  { key: "kom", label: "KOMs" },
  { key: "second", label: "2nd places" },
  { key: "third", label: "3rd places" }
];

function SegmentRankings({ rankings, status, hasRanks, search }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = key => setOpen(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const q = search.trim().toLowerCase();
  const columns = [
    { key: "segmentName", label: "Segment", wrap: true, render: r => <SegmentLink row={r} /> },
    { key: "attempts", label: "Efforts", align: "r", render: r => comma(r.attempts) },
    { key: "lastRidden", label: "Last ridden", value: r => new Date(r.lastRidden).getTime(), render: r => formatDate(r.lastRidden) }
  ];
  const checked = status?.checked ?? 0;
  const total = status?.totalCandidates ?? 0;

  return (
    <Card title="Segment rankings">
      {status?.lastError && <div className="notice error" role="alert">{status.lastError}</div>}
      {!hasRanks ? (
        <div className="notice" role="status">
          Segment rankings have not been fetched. Open Data &amp; Admin to run the leaderboard backfill.{" "}
          <button type="button" className="cell-link" onClick={() => navigate("/admin")}>Open Data &amp; Admin</button>
          {status?.message && status.message !== "Idle" && <div className="small muted">Status: {status.message}</div>}
        </div>
      ) : (
        <>
          {total > checked && (
            <div className="notice" role="status" style={{ marginBottom: 12 }}>
              {comma(checked)} of {comma(total)} candidate segments checked. Rankings are incomplete until the leaderboard backfill finishes.{" "}
              <button type="button" className="cell-link" onClick={() => navigate("/admin")}>Open Data &amp; Admin</button>
            </div>
          )}
          {RANK_TIERS.map(({ key, label }) => {
            const rows = rankings[key].filter(r => !q || r.segmentName.toLowerCase().includes(q));
            const isOpen = open.has(key);
            const panelId = `segment-rank-${key}`;
            return (
              <div key={key} className="rank-tier">
                <button type="button" className="btn" aria-expanded={isOpen} aria-controls={panelId} onClick={() => toggle(key)}>
                  {isOpen ? "▾" : "▸"} {label} <span className="num">({comma(rows.length)})</span>
                </button>
                {isOpen && (
                  <div id={panelId} style={{ marginTop: 8, marginBottom: 12 }}>
                    <DataTable rows={rows} rowKey={r => r.segmentId} columns={columns} caption={label} empty={`No ${label.toLowerCase()} in the current view.`} />
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
      <p className="hint">Current all-time leaderboard rank. A segment counts only in its highest tier. Excluded segments are not applied here; efforts and last ridden follow the global filters.</p>
    </Card>
  );
}

export default function Records() {
  const { filtered, insights, gearName, excludedSet, excludedSegments, excludeSegment, restoreSegment, minEfforts, setMinEfforts, raw, segmentRank } = useAppData();
  const units = useUnits();
  const [tab, setTab] = useState("records");
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const match = (...parts) => !q || parts.some(p => String(p || "").toLowerCase().includes(q));

  const min = Math.max(1, Math.floor(Number(minEfforts) || 10));
  const summary = useMemo(() => buildSegmentSummaryHighlights(filtered, excludedSet), [filtered, excludedSet]);
  const rankings = useMemo(() => (SEGMENT_RANKINGS_ENABLED ? buildSegmentRankings(filtered, raw?.segmentRanks) : null), [filtered, raw]);
  const hasRanks = SEGMENT_RANKINGS_ENABLED && Object.keys(raw?.segmentRanks || {}).length > 0;
  const distance = useMemo(() => buildSegmentDistanceHighlights(filtered, excludedSet, units), [filtered, excludedSet, units]);
  const elevation = useMemo(() => buildSegmentElevationHighlights(filtered, excludedSet, min, units), [filtered, excludedSet, min, units]);

  const records = buildRecordCards(insights.highlights, gearName, units).filter(r => match(r.label, r.title, r.sub));

  const segmentColumns = (extra = []) => [
    { key: "label", label: "Bucket" },
    { key: "segmentName", label: "Segment", wrap: true, render: r => <SegmentLink row={r} /> },
    ...extra,
    { key: "attempts", label: "Efforts", align: "r", render: r => comma(r.attempts) },
    { key: "prCount", label: "PRs", align: "r", render: r => comma(r.prCount || 0) },
    { key: "lastRidden", label: "Last ridden", value: r => new Date(r.lastRidden).getTime(), render: r => formatDate(r.lastRidden) },
    { key: "activity", label: "Last activity", sortable: false, wrap: true, render: r => r.latestActivity && <ActivityLink activity={r.latestActivity} /> },
    { key: "x", label: "", sortable: false, render: r => <button type="button" className="btn sm" onClick={() => excludeSegment(r.segmentId)}>Exclude</button> }
  ];
  const distanceColumns = segmentColumns([
    { key: "distance", label: "Length", align: "r", render: r => units.fmtDistanceValue(r.distance, 1) },
    { key: "elevation", label: "Gain", align: "r", render: r => units.fmtElevationValue(Math.round(r.elevation), 0) }
  ]);
  const elevationColumns = segmentColumns([
    { key: "elevation", label: "Gain", align: "r", render: r => units.fmtElevationValue(Math.round(r.elevation), 0) },
    { key: "distance", label: "Length", align: "r", render: r => units.fmtDistanceValue(r.distance, 1) }
  ]);

  const rowsOf = items => items.filter(i => !i.empty && match(i.segmentName, i.label));
  const emptyBuckets = items => items.filter(i => i.empty);

  const summaryRows = [
    summary.mostAttempted && { label: "Most attempted", ...summary.mostAttempted },
    summary.mostPrs && { label: "Most PRs", ...summary.mostPrs }
  ].filter(Boolean).filter(r => match(r.segmentName, r.label));

  return (
    <div className="content">
      <PageHead title="Records & Segments">
        Personal bests across the current filters, and the segments you ride most.
      </PageHead>

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="Records sections" style={{ flex: 1 }}>
          {TABS.map(t => (
            <button key={t.id} type="button" role="tab" className="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </div>
        <input type="search" placeholder="Search…" aria-label="Search this section" value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      {excludedSegments.length > 0 && tab !== "records" && (
        <div className="notice">
          <span className="small muted">Excluded segments (click to restore): </span>
          <span className="chips" style={{ display: "inline-flex" }}>
            {excludedSegments.map(id => (
              <button key={id} type="button" className="chip removable" aria-label={`Restore segment ${id}`} onClick={() => restoreSegment(id)}>{id}</button>
            ))}
          </span>
        </div>
      )}

      {tab === "records" && <>
        <RecordsLongestRides activities={filtered.activities} gearName={gearName} units={units} search={search} />
        {(
        records.length ? (
          <RecordsOverview records={records} />
        ) : <Empty>No records match.</Empty>
        )}
      </>}

      {tab === "summary" && (
        <>
          <div className="grid kpis">
            <Card><div className="kpi-label">Tracked segments</div><div className="kpi-value num">{comma(summary.totalSegments)}</div></Card>
            <Card><div className="kpi-label">Efforts</div><div className="kpi-value num">{comma(summary.totalEfforts)}</div></Card>
            <Card><div className="kpi-label">PRs</div><div className="kpi-value num">{comma(summary.totalPrs)}</div><div className="kpi-sub">across current filtered activities</div></Card>
          </div>
          <DataTable rows={summaryRows} rowKey={r => r.label} empty="No segment data available in the current view."
            columns={[
              { key: "label", label: "Highlight" },
              { key: "segmentName", label: "Segment", wrap: true, render: r => <SegmentLink row={r} /> },
              { key: "attempts", label: "Efforts", align: "r", render: r => comma(r.attempts) },
              { key: "prCount", label: "PRs", align: "r", render: r => comma(r.prCount) },
              { key: "lastRidden", label: "Last ridden", value: r => new Date(r.lastRidden).getTime(), render: r => formatDate(r.lastRidden) },
              { key: "activity", label: "Last activity", sortable: false, wrap: true, render: r => <ActivityLink activity={r.latestActivity} /> },
              { key: "x", label: "", sortable: false, render: r => <button type="button" className="btn sm" onClick={() => excludeSegment(r.segmentId)}>Exclude</button> }
            ]} />
          {SEGMENT_RANKINGS_ENABLED && <SegmentRankings rankings={rankings} status={segmentRank} hasRanks={hasRanks} search={search} />}
        </>
      )}

      {tab === "distance" && (
        <>
          <DataTable rows={rowsOf(distance)} rowKey={r => r.label} columns={distanceColumns} empty="No qualifying segments match." />
          {emptyBuckets(distance).length > 0 && <p className="hint">No qualifying segments in: {emptyBuckets(distance).map(b => b.label).join(", ")}.</p>}
        </>
      )}

      {tab === "elevation" && (
        <>
          <div className="toolbar">
            <label className="toolbar">Minimum efforts
              <input type="number" min="1" step="1" value={minEfforts} style={{ width: 80 }}
                onChange={e => setMinEfforts(e.target.value === "" ? "" : Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                onBlur={() => setMinEfforts(min)} />
            </label>
            <span className="muted small" aria-live="polite">
              Most-ridden climbs of {comma(minSegmentElevation(units))} {units.elevUnit}+ per elevation bucket. {comma(elevation.belowMinimum)} segment{elevation.belowMinimum === 1 ? " is" : "s are"} hidden for having fewer than {comma(min)} efforts.
            </span>
          </div>
          <DataTable rows={rowsOf(elevation.items)} rowKey={r => r.label} columns={elevationColumns} empty="No segments meet the minimum effort count." />
          {emptyBuckets(elevation.items).length > 0 && <p className="hint">No segment meets the {comma(min)}-effort minimum in: {emptyBuckets(elevation.items).map(b => b.label).join(", ")}.</p>}
        </>
      )}
    </div>
  );
}
