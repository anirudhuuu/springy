import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { api, type ReceiverStats, type SpringContext, type TraceSummary } from "./api.ts";
import type { TraceDetail } from "./analyze.ts";
import { RequestList } from "./RequestList.tsx";
import { Waterfall } from "./Waterfall.tsx";
import { Compare } from "./Compare.tsx";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SoundToggle, UiSounds } from "@/components/sound-toggle";
import { ThemeToggle } from "@/components/theme-switcher";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type View = "architecture" | "requests" | "api" | "spring";
const VIEWS: { id: View; label: string }[] = [
  { id: "architecture", label: "Architecture" },
  { id: "requests", label: "Requests" },
  { id: "api", label: "API Client" },
  { id: "spring", label: "Spring" },
];

// The graph library and the API client are large; they load the first time their view opens.
import { isAppMapping } from "./endpoints.ts";
import { DemoTour } from "./DemoTour.tsx";

const Architecture = lazy(() => import("./Architecture.tsx").then((m) => ({ default: m.Architecture })));
const Spring = lazy(() => import("./Spring.tsx").then((m) => ({ default: m.Spring })));
const ApiClient = lazy(() => import("./ApiClient.tsx").then((m) => ({ default: m.ApiClient })));

const POLL_MS = 1000;

export function App() {
  const [traces, setTraces] = useState<TraceSummary[]>([]);
  const hashParams = () => new URLSearchParams(location.hash.slice(1));
  const [selected, setSelectedState] = useState<string | null>(() => hashParams().get("trace"));
  const [compareId, setCompareState] = useState<string | null>(() => hashParams().get("compare"));
  const writeHash = (trace: string | null, compare: string | null) => {
    const q = new URLSearchParams();
    if (trace) q.set("trace", trace);
    if (trace && compare) q.set("compare", compare);
    history.replaceState(null, "", trace ? `#${q.toString()}` : location.pathname);
  };
  const setSelected = (id: string | null) => {
    setSelectedState(id);
    setCompareState(null);
    writeHash(id, null);
  };
  const setCompare = (id: string | null) => {
    setCompareState(id);
    writeHash(selected, id);
  };
  const [baseline, setBaseline] = useState<TraceDetail | null>(null);
  const [detail, setDetail] = useState<TraceDetail | null>(null);
  const [stats, setStats] = useState<ReceiverStats | null>(null);
  const [spring, setSpring] = useState<Record<string, SpringContext[]>>({});
  const [offline, setOffline] = useState(false);
  const [tourRun, setTourRun] = useState(false);
  const [view, setViewState] = useState<View>(() => {
    const h = new URLSearchParams(location.hash.slice(1));
    const v = h.get("view");
    return v === "spring" || v === "api" ? v : h.get("trace") ? "requests" : "architecture";
  });
  const setView = (v: View) => {
    setViewState(v);
    if (v === "spring" || v === "api") history.replaceState(null, "", `#view=${v}`);
    else history.replaceState(null, "", selected && v === "requests" ? `#trace=${selected}` : location.pathname);
  };
  // The API client keeps its request, response and history while you look at a trace and come back.
  const [apiOpened, setApiOpened] = useState(view === "api");
  useEffect(() => { if (view === "api") setApiOpened(true); }, [view]);
  // The demo starts its tour once, on the first visit; the banner button replays it.
  useEffect(() => {
    if (stats?.demo && !localStorage.getItem("springy.tourSeen")) setTourRun(true);
  }, [stats?.demo]);
  const openTrace = (id: string) => {
    setSelected(id);
    setViewState("requests");
  };

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const [t, s, m] = await Promise.all([api.traces(), api.stats(), api.spring()]);
        if (!alive) return;
        setTraces(t);
        setStats(s);
        setSpring(m);
        setOffline(false);
      } catch {
        if (alive) setOffline(true);
      }
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let alive = true;
    api.trace(selected).then((d) => alive && setDetail(d)).catch(() => alive && setDetail(null));
    return () => {
      alive = false;
    };
  }, [selected]);

  useEffect(() => {
    if (!compareId) {
      setBaseline(null);
      return;
    }
    let alive = true;
    api.trace(compareId).then((d) => alive && setBaseline(d)).catch(() => alive && setBaseline(null));
    return () => {
      alive = false;
    };
  }, [compareId]);

  const current = traces.find((t) => t.traceId === selected) ?? null;
  const candidates = useMemo(
    () =>
      traces.filter((t) => t.kind === "SERVER" && t.method && t.traceId !== selected && current && t.method === current.method && t.route === current.route),
    [traces, selected, current],
  );
  const fastest = candidates.length ? candidates.reduce((a, b) => (b.durationMillis < a.durationMillis ? b : a)) : null;
  const clock = (t: TraceSummary) =>
    new Date(t.startNanos / 1e6).toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });

  const apps = useMemo(
    () => Object.values(spring).flatMap((ctxs) => ctxs.filter((c) => c.context.parentId === null)),
    [spring],
  );

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <UiSounds />
      <header data-tour="header" className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-3 py-2 md:h-12 md:flex-nowrap md:px-4 md:py-0">
        <button
          type="button"
          title="Back to the start"
          aria-label="Springy home"
          className="flex items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => { setSelected(null); setView("architecture"); }}
        >
          <span aria-hidden className="size-2.5 bg-primary" />
          <strong className="font-heading text-sm font-extrabold tracking-[0.2em] uppercase">Springy</strong>
        </button>
        <div className="max-w-full overflow-x-auto">
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList variant="line" aria-label="Views">
            {(stats?.demo ? VIEWS.filter((v) => v.id !== "api") : VIEWS).map((v) => (
              <TabsTrigger key={v.id} value={v.id}>{v.label}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        </div>
        {apps.slice(0, 1).map((c) => (
          <Chip
            key={c.app.name}
            title={`${c.beans.length} beans, ${c.mappings.filter(isAppMapping).length} endpoints, profiles: ${c.profiles.active.length ? c.profiles.active.join(", ") : "(default)"}`}
          >
            <strong className="font-semibold text-foreground">{c.app.name}</strong> · Java {c.app.javaVersion} · Boot {c.app.springBootVersion ?? "?"} · {c.mappings.filter(isAppMapping).length} endpoints
          </Chip>
        ))}
        {apps.length > 1 && <Chip>+{apps.length - 1} more</Chip>}
        {apps.length === 0 && <span className="text-xs text-muted-foreground">No app yet. Start yours with <code className="font-mono">springy run</code> (see the README).</span>}
        <span className="flex-1" />
        {offline && <span className="text-xs font-semibold text-destructive">Receiver unreachable</span>}
        {stats && stats.requestsDroppedQueueFull > 0 && (
          <span className="text-xs font-semibold text-destructive" title="The receiver was overloaded and dropped some telemetry batches.">
            {stats.requestsDroppedQueueFull} batches dropped
          </span>
        )}
        {stats?.demo ? (
          <span className="rounded-sm border px-2 py-0.5 text-[0.6875rem] font-semibold tracking-widest uppercase">Read-only demo</span>
        ) : (
          <Button variant="outline" size="xs" onClick={() => api.clear().then(() => setSelected(null))}>Clear</Button>
        )}
        <SoundToggle labelClassName="hidden lg:inline" />
        <ThemeToggle />
      </header>
      {stats?.demo && (
        <DemoTour
          run={tourRun}
          onClose={() => { setTourRun(false); localStorage.setItem("springy.tourSeen", "1"); }}
          goTo={(v) => setView(v)}
          selectTrace={(match) => { const t = traces.find(match); if (t) setSelected(t.traceId); }}
          traces={traces}
        />
      )}
      {stats?.demo && (
        <p className="border-b bg-card px-4 py-2 text-xs text-muted-foreground">
          This is a recording of Springy's example app, not a live system. You can look around, but you cannot send requests or change anything.{" "}
          <Button variant="link" size="xs" className="h-auto p-0 align-baseline" onClick={() => setTourRun(true)}>
            Take the tour
          </Button>
        </p>
      )}
      <Suspense fallback={<div className="flex-1" />}>
        {apiOpened && (
          <div className={view === "api" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
            <ApiClient spring={spring} traces={traces} onOpenTrace={openTrace} />
          </div>
        )}
        {view === "architecture" && <Architecture spring={spring} demo={!!stats?.demo} />}
        {view === "spring" && <Spring spring={spring} />}
      </Suspense>
      {view === "requests" && (
      <main className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[minmax(420px,36%)_1fr] md:overflow-hidden">
        <RequestList traces={traces} selected={selected} onSelect={setSelected} />
        <section data-tour="request-detail" className="min-w-0 overflow-auto px-5 py-4">
          {detail && compareId && baseline ? (
            <Compare baseline={baseline} current={detail} onClose={() => setCompare(null)} onOpenBaseline={() => setSelected(compareId)} />
          ) : detail ? (
            <>
              <div className="mb-3 flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  Compare with
                  <Select value={null} onValueChange={(v) => v && setCompare(v)} disabled={candidates.length === 0} clearable={false}>
                    <SelectTrigger size="sm" className="w-80" aria-label="Compare with"><SelectValue placeholder={candidates.length ? "another request to this endpoint…" : "no other request to this endpoint yet"} /></SelectTrigger>
                    <SelectContent>
                      {candidates.map((t) => (
                        <SelectItem key={t.traceId} value={t.traceId}>
                          {clock(t)} · {t.durationMillis.toFixed(0)} ms · {t.status ?? "?"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                {fastest && current && fastest.durationMillis < current.durationMillis && (
                  <Button variant="outline" size="xs" onClick={() => setCompare(fastest.traceId)}>Compare with the fastest ({fastest.durationMillis.toFixed(0)} ms)</Button>
                )}
              </div>
              <Waterfall trace={detail} />
            </>
          ) : (
            <div className="mx-auto mt-24 max-w-sm text-center text-muted-foreground">
              <p className="text-sm text-foreground">
                {traces.length === 0 ? "No requests yet. Use your app in a browser or with curl, and they will appear here." : "Pick a request on the left to see where its time went."}
              </p>
              {traces.length === 0 && (
                <>
                  <p className="mt-2 text-xs leading-relaxed">Call your app from a browser, curl or Postman, or send one right here.</p>
                  <Button className="mt-4" size="sm" onClick={() => setView("api")}>Open the API Client</Button>
                </>
              )}
            </div>
          )}
        </section>
      </main>
      )}
    </div>
  );
}
