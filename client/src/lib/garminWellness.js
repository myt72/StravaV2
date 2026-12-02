import { getDateKey } from "./format.js";

function weekStart(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}

export function formatGarminPeriod(key) {
  const [year, month, day] = key.split("-");
  return [month, day, year].filter(Boolean).join("/");
}

export const GARMIN_FIRST_YEAR = 2024;

export function aggregateGarminWellness(days, period) {
  const buckets = new Map();
  for (const day of days) {
    if (day.date < `${GARMIN_FIRST_YEAR}-01-01`) continue;
    const key = period === "year" ? day.date.slice(0, 4)
      : period === "month" ? day.date.slice(0, 7)
      : period === "week" ? weekStart(day.date) : day.date;
    if (!buckets.has(key)) buckets.set(key, { key, days: 0, steps: null, floors: null, intensity: null, counts: { steps: 0, floors: 0, intensity: 0 } });
    const row = buckets.get(key);
    row.days++;
    const intensity = day.moderate != null && day.vigorous != null ? day.moderate + 2 * day.vigorous : null;
    for (const [name, value] of Object.entries({ steps: day.steps, floors: day.floors, intensity })) {
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      row[name] = (row[name] ?? 0) + value;
      row.counts[name]++;
    }
  }
  const rows = [...buckets.values()].sort((a, b) => b.key.localeCompare(a.key));
  for (const row of rows) {
    row.avg = {};
    for (const name of METRICS) row.avg[name] = row.counts[name] ? row[name] / row.counts[name] : null;
  }
  return rows;
}

export const METRICS = ["steps", "floors", "intensity"];
export const STEP_GOAL = 10000;
export const WEEKLY_INTENSITY_GOAL = 150;

export function garminDaysInPeriod(days, start, end) {
  const first = getDateKey(start), last = getDateKey(end);
  return days.filter(day => day.date >= `${GARMIN_FIRST_YEAR}-01-01` && day.date >= first && day.date < last);
}

export function garminPeriodTotals(days) {
  const rows = aggregateGarminWellness(days, "day");
  const result = { days: rows.length, counts: { steps: 0, floors: 0, intensity: 0 }, steps: null, floors: null, intensity: null };
  for (const row of rows) {
    for (const metric of METRICS) {
      if (row[metric] == null) continue;
      result[metric] = (result[metric] ?? 0) + row[metric];
      result.counts[metric]++;
    }
  }
  return result;
}

export function activityDateKey(activity) {
  const value = activity?.start_date;
  if (!value || !Number.isFinite(new Date(value).getTime())) return null;
  return getDateKey(value);
}

export function garminActivityDayComparison(days, activities) {
  const activityDays = new Set(activities.map(activityDateKey).filter(Boolean));
  const groups = [{ key: "activity", label: "With a Strava activity", total: 0, count: 0 }, { key: "none", label: "Without a Strava activity", total: 0, count: 0 }];
  for (const day of days) {
    if (day.date < `${GARMIN_FIRST_YEAR}-01-01` || typeof day.steps !== "number" || !Number.isFinite(day.steps)) continue;
    const group = groups[activityDays.has(day.date) ? 0 : 1];
    group.total += day.steps;
    group.count++;
  }
  return groups.map(group => ({ ...group, average: group.count ? group.total / group.count : null }));
}

export function garminMonthlyComparison(days, activities) {
  const rows = new Map(aggregateGarminWellness(days, "month").map(row => [row.key, { ...row, activityCount: 0, distance: 0 }]));
  for (const activity of activities) {
    const key = activityDateKey(activity)?.slice(0, 7);
    if (!key || key < `${GARMIN_FIRST_YEAR}-01`) continue;
    if (!rows.has(key)) rows.set(key, { key, steps: null, floors: null, intensity: null, counts: { steps: 0, floors: 0, intensity: 0 }, days: 0, activityCount: 0, distance: 0 });
    const row = rows.get(key);
    row.activityCount++;
    row.distance += Number(activity.distance) || 0;
  }
  return [...rows.values()].sort((a, b) => b.key.localeCompare(a.key));
}

// Key of the highest value per metric among rows, using totals or per-day averages.
export function bestPeriods(rows, basis = "total") {
  const best = {};
  for (const name of METRICS) {
    let top = null;
    for (const row of rows) {
      const value = basis === "avg" ? row.avg[name] : row[name];
      if (value != null && value > 0 && (top == null || value > top.value)) top = { key: row.key, value };
    }
    best[name] = top?.key ?? null;
  }
  return best;
}

function shiftDate(date, count) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + count);
  return d.toISOString().slice(0, 10);
}

function average(days, name, from, to) {
  let sum = 0, n = 0;
  for (const day of days) {
    if (day.date < from || day.date > to) continue;
    const value = name === "intensity" ? intensityOf(day) : day[name];
    if (typeof value === "number" && Number.isFinite(value)) { sum += value; n++; }
  }
  return n ? sum / n : null;
}

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// Average of each metric per weekday (Monday first), over days that have data.
export function buildWeekdayAverages(days) {
  const rows = WEEKDAYS.map(label => ({ label, n: { steps: 0, floors: 0, intensity: 0 }, steps: 0, floors: 0, intensity: 0 }));
  for (const day of visibleDays(days)) {
    const row = rows[(new Date(`${day.date}T00:00:00Z`).getUTCDay() + 6) % 7];
    for (const name of METRICS) {
      const value = name === "intensity" ? intensityOf(day) : day[name];
      if (typeof value === "number" && Number.isFinite(value)) { row[name] += value; row.n[name]++; }
    }
  }
  return rows.map(({ label, n, ...sums }) => ({ label, ...Object.fromEntries(METRICS.map(name => [name, n[name] ? sums[name] / n[name] : null])) }));
}

function visibleDays(days) {
  return days.filter(day => day.date >= `${GARMIN_FIRST_YEAR}-01-01`);
}

// Headline statistics: averages, personal bests, goal streaks and recent trend.
export function summarizeGarminWellness(allDays) {
  const days = visibleDays(allDays);
  if (!days.length) return null;
  const last = days[days.length - 1].date;
  const summary = { first: days[0].date, last, avg: {}, bestDay: {}, bestMonth: {}, trend: {} };
  const months = aggregateGarminWellness(days, "month");
  for (const name of METRICS) {
    summary.avg[name] = average(days, name, "0000", "9999");
    let best = null;
    for (const day of days) {
      const value = name === "intensity" ? intensityOf(day) : day[name];
      if (typeof value === "number" && value > 0 && (!best || value > best.value)) best = { date: day.date, value };
    }
    summary.bestDay[name] = best;
    let bestMonth = null;
    for (const m of months) if (m[name] > 0 && (!bestMonth || m[name] > bestMonth.value)) bestMonth = { key: m.key, value: m[name] };
    summary.bestMonth[name] = bestMonth;
    const recent = average(days, name, shiftDate(last, -29), last);
    const prior = average(days, name, shiftDate(last, -59), shiftDate(last, -30));
    summary.trend[name] = { recent, prior, change: recent != null && prior ? (recent - prior) / prior : null };
  }

  const goalDays = new Set(days.filter(day => day.steps >= STEP_GOAL).map(day => day.date));
  const withSteps = days.filter(day => typeof day.steps === "number").length;
  let longest = { length: 0, end: null }, run = 0, previous = null;
  for (const day of days) {
    run = goalDays.has(day.date) ? (previous && goalDays.has(previous) && shiftDate(previous, 1) === day.date ? run + 1 : 1) : 0;
    if (run > longest.length) longest = { length: run, end: day.date };
    previous = day.date;
  }
  let current = 0;
  for (let d = last; goalDays.has(d); d = shiftDate(d, -1)) current++;
  summary.stepGoal = { days: goalDays.size, share: withSteps ? goalDays.size / withSteps : null, longest, current };

  const weeks = aggregateGarminWellness(days, "week").filter(w => w.counts.intensity === 7);
  const metWeeks = weeks.filter(w => w.intensity >= WEEKLY_INTENSITY_GOAL).length;
  summary.intensityGoal = { weeks: weeks.length, met: metWeeks, share: weeks.length ? metWeeks / weeks.length : null };
  return summary;
}

const intensityOf = day => day.moderate != null && day.vigorous != null ? day.moderate + 2 * day.vigorous : null;

// Rolling 12-month totals per month, oldest first; only months with a full 12-month window of data.
export function buildGarminRolling(days) {
  const months = new Map();
  for (const day of days) {
    if (day.date < `${GARMIN_FIRST_YEAR}-01-01`) continue;
    const key = day.date.slice(0, 7);
    if (!months.has(key)) months.set(key, { steps: 0, floors: 0, intensity: 0 });
    const m = months.get(key);
    for (const [name, value] of Object.entries({ steps: day.steps, floors: day.floors, intensity: intensityOf(day) })) {
      if (typeof value === "number" && Number.isFinite(value)) m[name] += value;
    }
  }
  const keys = [...months.keys()].sort();
  if (!keys.length) return [];
  const index = key => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
  const label = i => `${String(i % 12 + 1).padStart(2, "0")}/${Math.floor(i / 12)}`;
  const first = index(keys[0]);
  const rows = [];
  for (let i = first + 11; i <= index(keys[keys.length - 1]); i++) {
    const row = { label: label(i), steps: 0, floors: 0, intensity: 0 };
    for (let j = i - 11; j <= i; j++) {
      const m = months.get(`${Math.floor(j / 12)}-${String(j % 12 + 1).padStart(2, "0")}`);
      if (!m) continue;
      row.steps += m.steps; row.floors += m.floors; row.intensity += m.intensity;
    }
    rows.push(row);
  }
  return rows.reverse();
}
