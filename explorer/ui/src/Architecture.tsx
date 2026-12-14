import { useEffect, useMemo, useState } from "react";
import { NativeSelect } from "@/components/native-select";
import { api, poolAlert, type Graph, type GraphEdge, type GraphNode, type SpringContext } from "./api.ts";
import { Runtime } from "./Runtime.tsx";
import { layout, NODE_H, NODE_W, type Placed } from "./layout.ts";

const RANGES = [
  { label: "Last 5 min", minutes: 5 },
  { label: "Last 15 min", minutes: 15 },
  { label: "Last hour", minutes: 60 },
  { label: "Everything recorded", minutes: 0 },
];

const TYPE_LABEL: Record<GraphNode["type"], string> = {
  clients: "Callers",
  service: "Spring app",
  database: "Database",
  "external-http": "External HTTP",
  messaging: "Messaging",
};

const f = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

export function Architecture(props: { spring: Record<string, SpringContext[]> }) {
  const [graph, setGraph] = useState<Graph | null>(null);
  const [minutes, setMinutes] = useState(15);
  const [app, setApp] = useState("");
  const [selected, setSelectedState] = useState<string | null>(
    () => new URLSearchParams(location.hash.slice(1)).get("node"),
  );
  const setSelected = (id: string | null) => {
    setSelectedState(id);
    history.replaceState(null, "", id ? `#node=${encodeURIComponent(id)}` : location.pathname);
  };

  useEffect(() => {
    let alive = true;
    const tick = () => api.graph(minutes, app).then((g) => alive && setGraph(g)).catch(() => {});
    tick();
    const id = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [minutes, app]);

  const placed = useMemo(() => (graph ? layout(graph) : null), [graph]);
  const apps = Object.keys(props.spring);
  const sel = placed?.nodes.find((n) => n.id === selected) ?? null;

  return (
    <div className="arch">
      <div className="archMain">
        <div className="toolbar">
          <label>
            Time{" "}
            <NativeSelect value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {RANGES.map((r) => (
                <option key={r.minutes} value={r.minutes}>{r.label}</option>
              ))}
            </NativeSelect>
          </label>
          <label>
            App{" "}
            <NativeSelect value={app} onChange={(e) => setApp(e.target.value)}>
              <option value="">All apps</option>
              {apps.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </NativeSelect>
          </label>
          <span className="muted">
            Only what was observed. Things never called are not shown; that does not mean they are broken.
          </span>
        </div>
        {placed && placed.nodes.length > 0 ? (
          <svg width={placed.width} height={placed.height} role="img" aria-label="Observed architecture">
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0,0 L10,5 L0,10 z" className="arrowhead" />
              </marker>
            </defs>
            {graph!.edges.map((e) => (
              <EdgeView key={e.from + e.to + e.type} e={e} nodes={placed.nodes}
                        onClick={() => setSelected(e.to)} />
            ))}
            {placed.nodes.map((n) => (
              <NodeView key={n.id} n={n} selected={n.id === selected} onClick={() => setSelected(n.id)}
                        poolWarning={graph!.edges.find((e) => e.to === n.id && poolAlert(e.pool))?.pool ?? null} />
            ))}
          </svg>
        ) : (
          <div className="empty">Nothing observed yet in this time range. Send a request to your app.</div>
        )}
      </div>
      <aside className="inspector">
        {sel ? <Inspector n={sel} graph={graph!} spring={props.spring} /> : <div className="muted">Select a node to inspect it.</div>}
      </aside>
    </div>
  );
}

function NodeView({ n, selected, onClick, poolWarning }: {
  n: Placed; selected: boolean; onClick: () => void; poolWarning: import("./api.ts").PoolUsage | null;
}) {
  const s = n.stats;
  const sub = poolWarning
    ? `⚠ pool ${poolWarning.usedPeak ?? "?"}/${poolWarning.max ?? "?"}${poolWarning.pendingPeak ? ` · ${poolWarning.pendingPeak} waiting` : ""}`
    :
    n.type === "service"
      ? s.requests
        ? `${s.requests} req · p95 ${f(s.p95Ms ?? 0)} ms${s.errors ? ` · ${s.errors} errors` : ""}`
        : "connected, no requests yet"
      : TYPE_LABEL[n.type];
  return (
    <g className={`node node-${n.type}${selected ? " selected" : ""}${s.errors || poolWarning ? " hasErr" : ""}`}
       transform={`translate(${n.x},${n.y})`} onClick={onClick} tabIndex={0}
       onKeyDown={(e) => e.key === "Enter" && onClick()} role="button" aria-label={`${TYPE_LABEL[n.type]} ${n.label}`}>
      <rect width={NODE_W} height={NODE_H} rx={8} />
      <text x={12} y={23} className="nodeTitle">{n.label.length > 24 ? n.label.slice(0, 23) + "…" : n.label}</text>
      <text x={12} y={43} className={poolWarning ? "nodeSub warnText" : "nodeSub"}>{sub}</text>
    </g>
  );
}

function EdgeView({ e, nodes, onClick }: { e: GraphEdge; nodes: Placed[]; onClick: () => void }) {
  const a = nodes.find((n) => n.id === e.from);
  const b = nodes.find((n) => n.id === e.to);
  if (!a || !b) return null;
  const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2;
  const mx = (x1 + x2) / 2;
  const unit = e.type === "database" ? "queries" : e.type === "messaging" ? "messages" : "calls";
  const backgroundOnly = e.fromRequests === 0;
  return (
    <g className={`edge${e.errors || poolAlert(e.pool) ? " edgeErr" : ""}${backgroundOnly ? " edgeBg" : ""}`} onClick={onClick}>
      <path d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} markerEnd="url(#arrow)" />
      <text x={x2 - 12} y={y2 - 7} textAnchor="end">
        {e.count} {unit} · p95 {f(e.p95Ms)} ms{e.errors ? ` · ${e.errors} err` : ""}{backgroundOnly ? " · background" : ""}
        {e.pool && e.pool.max != null ? ` · pool ${e.pool.usedPeak ?? 0}/${e.pool.max}` : ""}
      </text>
    </g>
  );
}

function Inspector({ n, graph, spring }: { n: Placed; graph: Graph; spring: Record<string, SpringContext[]> }) {
  const incoming = graph.edges.filter((e) => e.to === n.id);
  const outgoing = graph.edges.filter((e) => e.from === n.id);
  const label = (id: string) => graph.nodes.find((x) => x.id === id)?.label ?? id;
  const ctx = n.type === "service" ? spring[n.label]?.find((c) => c.context.parentId === null) : undefined;
  return (
    <div>
      <div className="muted">{TYPE_LABEL[n.type]}</div>
      <h3 className="inspTitle">{n.label}</h3>
      {n.type === "service" && (
        <p>
          {n.stats.requests ?? 0} requests · p95 {f(n.stats.p95Ms ?? 0)} ms · {n.stats.errors ?? 0} errors ·{" "}
          {f(n.stats.ratePerMin ?? 0)}/min
        </p>
      )}
      {n.type === "service" && <Runtime service={n.label} />}
      {ctx && (
        <>
          <p className="muted">
            Java {ctx.app.javaVersion} · Boot {ctx.app.springBootVersion} · profiles{" "}
            {ctx.profiles.active.length ? ctx.profiles.active.join(", ") : "(default)"}
          </p>
          <h4>Endpoints ({ctx.mappings.length})</h4>
          <table className="ops">
            <tbody>
              {[...ctx.mappings]
                .sort((a, b) => a.patterns[0].localeCompare(b.patterns[0]) || a.methods.join().localeCompare(b.methods.join()))
                .map((m, i) => {
                  const calls = callsTo(m, n.stats.routes ?? {});
                  return (
                    <tr key={i} className={calls ? "" : "muted"}>
                      <td className="mono">
                        {(m.methods.join(",") || "ANY").padEnd(6)} {m.patterns.join(", ")}
                        <div className="muted">→ {m.handler.split(".").pop()}</div>
                      </td>
                      <td className="num">{calls ? `${calls}×` : "not called"}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          <h4>Application beans</h4>
          <ul className="plain mono">
            {ctx.beans.filter((b) => b.kind === "application").map((b) => (
              <li key={b.name}>{b.name} <span className="muted">{b.type?.split(".").pop()}</span></li>
            ))}
          </ul>
        </>
      )}
      {outgoing.length > 0 && <h4>Calls out</h4>}
      {outgoing.map((e) => <EdgeDetail key={e.to + e.type} e={e} other={label(e.to)} />)}
      {incoming.length > 0 && <h4>Called by</h4>}
      {incoming.map((e) => <EdgeDetail key={e.from + e.type} e={e} other={label(e.from)} />)}
    </div>
  );
}

/** Observed calls for a registered mapping, from the app's own server spans ("METHOD route" → count). */
function callsTo(m: SpringContext["mappings"][number], routes: Record<string, number>): number {
  let n = 0;
  for (const [op, count] of Object.entries(routes)) {
    const [verb, route] = op.split(" ");
    if (m.patterns.includes(route) && (m.methods.length === 0 || m.methods.includes(verb))) n += count;
  }
  return n;
}

function EdgeDetail({ e, other }: { e: GraphEdge; other: string }) {
  return (
    <div className="edgeDetail">
      <div>
        <strong>{other}</strong> · {e.count} · p50 {f(e.p50Ms)} ms · p95 {f(e.p95Ms)} ms
        {e.errors > 0 && <span className="tag errtag">{e.errors} errors</span>}
        {e.background > 0 && <span className="tag">{e.background} outside requests</span>}
      </div>
      {e.pool && (
        <div className={poolAlert(e.pool) ? "poolLine warn" : "poolLine"}>
          Connection pool {e.pool.name}: {e.pool.used ?? "?"}/{e.pool.max ?? "?"} in use now · peak {e.pool.usedPeak ?? "?"}
          {e.pool.pendingPeak ? ` · up to ${e.pool.pendingPeak} requests waited for a connection` : " · nobody waited"}
        </div>
      )}
      <table className="ops">
        <tbody>
          {e.top.map((o) => (
            <tr key={o.operation}>
              <td className="mono">{o.operation}</td>
              <td className="num">{o.count}×</td>
              <td className="num">p95 {f(o.p95Ms)} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
