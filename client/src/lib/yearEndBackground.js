import { decodePolyline, polylineToSvgPath } from "./polyline.js";
import { flipbookRides } from "./rideFlipbook.js";

export function yearEndRoutes(activities, year) {
  const routes = new Map();
  for (const ride of flipbookRides(activities)) {
    const date = new Date(ride.start_date);
    if (!ride.start_date || !Number.isFinite(date.getTime()) || date.getFullYear() !== year) continue;
    const points = decodePolyline(ride.summary_polyline);
    if (points.length < 2) continue;
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const [lat, lng] of points) {
      minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
      minLng = Math.min(minLng, lng); maxLng = Math.max(maxLng, lng);
    }
    const width = (maxLng - minLng) * Math.abs(Math.cos((minLat + maxLat) * Math.PI / 360));
    const height = maxLat - minLat;
    if (!width && !height) continue;
    const landscape = width >= height;
    const ratio = width && height ? width / height : landscape ? 16 / 9 : 1 / 9;
    const distance = Number.isFinite(ride.distance) && ride.distance > 0 ? ride.distance : 0;
    const weight = (1 + Math.sqrt(distance / 1609.344)) / (1 + Math.abs(Math.log(ratio / (16 / 9))));
    const path = polylineToSvgPath(ride.summary_polyline, 200, 8, 300, 112.5);
    if (path) {
      const existing = routes.get(path);
      if (existing) existing.weight += weight;
      else routes.set(path, { path, weight, name: ride.name || "Ride", landscape });
    }
  }
  const all = Array.from(routes.values());
  const landscape = all.filter(route => route.landscape);
  return landscape.length >= 2 ? landscape : all;
}

export function randomRouteIndex(routes, current = -1, random = Math.random) {
  const candidates = routes.map((route, index) => ({ ...route, index }))
    .filter(route => routes.length < 2 || route.index !== current);
  if (!candidates.length) return -1;
  let choice = random() * candidates.reduce((sum, route) => sum + route.weight, 0);
  for (const route of candidates) {
    choice -= route.weight;
    if (choice < 0) return route.index;
  }
  return candidates[candidates.length - 1].index;
}

export function randomArtIndex(length, current, random = Math.random) {
  if (length < 2) return 0;
  current = ((current % length) + length) % length;
  const index = Math.floor(random() * (length - 1));
  return index >= current ? index + 1 : index;
}
