import { formatDate } from "../lib/format.js";
import { ActivityLink } from "./ui.jsx";
import "../styles/longest-rides.css";

export default function LongestRidesList({ rides, mode, gearName, units }) {
  if (!rides.length) return <p className="longest-rides-empty">No rides match this view. Try another year or adjust your filters.</p>;
  return <ol className="dashboard-rides">{rides.map((activity, index) => <li key={activity.id}>
    <span className="dashboard-rank">{mode === "year" ? String(index + 1).padStart(2, "0") : new Date(activity.start_date).getFullYear()}</span>
    <div><ActivityLink activity={activity} /><small>{formatDate(activity.start_date)} · {gearName(activity.gear_id)} · {units.fmtElevation(activity.total_elevation_gain)}</small></div>
    <strong>{units.fmtDistance(activity.distance)}</strong>
  </li>)}</ol>;
}
