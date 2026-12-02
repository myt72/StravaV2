function weekStart(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}

export function formatGarminPeriod(key) {
  return key.split("-").reverse().join("/");
}

export function aggregateGarminWellness(days, period) {
  const buckets = new Map();
  for (const day of days) {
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
