import { Component, lazy, Suspense, useEffect } from "react";
import { useAppData } from "./context/AppData.jsx";
import { useRoute } from "./lib/router.js";
import { useTheme } from "./lib/theme.js";
import { FilterBar, NAV, navFor, Sidebar, useNavCollapsed } from "./components/Shell.jsx";
import { StateMessage, ViewSkeleton } from "./components/ui.jsx";
const Overview = lazy(() => import("./views/Overview.jsx"));
const Dashboard = lazy(() => import("./views/Dashboard.jsx"));
const DashboardExplore = lazy(() => import("./views/Dashboard.jsx").then(module => ({ default: module.DashboardExplore })));
const Trends = lazy(() => import("./views/Trends.jsx"));
const Patterns = lazy(() => import("./views/Patterns.jsx"));
const Records = lazy(() => import("./views/Records.jsx"));
const Segments = lazy(() => import("./views/Segments.jsx"));
const Garage = lazy(() => import("./views/Garage.jsx"));
const Activities = lazy(() => import("./views/Activities.jsx"));
const Garmin = lazy(() => import("./views/Garmin.jsx"));
const Admin = lazy(() => import("./views/Admin.jsx"));
const Mdr = lazy(() => import("./views/Mdr.jsx"));
const YearEnd = lazy(() => import("./views/YearEnd.jsx"));

const VIEWS = { dashboard: Dashboard, "dashboard-explore": DashboardExplore, overview: Overview, trends: Trends, patterns: Patterns, records: Records, segments: Segments, garage: Garage, garmin: Garmin, activities: Activities, admin: Admin, mdr: Mdr, "year-end": YearEnd };

class ViewErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <div className="content"><StateMessage title="Couldn’t load this page" actions={<button type="button" className="btn primary" onClick={() => window.location.reload()}>Reload</button>}>
        The page could not be loaded. Reload to try again.
      </StateMessage></div>;
    }
    return this.props.children;
  }
}

function Gate({ viewId, children }) {
  const { status, error, serverMessage, reload } = useAppData();
  if (viewId === "garmin") return children;
  if (status === "loading") return <ViewSkeleton />;
  if (status === "unauth") {
    return (
      <div className="content">
        <StateMessage title="Not authenticated" actions={<a className="btn primary" href="/auth">Log in with Strava</a>}>
          The server has no Strava token yet. Log in once, then come back to this page.
        </StateMessage>
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className="content">
        <StateMessage title="Couldn’t load your data" actions={<button type="button" className="btn primary" onClick={() => reload()}>Retry</button>}>
          {error}
        </StateMessage>
      </div>
    );
  }
  if (status === "empty" && viewId !== "admin") {
    return (
      <div className="content">
        <StateMessage title="No cached data yet" actions={<a className="btn primary" href="#/admin">Go to Data</a>}>
          {serverMessage || "No local data available — populate from the API."} Run a full pull from the Data page to get started.
        </StateMessage>
      </div>
    );
  }
  return children;
}

export default function App() {
  const route = useRoute();
  const themeState = useTheme();
  const [navCollapsed, toggleNav] = useNavCollapsed();
  const requested = VIEWS[route.segments[0]] ? route.segments[0] : "overview";
  const viewId = navFor(themeState.theme.id).some(n => n.id === requested) ? requested : "overview";
  const redirected = viewId !== requested;
  useEffect(() => {
    if (redirected) window.location.replace("#/overview");
  }, [redirected]);
  useEffect(() => {
    document.documentElement.dataset.view = viewId;
    return () => { delete document.documentElement.dataset.view; };
  }, [viewId]);
  const View = VIEWS[viewId];
  const title = NAV.find(n => n.id === viewId)?.label;

  return (
    <div className={`shell${navCollapsed ? " nav-collapsed" : ""}`}>
      <a className="skip-link" href="#main-content" onClick={e => { e.preventDefault(); document.getElementById("main-content")?.focus(); }}>Skip to content</a>
      <Sidebar current={viewId} themeState={themeState} collapsed={navCollapsed} onToggleNav={toggleNav} />
      <div className="main">
        {viewId !== "dashboard" && viewId !== "dashboard-explore" && viewId !== "garmin" && viewId !== "mdr" && viewId !== "year-end" && !(viewId === "segments" && route.segments[1]) && <FilterBar />}
        <main id="main-content" tabIndex={-1} aria-label={title} style={{ outline: "none" }}>
          <div key={viewId} className="view-enter">
            <ViewErrorBoundary>
              <Suspense fallback={<ViewSkeleton />}>
                {viewId === "mdr" ? <View route={route} /> : (
                  <Gate viewId={viewId}>
                    <View route={route} />
                  </Gate>
                )}
              </Suspense>
            </ViewErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  );
}
