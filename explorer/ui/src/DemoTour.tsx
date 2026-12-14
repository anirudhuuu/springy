import { useMemo } from "react";
import { Joyride, STATUS, type EventData, type Step } from "react-joyride";

import type { TraceSummary } from "./api.ts";

export type TourView = "architecture" | "requests" | "api" | "spring";

/** One stop on the tour. `view` moves the app to the tab the target lives on; `select` opens a request. */
interface Stop extends Step {
  view: TourView;
  select?: (t: TraceSummary) => boolean;
}

const route = (path: string, status: number) => (t: TraceSummary) => t.route === path && t.status === status;

// The demo's recording is fixed, so these requests always exist and the tour can open them.
const STOPS: Stop[] = [
  {
    view: "architecture",
    target: '[data-tour="graph"]',
    title: "1. The map",
    content: "Left: who calls your app. Middle: your app. Right: its database. Red means some calls failed. Next, we open the app's details.",
    placement: "center",
    skipBeacon: true,
  },
  {
    view: "architecture",
    target: '[data-tour="inspector"]',
    title: "2. The app's details",
    content: "test-app is open on the right. It lists the addresses people call and the Spring objects inside it. Next, we look at single requests.",
    placement: "left",
    skipBeacon: true,
  },
  {
    view: "requests",
    target: '[data-tour="request-list"]',
    title: "3. Every request",
    content: "Each row is one request. Red codes are failures. An N+1 badge means one request ran the same database query many times. Click a row to open it.",
    placement: "right",
    skipBeacon: true,
  },
  {
    view: "requests",
    select: route("/api/notes/rollback", 409),
    target: '[data-tour="request-detail"]',
    title: "4. A failed save, undone",
    content: "This request failed, and Spring rolled back its save, so nothing was stored. That is the expected result when code throws an error.",
    placement: "left",
    skipBeacon: true,
  },
  {
    view: "requests",
    select: route("/api/notes/checked", 500),
    target: '[data-tour="request-detail"]',
    title: "5. Failed, but saved anyway",
    content: "This request failed, yet its data was saved. The code threw a checked exception, which Spring does not undo by default. It is a common surprise.",
    placement: "left",
    skipBeacon: true,
  },
  {
    view: "requests",
    select: route("/api/admin/report", 401),
    target: '[data-tour="request-detail"]',
    title: "6. Access denied",
    content: "Spring Security stopped this request. /api/admin needs the ADMIN role, and the caller was not logged in, so the answer is 401.",
    placement: "left",
    skipBeacon: true,
  },
  {
    view: "spring",
    target: '[data-tour="spring"]',
    title: "7. Inside the app",
    content: "The Spring tab lists the objects Spring manages (beans) and the endpoints. Click a bean to see what it depends on.",
    placement: "center",
    skipBeacon: true,
  },
  {
    view: "spring",
    target: '[data-tour="header"]',
    title: "8. Try your own app",
    content: "This is a recording, so you can look but not change it. To see your own app, run Springy beside it. The README has the steps.",
    placement: "center",
    skipBeacon: true,
  },
];

export function demoTourStops() {
  return STOPS;
}

export function DemoTour({
  run,
  onClose,
  goTo,
  selectTrace,
  traces,
}: {
  run: boolean;
  onClose: () => void;
  goTo: (v: TourView) => void;
  selectTrace: (match: (t: TraceSummary) => boolean) => void;
  traces: TraceSummary[];
}) {
  // Each step's `before` hook runs before its target is looked for, so it can switch tab and open a request.
  const steps = useMemo<Step[]>(
    () =>
      STOPS.map(({ view, select, ...step }) => ({
        ...step,
        before: async () => {
          goTo(view);
          if (select && traces.some(select)) selectTrace(select);
          // The Spring and Architecture views load lazily: wait until the step's target is on the page.
          for (let i = 0; i < 60 && !document.querySelector(step.target as string); i++) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        },
      })),
    [goTo, selectTrace, traces],
  );

  return (
    <Joyride
      run={run}
      steps={steps}
      continuous
      scrollToFirstStep
      options={{
        primaryColor: "var(--primary)",
        backgroundColor: "var(--card)",
        textColor: "var(--card-foreground)",
        arrowColor: "var(--card)",
        overlayColor: "rgba(0, 0, 0, 0.6)",
        zIndex: 1000,
        showProgress: true,
      }}
      styles={{
        tooltip: { maxWidth: 340, width: "calc(100vw - 32px)", fontSize: 14, borderRadius: 10 },
        tooltipTitle: { fontSize: 16, fontWeight: 700, margin: "0 0 6px" },
        tooltipContent: { fontSize: 14, lineHeight: 1.5, padding: "4px 0 12px" },
      }}
      locale={{ back: "Back", next: "Next", last: "Done", skip: "Skip tour", close: "Close" }}
      onEvent={(data: EventData) => {
        if (data.status === STATUS.FINISHED || data.status === STATUS.SKIPPED) onClose();
      }}
    />
  );
}
