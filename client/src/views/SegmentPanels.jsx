import { useMemo, useState } from "react";
import { useAppData } from "../context/AppData.jsx";
import { useUnits } from "../context/Units.jsx";
import { SEGMENT_RANKINGS_ENABLED } from "../lib/features.js";
import { buildSegmentDistanceHighlights, buildSegmentElevationHighlights, buildSegmentRankings, buildSegmentSummaryHighlights, minSegmentElevation } from "../lib/analytics.js";
import { comma, formatDate, getStravaSegmentUrl } from "../lib/format.js";
import { navigate } from "../lib/router.js";
import { ActivityLink, Card, DataTable } from "../components/ui.jsx";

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

export default function SegmentPanels({ tab }) {
  const { filtered, excludedSet, excludedSegments, excludeSegment, restoreSegment, minEfforts, setMinEfforts, raw, segmentRank } = useAppData();
  const units = useUnits();
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const match = (...parts) => !q || parts.some(p => String(p || "").toLowerCase().includes(q));

  const min = Math.max(1, Math.floor(Number(minEfforts) || 10));
  const summary = useMemo(() => buildSegmentSummaryHighlights(filtered, new Set()), [filtered]);
  const rankings = useMemo(() => (SEGMENT_RANKINGS_ENABLED ? buildSegmentRankings(filtered, raw?.segmentRanks) : null), [filtered, raw]);
  const hasRanks = SEGMENT_RANKINGS_ENABLED && Object.keys(raw?.segmentRanks || {}).length > 0;
  const distance = useMemo(() => buildSegmentDistanceHighlights(filtered, excludedSet, units), [filtered, excludedSet, units]);
  const elevation = useMemo(() => buildSegmentElevationHighlights(filtered, excludedSet, min, units), [filtered, excludedSet, min, units]);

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
  ].filter(Boolean);

  return (
    <>
      {tab !== "summary" && <div className="toolbar"><input type="search" placeholder="Search…" aria-label="Search this section" value={search} onChange={e => setSearch(e.target.value)} /></div>}
      {excludedSegments.length > 0 && tab !== "summary" && (
        <div className="notice">
          <span className="small muted">Excluded segments (click to restore): </span>
          <span className="chips" style={{ display: "inline-flex" }}>
            {excludedSegments.map(id => (
              <button key={id} type="button" className="chip removable" aria-label={`Restore segment ${id}`} onClick={() => restoreSegment(id)}>{id}</button>
            ))}
          </span>
        </div>
      )}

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
              { key: "activity", label: "Last activity", sortable: false, wrap: true, render: r => <ActivityLink activity={r.latestActivity} /> }
            ]} />
          {SEGMENT_RANKINGS_ENABLED && <SegmentRankings rankings={rankings} status={segmentRank} hasRanks={hasRanks} search="" />}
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
    </>
  );
}
