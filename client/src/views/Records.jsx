import { useMemo, useState } from "react";
import { useAppData } from "../context/AppData.jsx";
import {
  comma, formatDate, formatDuration, formatYearsBetween
} from "../lib/format.js";
import { useUnits } from "../context/Units.jsx";
import { dashboardLongestRides } from "../lib/dashboard.js";
import { ActivityLink, Card, Empty, PageHead, Segmented } from "../components/ui.jsx";
import LongestRidesList from "../components/LongestRidesList.jsx";

const RECORD_SECTIONS = [
  { id: "bikes", title: "Bikes" },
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
    bike("activities", "climbweek", "Biggest climbing week", h.biggestClimbingWeekBike, h.biggestClimbingWeekBike && units.fmtElevation(h.biggestClimbingWeekBike.elevation), h.biggestClimbingWeekBike?.label),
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
    const all = new Set([new Date().getFullYear()]);
    if (year !== "all") all.add(year);
    activities.forEach(a => {
      if (a.sport_type !== "Ride" || !a.start_date || !(Number(a.distance) > 0)) return;
      const value = new Date(a.start_date).getFullYear();
      if (Number.isFinite(value)) all.add(value);
    });
    return [...all].sort((a, b) => b - a);
  }, [activities, year]);
  const rides = useMemo(() => dashboardLongestRides(matching, year, mode), [matching, year, mode]);
  return <Card title="Longest rides" right={<div className="toolbar">
    <label>Year <select aria-label="Longest rides year" value={year} onChange={event => { setYear(event.target.value === "all" ? "all" : Number(event.target.value)); setMode("year"); }}>
      <option value="all">ALL</option>
      {years.map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>
    <Segmented label="Longest rides view" value={mode} onChange={setMode} options={[{ value: "year", label: `${year === "all" ? "ALL" : year} top 10` }, { value: "winners", label: "By year" }]} />
  </div>}>
    <p className="hint">Ride activities matching the global filters and section search. Select a year or ALL for the top 10, or see the longest ride in each year.</p>
    <LongestRidesList rides={rides} mode={mode} gearName={gearName} units={units} />
  </Card>;
}

export default function Records() {
  const { filtered, insights, gearName } = useAppData();
  const units = useUnits();
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const records = buildRecordCards(insights.highlights, gearName, units).filter(r => !q || [r.label, r.title, r.sub].some(p => String(p || "").toLowerCase().includes(q)));

  return <div className="content">
    <PageHead title="Records">Personal bests across the current filters.</PageHead>
    <div className="toolbar"><input type="search" placeholder="Search…" aria-label="Search this section" value={search} onChange={e => setSearch(e.target.value)} /></div>
    {records.length ? <RecordsOverview records={records} /> : <Empty>No records match.</Empty>}
    <RecordsLongestRides activities={filtered.activities} gearName={gearName} units={units} search={search} />
  </div>;
}
