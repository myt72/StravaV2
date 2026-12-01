import { getDateKey, getWeekNumber, getWeekStartMonday } from "./format.js";

export function filterDashboardActivities(activities, filters, units) {
  const minDistance = filters.minDistance === "" ? null : Number(filters.minDistance);
  const maxDistance = filters.maxDistance === "" ? null : Number(filters.maxDistance);
  const minElevation = filters.minElevation === "" ? null : Number(filters.minElevation);
  const maxElevation = filters.maxElevation === "" ? null : Number(filters.maxElevation);
  return activities.filter(a => {
    const distance = units.distance(a.distance);
    const elevation = units.elevation(a.total_elevation_gain);
    return (filters.type === "all" || a.sport_type === filters.type)
      && (filters.bike === "all" || a.gear_id === filters.bike)
      && (minDistance === null || distance >= minDistance)
      && (maxDistance === null || distance <= maxDistance)
      && (minElevation === null || elevation >= minElevation)
      && (maxElevation === null || elevation <= maxElevation);
  });
}

// Periods are local calendar intervals, with exclusive end dates.
export function dashboardPeriod(anchor, granularity) {
  const d = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  let start, end, previousStart, previousEnd, label, previousLabel;
  const year = d.getFullYear();
  if (granularity === "week") {
    start = getWeekStartMonday(d);
    end = new Date(start); end.setDate(end.getDate() + 7);
    const thursday = new Date(start); thursday.setDate(thursday.getDate() + 3);
    const isoYear = thursday.getFullYear();
    const week = getWeekNumber(start);
    previousStart = getWeekStartMonday(new Date(isoYear - 1, 0, 4));
    previousStart.setDate(previousStart.getDate() + (week - 1) * 7);
    // ISO week 53 does not exist in every year.
    const previousThursday = new Date(previousStart); previousThursday.setDate(previousThursday.getDate() + 3);
    if (previousThursday.getFullYear() !== isoYear - 1) previousStart = null;
    previousEnd = previousStart && new Date(previousStart);
    if (previousEnd) previousEnd.setDate(previousEnd.getDate() + 7);
    label = `Week ${week}, ${isoYear}`;
    previousLabel = `Week ${week}, ${isoYear - 1}`;
  } else {
    const month = granularity === "year" ? 0 : granularity === "quarter" ? Math.floor(d.getMonth() / 3) * 3 : d.getMonth();
    const months = granularity === "year" ? 12 : granularity === "quarter" ? 3 : 1;
    start = new Date(year, month, 1);
    end = new Date(year, month + months, 1);
    previousStart = new Date(year - 1, month, 1);
    previousEnd = new Date(year - 1, month + months, 1);
    const prefix = granularity === "quarter" ? `Q${month / 3 + 1} ` : granularity === "month" ? `${d.toLocaleString("en-US", { month: "long" })} ` : "";
    label = `${prefix}${year}`;
    previousLabel = `${prefix}${year - 1}`;
  }
  return { start, end, previousStart, previousEnd, label, previousLabel };
}

export function inDashboardPeriod(activities, start, end) {
  if (!start || !end) return [];
  return activities.filter(a => {
    const date = new Date(a.start_date);
    return date >= start && date < end;
  });
}

export function dashboardTotals(activities) {
  return activities.reduce((totals, a) => ({
    count: totals.count + 1,
    distance: totals.distance + (Number(a.distance) || 0),
    moving_time: totals.moving_time + (Number(a.moving_time) || 0),
    elevation: totals.elevation + (Number(a.total_elevation_gain) || 0)
  }), { count: 0, distance: 0, moving_time: 0, elevation: 0 });
}

export function dashboardCalendar(activities, year, metric) {
  const days = new Map();
  for (const a of activities) {
    if (!a.start_date) continue;
    const date = new Date(a.start_date);
    if (!Number.isFinite(date.getTime()) || date.getFullYear() !== year) continue;
    const key = getDateKey(date);
    const value = metric === "count" ? 1 : Number(a[metric === "elevation" ? "total_elevation_gain" : metric]) || 0;
    days.set(key, (days.get(key) || 0) + value);
  }
  const values = [...days.values()].filter(v => v > 0).sort((a, b) => a - b);
  return { days, thresholds: [0.25, 0.5, 0.75].map(q => values[Math.min(values.length - 1, Math.floor(q * values.length))] || 0) };
}

export function dashboardLongestRides(activities, year, mode) {
  const rides = activities.filter(a => a.sport_type === "Ride" && Number(a.distance) > 0 && a.start_date && Number.isFinite(new Date(a.start_date).getTime()));
  rides.sort((a, b) => b.distance - a.distance || new Date(b.start_date) - new Date(a.start_date));
  if (mode === "year") return rides.filter(a => new Date(a.start_date).getFullYear() === year).slice(0, 10);
  const years = new Set();
  return rides.filter(a => {
    const y = new Date(a.start_date).getFullYear();
    if (years.has(y)) return false;
    years.add(y);
    return true;
  }).sort((a, b) => new Date(b.start_date).getFullYear() - new Date(a.start_date).getFullYear());
}
