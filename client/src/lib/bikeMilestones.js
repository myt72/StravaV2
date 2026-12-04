const DAY = 86400000;

const localDay = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());

export function snapMilestoneDistance(value, max) {
  const nearest = Math.round(value / 1000) * 1000;
  const tolerance = Math.min(20, max * 0.01);
  return nearest > 0 && nearest <= max && Math.abs(value - nearest) <= tolerance ? nearest : value;
}

export function buildBikeMilestoneHistory(activities) {
  const grouped = new Map();
  let undated = 0;
  for (const activity of activities || []) {
    if (!activity?.gear_id) continue;
    const date = activity.start_date ? new Date(activity.start_date) : null;
    if (!date || !Number.isFinite(date.getTime())) {
      undated++;
      continue;
    }
    if (!grouped.has(activity.gear_id)) grouped.set(activity.gear_id, []);
    grouped.get(activity.gear_id).push({ activity, date });
  }
  const bikes = [...grouped].map(([gid, entries]) => {
    entries.sort((a, b) => a.date - b.date || String(a.activity.id ?? "").localeCompare(String(b.activity.id ?? "")));
    const totals = { distance: 0, elevation: 0, count: 0 };
    const points = entries.map(({ activity, date }) => {
      totals.distance += Number.isFinite(activity.distance) && activity.distance > 0 ? activity.distance : 0;
      totals.elevation += Number.isFinite(activity.total_elevation_gain) && activity.total_elevation_gain > 0 ? activity.total_elevation_gain : 0;
      totals.count++;
      return { date, totals: { ...totals } };
    });
    return { gid, first: points[0].date, totals, points };
  });
  return { bikes, undated };
}

export function rankBikeMilestones(bikes, metric, target) {
  return bikes.map(bike => {
    const point = bike.points.find(item => item.totals[metric] >= target);
    return {
      ...bike,
      reached: point?.date ?? null,
      activitiesToReach: point?.totals.count ?? null,
      totalAtMilestone: point?.totals[metric] ?? null,
      days: point ? (localDay(point.date) - localDay(bike.first)) / DAY : null
    };
  }).sort((a, b) => {
    if (a.days === null) return b.days === null ? b.totals[metric] - a.totals[metric] || String(a.gid).localeCompare(String(b.gid)) : 1;
    if (b.days === null) return -1;
    return a.days - b.days || a.reached - b.reached || String(a.gid).localeCompare(String(b.gid));
  });
}

export function formatMilestoneTime(start, end) {
  const startDay = localDay(start);
  const endDay = localDay(end);
  const from = new Date(startDay);
  const to = new Date(endDay);
  const addMonths = months => {
    const base = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, 1));
    const lastDay = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
    base.setUTCDate(Math.min(from.getUTCDate(), lastDay));
    return base.getTime();
  };
  let months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();
  if (addMonths(months) > endDay) months--;
  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  const days = (endDay - addMonths(months)) / DAY;
  return [[years, "year"], [remainingMonths, "month"], [days, "day"]]
    .filter(([value]) => value > 0)
    .map(([value, unit]) => `${value} ${unit}${value === 1 ? "" : "s"}`).join(" ") || "0 days";
}
