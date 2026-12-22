import { computeMaxStreak, rankYearValues } from "./analytics.js";
import { getDateKey } from "./format.js";

const valueOf = (activity, field) => {
  const value = activity[field];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
};
const emptyYear = () => ({ distance: 0, elevation: 0, count: 0, activities: 0, movingTime: 0 });

export function buildYearEnd(activities, year) {
  const years = {};
  const monthly = Array(12).fill(0);
  const bikes = {};
  const days = new Set();
  const sports = { Walk: { count: 0, distance: 0 }, Swim: { count: 0, distance: 0 } };
  const records = { distance: null, elevation: null, kudos: null };
  const fields = { distance: "distance", elevation: "total_elevation_gain", kudos: "kudos_count" };

  for (const activity of activities || []) {
    if (!activity?.start_date) continue;
    const date = new Date(activity.start_date);
    if (!Number.isFinite(date.getTime())) continue;
    const activityYear = date.getFullYear();
    const totals = years[activityYear] ||= emptyYear();
    totals.distance += valueOf(activity, "distance");
    totals.elevation += valueOf(activity, "total_elevation_gain");
    totals.activities++;
    if (activityYear === year) {
      days.add(getDateKey(date));
      monthly[date.getMonth()] += valueOf(activity, "distance");
      if (sports[activity.sport_type]) {
        sports[activity.sport_type].count++;
        sports[activity.sport_type].distance += valueOf(activity, "distance");
      }
    }
    if (activity.sport_type !== "Ride") continue;
    totals.count++;
    totals.movingTime += valueOf(activity, "moving_time");
    if (activityYear !== year) continue;
    if (activity.gear_id) {
      const bike = bikes[activity.gear_id] ||= { id: activity.gear_id, distance: 0, elevation: 0, count: 0 };
      bike.distance += valueOf(activity, "distance");
      bike.elevation += valueOf(activity, "total_elevation_gain");
      bike.count++;
    }
    for (const [key, field] of Object.entries(fields)) {
      const value = activity[field];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0 &&
          (!records[key] || value > records[key][field])) records[key] = activity;
    }
  }

  const totals = years[year] || emptyYear();
  const ranks = {};
  const leaders = {};
  const rankedYears = {};
  for (const metric of ["distance", "elevation", "count", "movingTime"]) {
    const entries = Object.entries(years).filter(([, row]) =>
      (metric === "count" || metric === "movingTime") ? row.count > 0 : true
    );
    rankedYears[metric] = entries.length;
    ranks[metric] = rankYearValues(Object.fromEntries(
      entries.map(([key, row]) => [key, row[metric]])
    )).ranked.find(row => row.year === year)?.rank ?? null;
  }
  for (const metric of ["distance", "elevation", "count"]) {
    const rows = Object.values(bikes);
    const max = Math.max(0, ...rows.map(row => row[metric]));
    leaders[metric] = rows.filter(row => row[metric] === max && (metric === "count" || max > 0));
  }
  return {
    year, totals, previous: years[year - 1] || null, ranks,
    rankedYears, leaders, records, monthly, sports,
    activeDays: days.size, maxStreak: computeMaxStreak([...days])
  };
}

export function buildYearEndSeries(entries, year, period, missing = 0) {
  const start = Date.UTC(year, 0, 1);
  const daysInYear = (Date.UTC(year + 1, 0, 1) - start) / 86400000;
  const buckets = Array(period === "weekly" ? Math.ceil(daysInYear / 7) : 12).fill(missing);
  const quarters = Array(4).fill(missing);
  for (const [key, value] of entries) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || typeof value !== "number" || !Number.isFinite(value)) continue;
    const date = new Date(`${key}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== key || date.getUTCFullYear() !== year) continue;
    const month = date.getUTCMonth();
    const bucket = period === "weekly" ? Math.floor((date.getTime() - start) / 86400000 / 7) : month;
    const quarter = Math.floor(month / 3);
    buckets[bucket] = (buckets[bucket] ?? 0) + value;
    quarters[quarter] = (quarters[quarter] ?? 0) + value;
  }
  return { buckets, quarters };
}

export function yearEndPeriodCount(year, period, now = new Date()) {
  const currentYear = now.getFullYear();
  if (year > currentYear) return 0;
  const daysInYear = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
  if (year < currentYear) return period === "weekly" ? daysInYear / 7 : 12;
  const elapsedDays = (Date.UTC(year, now.getMonth(), now.getDate()) - Date.UTC(year, 0, 1)) / 86400000 + 1;
  if (period === "weekly") return elapsedDays / 7;
  const daysInMonth = new Date(year, now.getMonth() + 1, 0).getDate();
  return now.getMonth() + now.getDate() / daysInMonth;
}
