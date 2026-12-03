import { getWeekNumber, getWeekStartMonday } from "./format.js";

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

// Six calendar years ending in the selected year, including years with no activity.
export function dashboardYearTrend(activities, year) {
  const totals = new Map();
  for (const activity of activities) {
    if (!activity.start_date) continue;
    const y = new Date(activity.start_date).getFullYear();
    if (!Number.isFinite(y) || y < year - 5 || y > year) continue;
    if (!totals.has(y)) totals.set(y, []);
    totals.get(y).push(activity);
  }
  return Array.from({ length: 6 }, (_, index) => {
    const y = year - 5 + index;
    return { year: y, ...dashboardTotals(totals.get(y) || []) };
  });
}

export function dashboardDistanceMilestone(activities, units) {
  const distance = units.distance(dashboardTotals(activities).distance);
  if (!(distance > 0) || !Number.isFinite(distance)) return null;
  const target = (Math.floor(distance / 1000) + 1) * 1000;
  return { distance, target, progress: (distance - (target - 1000)) / 1000 };
}

export function dashboardBreakdownDate(row, breakdown, year) {
  const date = breakdown === "monthly" ? new Date(`${row.monthKey}-01T00:00:00`) : new Date(`${row.weekStart}T00:00:00`);
  if (date.getFullYear() < year) date.setFullYear(year, 0, 1);
  return date;
}

export function dashboardLongestRides(activities, year, mode) {
  const rides = activities.filter(a => a.sport_type === "Ride" && Number(a.distance) > 0 && a.start_date && Number.isFinite(new Date(a.start_date).getTime()));
  rides.sort((a, b) => b.distance - a.distance || new Date(b.start_date) - new Date(a.start_date));
  if (mode === "year" && year === "all") return rides.slice(0, 10);
  if (mode === "year") return rides.filter(a => new Date(a.start_date).getFullYear() === year).slice(0, 10);
  const years = new Set();
  return rides.filter(a => {
    const y = new Date(a.start_date).getFullYear();
    if (years.has(y)) return false;
    years.add(y);
    return true;
  }).sort((a, b) => new Date(b.start_date).getFullYear() - new Date(a.start_date).getFullYear());
}
