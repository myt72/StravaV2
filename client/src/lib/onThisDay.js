const RIDE_TYPES = new Set(["Ride", "VirtualRide", "MountainBikeRide", "GravelRide", "EBikeRide", "EMountainBikeRide", "Velomobile", "Handcycle"]);
const METRICS = [
  { key: "distance", label: "Distance" },
  { key: "total_elevation_gain", label: "Elevation" },
  { key: "moving_time", label: "Moving time" }
];

const validValue = value => Number.isFinite(value) && value >= 0;

export function buildOnThisDay(activities, selectedDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(selectedDate);
  if (!match) return { count: 0, distance: 0, elevation: 0, rides: [] };
  const [, year, month, day] = match;
  const dated = (activities || []).filter(activity => activity?.start_date && Number.isFinite(new Date(activity.start_date).getTime()));
  const rides = dated.filter(activity => RIDE_TYPES.has(activity.sport_type));
  const stats = METRICS.map(metric => {
    const values = rides.map(ride => ride[metric.key]).filter(validValue);
    const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
    const deviation = values.length ? Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length) : 0;
    return { ...metric, mean, deviation };
  });
  const matches = dated.filter(activity => {
    const date = new Date(activity.start_date);
    return date.getFullYear() < Number(year) && date.getMonth() + 1 === Number(month) && date.getDate() === Number(day);
  });
  const ranked = matches.filter(activity => RIDE_TYPES.has(activity.sport_type)).map(activity => {
    const scores = stats.filter(stat => stat.deviation > 0 && validValue(activity[stat.key]))
      .map(stat => ({ label: stat.label, score: (activity[stat.key] - stat.mean) / stat.deviation }));
    scores.sort((a, b) => b.score - a.score);
    return { activity, score: scores[0]?.score ?? null, standout: scores[0]?.label };
  });
  ranked.sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity) || new Date(b.activity.start_date) - new Date(a.activity.start_date));
  return {
    count: matches.length,
    distance: matches.reduce((sum, activity) => sum + (validValue(activity.distance) ? activity.distance : 0), 0),
    elevation: matches.reduce((sum, activity) => sum + (validValue(activity.total_elevation_gain) ? activity.total_elevation_gain : 0), 0),
    rides: ranked
  };
}
