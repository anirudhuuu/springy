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
    title: "Start with the map",
    content: "This is how your app is connected. People call your app (left). Your app does the work (middle). It saves data to its database (right). Lines show traffic. A red line means some calls failed.",
    placement: "center",
    skipBeacon: true,
  },
  {
    view: "architecture",
    target: '[data-tour="inspector"]',
    title: "Click a box to see its details",
    content: "Click test-app to see its endpoints (the addresses people call), what it calls, and the Spring objects inside it. Click a line to see how fast those calls were.",
    placement: "left",
    skipBeacon: true,
  },
  {
    view: "requests",
    target: '[data-tour="request-list"]',
    title: "Every request, newest first",
    content: "Each row is one request your app handled. Look for red status codes. The N+1 badge means one request ran the same database query over and over. That usually means a slow pattern you can fix.",
    placement: "right",
    skipBeacon: true,
  },
  {
    view: "requests",
    select: route("/api/notes/rollback", 409),
    target: '[data-tour="request-detail"]',
    title: "Example 1: a failed save, undone",
    content: "This request failed with an error. Springy shows the save was rolled back, so nothing was written to the database. That is what should happen when the code fails.",
    placement: "left",
    skipBeacon: true,
  },
  {
    view: "requests",
    select: route("/api/notes/checked", 500),
    target: '[data-tour="request-detail"]',
    title: "Example 2: failed, but still saved",
    content: "This request also failed, yet its data was saved. The code threw a checked exception. Spring only undoes a save for runtime exceptions by default, so this surprises many people.",
    placement: "left",
    skipBeacon: true,
  },
  {
    view: "requests",
    select: route("/api/admin/report", 401),
    target: '[data-tour="request-detail"]',
    title: "Example 3: access denied",
    content: "Spring Security blocked this request. The /api/admin path needs the ADMIN role, and the caller was not logged in. So the answer is 401 (not logged in), and Springy shows the rule that caused it.",
    placement: "left",
    skipBeacon: true,
  },
  {
    view: "spring",
    target: '[data-tour="spring"]',
    title: "Inside the app",
    content: "These are the parts Spring manages for your app: beans (the objects Spring creates) and endpoints. Click a bean to see what it depends on and what depends on it.",
    placement: "center",
    skipBeacon: true,
  },
  {
    view: "spring",
    target: '[data-tour="header"]',
    title: "Done. Now try your own app",
    content: "This demo is a recording, so you can look but not change anything. To see your own app live, run Springy next to it. The README in the project has the steps.",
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
