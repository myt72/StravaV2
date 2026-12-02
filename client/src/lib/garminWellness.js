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
  return [...buckets.values()].sort((a, b) => b.key.localeCompare(a.key));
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
  return rows;
}
