import { useEffect, useMemo, useState } from "react";
import { api, type ReceiverStats, type SpringContext, type TraceSummary } from "./api.ts";
import type { TraceDetail } from "./analyze.ts";
import { RequestList } from "./RequestList.tsx";
import { Waterfall } from "./Waterfall.tsx";
import { Architecture } from "./Architecture.tsx";
import { Spring } from "./Spring.tsx";
import { Compare } from "./Compare.tsx";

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
  const [view, setViewState] = useState<"architecture" | "requests" | "spring">(
    () => {
      const h = new URLSearchParams(location.hash.slice(1));
      return h.get("view") === "spring" ? "spring" : h.get("trace") ? "requests" : "architecture";
    },
  );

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
    <div className="shell">
      <header className="topbar">
        <strong className="brand">Springy</strong>
        <nav className="tabs" role="tablist">
          {(["architecture", "requests", "spring"] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? "tab on" : "tab"}
                    onClick={() => setViewState(v)}>
              {v === "architecture" ? "Architecture" : v === "requests" ? "Requests" : "Spring"}
            </button>
          ))}
        </nav>
        {apps.map((c) => (
          <span key={c.app.name} className="appchip" title={`${c.beans.length} beans, ${c.mappings.length} endpoints`}>
            {c.app.name} · Java {c.app.javaVersion} · Boot {c.app.springBootVersion ?? "?"} · profiles{" "}
            {c.profiles.active.length ? c.profiles.active.join(", ") : `(default)`} · {c.mappings.length} endpoints ·{" "}
            {c.beans.filter((b) => b.kind === "application").length} app beans
          </span>
        ))}
        {apps.length === 0 && <span className="muted">No Spring app connected yet</span>}
        <span className="spacer" />
        {offline && <span className="warn">Receiver unreachable</span>}
        {stats && stats.requestsDroppedQueueFull > 0 && (
          <span className="warn" title="The receiver was overloaded and dropped some telemetry batches.">
            {stats.requestsDroppedQueueFull} batches dropped
          </span>
        )}
        <button onClick={() => api.clear().then(() => setSelected(null))}>Clear</button>
      </header>
      {view === "architecture" ? (
        <Architecture spring={spring} />
      ) : view === "spring" ? (
        <Spring spring={spring} />
      ) : (
      <main className="panes">
        <RequestList traces={traces} selected={selected} onSelect={setSelected} />
        <section className="detail">
          {detail && compareId && baseline ? (
            <Compare baseline={baseline} current={detail} onClose={() => setCompare(null)} onOpenBaseline={() => setSelected(compareId)} />
          ) : detail ? (
            <>
              <div className="cmppick">
                <label>
                  Compare with{" "}
                  <select value="" disabled={candidates.length === 0} onChange={(e) => e.target.value && setCompare(e.target.value)}>
                    <option value="">{candidates.length ? "another request to this endpoint…" : "no other request to this endpoint yet"}</option>
                    {candidates.map((t) => (
                      <option key={t.traceId} value={t.traceId}>
                        {clock(t)} · {t.durationMillis.toFixed(0)} ms · {t.status ?? "?"}
                      </option>
                    ))}
                  </select>
                </label>
                {fastest && current && fastest.durationMillis < current.durationMillis && (
                  <button onClick={() => setCompare(fastest.traceId)}>Compare with the fastest ({fastest.durationMillis.toFixed(0)} ms)</button>
                )}
              </div>
              <Waterfall trace={detail} />
            </>
          ) : (
            <div className="empty">
              {traces.length === 0
                ? "Waiting for requests. Call your app with your usual client (curl, Postman, browser)."
                : "Select a request to see where its time went."}
            </div>
          )}
        </section>
      </main>
      )}
    </div>
  );
}
