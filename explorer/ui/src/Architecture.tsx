import { useEffect, useMemo, useState } from "react";
import { Background, BaseEdge, EdgeLabelRenderer, getBezierPath, Handle, Position, ReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { NativeSelect } from "@/components/native-select";
import { api, poolAlert, type Graph, type GraphEdge, type GraphNode, type PoolUsage, type SpringContext } from "./api.ts";
import { Runtime } from "./Runtime.tsx";
import { layout, NODE_H, NODE_W, type Placed } from "./layout.ts";
import { cn } from "@/lib/utils";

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

const TYPE_TINT: Record<GraphNode["type"], string> = {
  clients: "bg-muted border-dashed",
  service: "bg-card",
  database: "bg-amber-500/10",
  "external-http": "bg-cyan-500/10",
  messaging: "bg-pink-500/10",
};

const f = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

interface ArchNodeData extends Record<string, unknown> {
  placed: Placed;
  selected: boolean;
  warning: PoolUsage | null;
}
type ArchNode = Node<ArchNodeData, "arch">;

interface ArchEdgeData extends Record<string, unknown> {
  e: GraphEdge;
}
type ArchEdge = Edge<ArchEdgeData, "arch">;

const nodeTypes = { arch: ArchNodeView };
const edgeTypes = { arch: ArchEdgeView };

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

  const flowNodes: ArchNode[] = useMemo(
    () =>
      (placed?.nodes ?? []).map((n) => ({
        id: n.id,
        type: "arch",
        position: { x: n.x, y: n.y },
        data: {
          placed: n,
          selected: n.id === selected,
          warning: graph?.edges.find((e) => e.to === n.id && poolAlert(e.pool))?.pool ?? null,
        },
        draggable: false,
        selectable: false,
      })),
    [placed, graph, selected],
  );
  const flowEdges: ArchEdge[] = useMemo(
    () =>
      (graph?.edges ?? []).map((e) => ({
        id: `${e.from}>${e.to}:${e.type}`,
        source: e.from,
        target: e.to,
        type: "arch",
        data: { e },
        selectable: false,
      })),
    [graph],
  );

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col p-3">
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <label className="flex items-center gap-2">
            Time
            <NativeSelect value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {RANGES.map((r) => (
                <option key={r.minutes} value={r.minutes}>{r.label}</option>
              ))}
            </NativeSelect>
          </label>
          <label className="flex items-center gap-2">
            App
            <NativeSelect value={app} onChange={(e) => setApp(e.target.value)}>
              <option value="">All apps</option>
              {apps.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </NativeSelect>
          </label>
          <span className="text-muted-foreground">
            Only what was observed. Things never called are not shown; that does not mean they are broken.
          </span>
        </div>
        {placed && placed.nodes.length > 0 ? (
          <div className="min-h-0 flex-1 overflow-hidden rounded-none border bg-card" role="img" aria-label="Observed architecture">
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodeClick={(_, n) => setSelected(n.id)}
              onEdgeClick={(_, e) => setSelected((e as ArchEdge).target)}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              fitView
              fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
              minZoom={0.2}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={24} size={1} />
            </ReactFlow>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            Nothing observed yet in this time range. Send a request to your app.
          </div>
        )}
      </div>
      <aside className="w-[380px] shrink-0 overflow-auto border-l bg-card px-4 py-3">
        {sel ? <Inspector n={sel} graph={graph!} spring={props.spring} /> : <div className="text-muted-foreground">Select a node to inspect it.</div>}
      </aside>
    </div>
  );
}

function ArchNodeView({ data }: NodeProps<ArchNode>) {
  const { placed: n, selected, warning } = data;
  const s = n.stats;
  const sub = warning
    ? `⚠ pool ${warning.usedPeak ?? "?"}/${warning.max ?? "?"}${warning.pendingPeak ? ` · ${warning.pendingPeak} waiting` : ""}`
    : n.type === "service"
      ? s.requests
        ? `${s.requests} req · p95 ${f(s.p95Ms ?? 0)} ms${s.errors ? ` · ${s.errors} errors` : ""}`
        : "connected, no requests yet"
      : TYPE_LABEL[n.type];
  const bad = !!(s.errors || warning);
  return (
    <div
      role="button"
      aria-label={`${TYPE_LABEL[n.type]} ${n.label}`}
      style={{ width: NODE_W, height: NODE_H }}
      className={cn(
        "flex cursor-pointer flex-col justify-center gap-0.5 border px-3 text-left shadow-sm transition-colors",
        TYPE_TINT[n.type],
        selected ? "border-2 border-primary" : bad ? "border-red-500" : "border-border",
      )}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="!size-1.5 !border-0 !bg-muted-foreground" />
      <span className="truncate text-xs font-semibold">{n.label.length > 24 ? n.label.slice(0, 23) + "…" : n.label}</span>
      <span className={cn("truncate text-[0.6875rem] text-muted-foreground", warning && "font-semibold text-destructive")}>{sub}</span>
      <Handle type="source" position={Position.Right} isConnectable={false} className="!size-1.5 !border-0 !bg-muted-foreground" />
    </div>
  );
}

function ArchEdgeView({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }: EdgeProps<ArchEdge>) {
  const e = data!.e;
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const unit = e.type === "database" ? "queries" : e.type === "messaging" ? "messages" : "calls";
  const bg = e.fromRequests === 0;
  const alert = !!(e.errors || poolAlert(e.pool));
  const label = `${e.count} ${unit} · p95 ${f(e.p95Ms)} ms${e.errors ? ` · ${e.errors} err` : ""}${bg ? " · background" : ""}${
    e.pool && e.pool.max != null ? ` · pool ${e.pool.usedPeak ?? 0}/${e.pool.max}` : ""}`;
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{ stroke: alert ? "var(--destructive)" : "var(--stroke-strong)", strokeWidth: 1.6, strokeDasharray: bg ? "5 4" : undefined }}
      />
      <EdgeLabelRenderer>
        <div
          style={{ transform: `translate(-100%, -120%) translate(${targetX - 12}px, ${targetY}px)`, position: "absolute", pointerEvents: "none" }}
          className={cn("whitespace-nowrap rounded-none bg-background/90 px-1 text-[0.6875rem]", alert && "font-semibold text-destructive")}
        >
          {label}
        </div>
      </EdgeLabelRenderer>
    </>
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
