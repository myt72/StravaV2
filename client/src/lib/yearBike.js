import { polylineToSvgPath } from "./polyline.js";
import { flipbookRides } from "./rideFlipbook.js";

const valueOf = (ride, field) => {
  const value = ride[field];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
};

export function yearBikeRides(activities, year) {
  return flipbookRides(activities).filter(ride => {
    const date = new Date(ride.start_date);
    return ride.start_date && Number.isFinite(date.getTime()) && date.getFullYear() === year;
  }).reverse().map(ride => ({
    path: polylineToSvgPath(ride.summary_polyline, 100, 1, 500),
    distance: valueOf(ride, "distance"),
    movingTime: valueOf(ride, "moving_time"),
    elevation: valueOf(ride, "total_elevation_gain")
  }));
}

export function yearBikeTotals(rides) {
  const totals = [{ distance: 0, movingTime: 0, elevation: 0 }];
  for (const ride of rides) {
    const previous = totals[totals.length - 1];
    totals.push({
      distance: previous.distance + ride.distance,
      movingTime: previous.movingTime + ride.movingTime,
      elevation: previous.elevation + ride.elevation
    });
  }
  return totals;
}

export function yearBikeRouteColor(index, count, total) {
  return count === total || index >= Math.floor(count / 10) * 10 ? "current" : "past";
}

export function yearBikeFrame(elapsedMs, total) {
  const position = Math.min(total, Math.max(0, elapsedMs / 100));
  const count = Math.floor(position);
  return { count, progress: position - count };
}
