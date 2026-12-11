export function flipbookRides(activities) {
  const timestamp = activity => {
    const time = Date.parse(activity.start_date);
    return Number.isFinite(time) ? time : -Infinity;
  };
  return (activities || []).filter(activity => activity?.sport_type === "Ride")
    .slice().sort((a, b) => timestamp(b) - timestamp(a));
}

export function flipbookIndex(index, direction, length) {
  return length ? ((index + direction) % length + length) % length : 0;
}

export function flipbookRideKey(rides) {
  return JSON.stringify(rides.map(ride => ride.id));
}
