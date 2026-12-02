import { comma } from "../lib/format.js";
import { formatGarminPeriod, STEP_GOAL, WEEKLY_INTENSITY_GOAL } from "../lib/garminWellness.js";

export const GARMIN_METRICS = [
  { key: "steps", label: "Steps", color: "var(--chart-2)" },
  { key: "floors", label: "Floors climbed", color: "var(--chart-3)" },
  { key: "intensity", label: "Intensity minutes", color: "var(--chart-4)" }
];

const whole = value => value == null ? "—" : comma(Math.round(value));
const percent = value => value == null ? "—" : `${Math.round(value * 100)}%`;

function change(value) {
  if (value == null) return "no prior period";
  return `${value >= 0 ? "▲" : "▼"} ${Math.abs(Math.round(value * 100))}% vs previous 30 days`;
}

function Kpi({ label, value, sub }) {
  return <div className="card kpi">
    <div className="kpi-label">{label}</div>
    <div className="kpi-value">{value}</div>
    {sub && <div className="kpi-sub">{sub}</div>}
  </div>;
}

export default function GarminHighlights({ summary }) {
  return <div className="grid kpis">
    {GARMIN_METRICS.map(({ key, label }) => <Kpi key={`avg-${key}`} label={`Average ${label.toLowerCase()} / day`} value={whole(summary.avg[key])}
      sub={`Last 30 days ${whole(summary.trend[key].recent)} · ${change(summary.trend[key].change)}`} />)}
    {GARMIN_METRICS.map(({ key, label }) => <Kpi key={`best-${key}`} label={`Best day: ${label.toLowerCase()}`} value={whole(summary.bestDay[key]?.value)}
      sub={summary.bestDay[key] ? `${formatGarminPeriod(summary.bestDay[key].date)} · best month ${formatGarminPeriod(summary.bestMonth[key].key)} (${whole(summary.bestMonth[key].value)})` : ""} />)}
    <Kpi label={`Days with ${comma(STEP_GOAL)}+ steps`} value={comma(summary.stepGoal.days)} sub={`${percent(summary.stepGoal.share)} of days with step data`} />
    <Kpi label={`Longest ${comma(STEP_GOAL)}-step streak`} value={`${summary.stepGoal.longest.length} days`}
      sub={`${summary.stepGoal.longest.end ? `Ended ${formatGarminPeriod(summary.stepGoal.longest.end)} · ` : ""}current ${summary.stepGoal.current} days`} />
    <Kpi label={`Weeks with ${WEEKLY_INTENSITY_GOAL}+ intensity min`} value={`${summary.intensityGoal.met} of ${summary.intensityGoal.weeks}`}
      sub={`${percent(summary.intensityGoal.share)} of complete weeks`} />
  </div>;
}
