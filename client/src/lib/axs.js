/* Totals the per-ride AXS summaries (cache.axs) by the bike each ride is currently assigned to. */
function emptyTotal() {
  return { rides: 0, withData: 0, shifts: 0, seconds: 0 };
}

function addRide(total, entry) {
  total.rides++;
  if (entry?.status !== "ok") return;
  total.withData++;
  total.shifts += entry.shifts;
  total.seconds += entry.seconds;
}

export function summarizeAxs(activities, axs, { bike = "all", year = "all" } = {}) {
  const bikes = new Set(bike === "all" ? axs?.bikes || [] : [bike]);
  const total = emptyTotal();
  const years = new Map();
  const gears = new Map();
  for (const activity of activities || []) {
    if (!bikes.has(activity.gear_id)) continue;
    const entry = axs?.rides?.[activity.id];
    const rideYear = new Date(activity.start_date).getFullYear();
    if (!years.has(rideYear)) years.set(rideYear, { year: rideYear, ...emptyTotal() });
    addRide(years.get(rideYear), entry);
    if (year !== "all" && String(rideYear) !== String(year)) continue;
    addRide(total, entry);
    if (entry?.status !== "ok") continue;
    for (const g of entry.gears) {
      const gear = gears.get(g.gear) || { gear: g.gear, teeth: new Set(), seconds: 0 };
      if (g.teeth) gear.teeth.add(g.teeth);
      gear.seconds += g.seconds;
      gears.set(g.gear, gear);
    }
  }
  return {
    ...total,
    years: [...years.values()].sort((a, b) => b.year - a.year),
    gears: [...gears.values()]
      .sort((a, b) => a.gear - b.gear)
      .map(g => ({ gear: g.gear, teeth: [...g.teeth].sort((a, b) => b - a), seconds: g.seconds }))
  };
}
