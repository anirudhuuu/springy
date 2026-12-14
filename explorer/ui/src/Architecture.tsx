import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Background, BaseEdge, EdgeLabelRenderer, getBezierPath, Handle, Position, ReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MethodBadge } from "@/components/method-badge";
import { Badge } from "@/components/ui/badge";
import { CaretDownIcon } from "@phosphor-icons/react";
import { api, poolAlert, type Graph, type GraphEdge, type GraphNode, type PoolUsage, type SpringContext } from "./api.ts";
import { Runtime } from "./Runtime.tsx";
import { layout, NODE_H, NODE_W, type Placed } from "./layout.ts";
import { isAppMapping } from "./endpoints.ts";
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

export function Architecture(props: { spring: Record<string, SpringContext[]>; demo?: boolean }) {
  const [graph, setGraph] = useState<Graph | null>(null);
  // A demo shows its whole recording, which may be older than any live window.
  const [picked, setPicked] = useState<number | null>(null);
  const minutes = picked ?? (props.demo ? 0 : 15);
  const setMinutes = (m: number) => setPicked(m);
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

  // Open on the app itself, so the side panel has something to explain. Only once: if the reader clears
  // the selection, it stays cleared.
  const autoPicked = useRef(false);
  useEffect(() => {
    if (autoPicked.current || selected || !placed) return;
    autoPicked.current = true;
    const app = placed.nodes.find((n) => n.type === "service");
    if (app) setSelected(app.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placed, selected]);
  const hasApp = !!placed?.nodes.some((n) => n.type === "service");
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
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
      <div className="flex min-h-[60vh] min-w-0 flex-1 flex-col p-3 md:min-h-0">
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <label className="flex items-center gap-2">
            Time
            <Select value={minutes} onValueChange={(v) => v != null && setMinutes(Number(v))} clearable={false}>
              <SelectTrigger size="sm" className="w-44" aria-label="Time range"><SelectValue /></SelectTrigger>
              <SelectContent>
                {RANGES.map((r) => <SelectItem key={r.minutes} value={r.minutes}>{r.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <label className="flex items-center gap-2">
            App
            <Select value={app} onValueChange={(v) => setApp(v ?? "")} clearable={false}>
              <SelectTrigger size="sm" className="w-44" aria-label="Application"><SelectValue placeholder="All apps" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">All apps</SelectItem>
                {apps.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <span className="text-muted-foreground">
            Only what was observed. Things never called are not shown; that does not mean they are broken.
          </span>
        </div>
        {hasApp && (
          <p className="mb-2 rounded-sm border bg-card px-3 py-2 text-xs text-muted-foreground">
            <strong className="font-semibold text-foreground">Start here:</strong> your app (test-app) is open on the right, with its endpoints and calls.
            Click an arrow to see how fast those calls were, or open <strong className="font-semibold text-foreground">Requests</strong> to inspect a single request.
          </p>
        )}
        {placed && placed.nodes.length > 0 ? (
          <div data-tour="graph" className="min-h-0 flex-1 overflow-hidden rounded-none border bg-card" role="img" aria-label="Observed architecture">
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
            No traffic in this time range yet. Use your app (a browser, curl or a test) and the boxes will appear here.
          </div>
        )}
      </div>
      <aside data-tour="inspector" className="h-[55vh] w-full shrink-0 overflow-auto border-t bg-card px-4 py-3 md:h-auto md:w-[380px] md:border-t-0 md:border-l">
        {sel ? (
          <Inspector n={sel} graph={graph!} spring={props.spring} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-muted-foreground">
            <p className="text-sm font-medium text-foreground">Nothing selected</p>
            <p className="max-w-[16rem] text-xs leading-relaxed">Click a box to see its endpoints and what it talks to. Click an arrow to see how fast those calls were.</p>
          </div>
        )}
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
        ? `${s.requests} req · p95 ${f(s.p95Ms ?? 0)} ms${s.errors ? ` · ${s.errors} ${s.errors === 1 ? "error" : "errors"}` : ""}`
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

const CAP = 6;

function Inspector({ n, graph, spring }: { n: Placed; graph: Graph; spring: Record<string, SpringContext[]> }) {
  const incoming = graph.edges.filter((e) => e.to === n.id);
  const outgoing = graph.edges.filter((e) => e.from === n.id);
  const label = (id: string) => graph.nodes.find((x) => x.id === id)?.label ?? id;
  const ctx = n.type === "service" ? spring[n.label]?.find((c) => c.context.parentId === null) : undefined;
  const tiles = tilesFor(n, incoming);

  return (
    <div className="flex flex-col gap-4">
      <header className="min-w-0">
        <div className="text-[0.6875rem] font-semibold tracking-widest text-muted-foreground uppercase">{TYPE_LABEL[n.type]}</div>
        <h3 className="mt-0.5 truncate font-mono text-sm font-semibold" title={n.label}>{n.label}</h3>
        {ctx && (
          <p className="mt-1 text-xs text-muted-foreground">
            Java {ctx.app.javaVersion} · Boot {ctx.app.springBootVersion ?? "?"} · {ctx.profiles.active.length ? ctx.profiles.active.join(", ") : "default profile"}
          </p>
        )}
      </header>

      {tiles.length > 0 && (
        <dl className="grid grid-cols-2 gap-px overflow-hidden border bg-border">
          {tiles.map((t) => (
            <div key={t.label} className="bg-card px-3 py-2">
              <dt className="text-[0.625rem] font-semibold tracking-widest text-muted-foreground uppercase">{t.label}</dt>
              <dd className={cn("mt-0.5 text-base font-semibold tabular-nums", t.bad && "text-destructive")}>{t.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {n.type === "service" && (
        <Section title="Runtime" defaultOpen={false}>
          <Runtime service={n.label} />
        </Section>
      )}

      {ctx && (
        <Section title="Endpoints" count={ctx.mappings.filter(isAppMapping).length}>
          <Capped items={[...ctx.mappings].filter(isAppMapping).sort((a, b) => (callsFor(b, n.stats.routes) - callsFor(a, n.stats.routes)) || a.patterns[0].localeCompare(b.patterns[0]))}>
            {(m) => {
              const calls = callsFor(m, n.stats.routes);
              return (
                <div className="flex items-start gap-2 py-1.5">
                  <MethodBadge method={m.methods[0] ?? "ANY"} className="mt-px" />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-xs break-all">{m.patterns.join(", ")}</div>
                    <div className="truncate text-[0.6875rem] text-muted-foreground" title={m.handler}>{m.handler.split(".").pop()}</div>
                  </div>
                  <span className={cn("shrink-0 text-xs tabular-nums", calls ? "" : "text-muted-foreground")}>{calls ? `${calls}×` : "not called"}</span>
                </div>
              );
            }}
          </Capped>
        </Section>
      )}

      {ctx && (
        <Section title="Application beans" count={ctx.beans.filter((b) => b.kind === "application").length} defaultOpen={false}>
          <Capped items={ctx.beans.filter((b) => b.kind === "application")}>
            {(b) => (
              <div className="flex items-baseline justify-between gap-2 py-1 text-xs">
                <span className="truncate font-mono">{b.name}</span>
                <span className="shrink-0 truncate text-[0.6875rem] text-muted-foreground">{b.type?.split(".").pop()}</span>
              </div>
            )}
          </Capped>
        </Section>
      )}

      {outgoing.length > 0 && (
        <Section title="Calls out" count={outgoing.length}>
          {outgoing.map((e) => <EdgeRow key={e.to + e.type} e={e} other={label(e.to)} />)}
        </Section>
      )}
      {incoming.length > 0 && (
        <Section title="Called by" count={incoming.length}>
          {incoming.map((e) => <EdgeRow key={e.from + e.type} e={e} other={label(e.from)} />)}
        </Section>
      )}
    </div>
  );
}

function tilesFor(n: Placed, incoming: GraphEdge[]): { label: string; value: string; bad?: boolean }[] {
  if (n.type === "service") {
    const s = n.stats;
    return [
      { label: "Requests", value: String(s.requests ?? 0) },
      { label: "p95", value: `${f(s.p95Ms ?? 0)} ms` },
      { label: "Errors", value: String(s.errors ?? 0), bad: !!s.errors },
      { label: "Per minute", value: f(s.ratePerMin ?? 0) },
    ];
  }
  if (incoming.length === 0) return [];
  const count = incoming.reduce((t, e) => t + e.count, 0);
  const errors = incoming.reduce((t, e) => t + e.errors, 0);
  const p95 = Math.max(...incoming.map((e) => e.p95Ms));
  return [
    { label: "Calls", value: String(count) },
    { label: "p95", value: `${f(p95)} ms` },
    { label: "Errors", value: String(errors), bad: errors > 0 },
  ];
}

function Section({ title, count, defaultOpen = true, children }: { title: string; count?: number; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-t pt-3">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
        <span className="text-[0.6875rem] font-semibold tracking-widest text-muted-foreground uppercase">
          {title}{count != null && <span className="ml-1.5 tabular-nums">{count}</span>}
        </span>
        <CaretDownIcon className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="mt-2">{children}</div>}
    </section>
  );
}

function Capped<T>({ items, children }: { items: T[]; children: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, CAP);
  if (items.length === 0) return <p className="text-xs text-muted-foreground">None.</p>;
  return (
    <div className="divide-y">
      {shown.map((item, i) => <div key={i}>{children(item)}</div>)}
      {items.length > CAP && (
        <button type="button" onClick={() => setAll(!all)} className="pt-2 text-xs font-medium text-primary hover:underline">
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}

function EdgeRow({ e, other }: { e: GraphEdge; other: string }) {
  const [open, setOpen] = useState(false);
  const alert = e.errors > 0 || poolAlert(e.pool);
  return (
    <div className="border-b last:border-b-0">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex w-full items-center gap-2 py-2 text-left outline-none focus-visible:bg-muted">
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium">{other}</div>
          <div className="text-[0.6875rem] text-muted-foreground tabular-nums">
            {e.count} · p50 {f(e.p50Ms)} ms · p95 {f(e.p95Ms)} ms
            {e.background > 0 && ` · ${e.background} outside requests`}
          </div>
        </div>
        {e.errors > 0 && <Badge variant="destructive">{e.errors} err</Badge>}
        {poolAlert(e.pool) && <Badge variant="destructive">pool</Badge>}
        <CaretDownIcon className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-2 pb-3 text-xs">
          {e.pool && (
            <p className={cn("text-[0.6875rem]", alert ? "text-destructive" : "text-muted-foreground")}>
              Connection pool {e.pool.name}: {e.pool.used ?? "?"}/{e.pool.max ?? "?"} in use · peak {e.pool.usedPeak ?? "?"}
              {e.pool.pendingPeak ? ` · up to ${e.pool.pendingPeak} waited for a connection` : " · nobody waited"}
            </p>
          )}
          {e.top.length > 0 && (
            <ul className="divide-y rounded-none border">
              {e.top.slice(0, 5).map((o) => (
                <li key={o.operation} className="flex items-center gap-2 px-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate font-mono text-[0.6875rem]" title={o.operation}>{o.operation}</span>
                  <span className="tabular-nums text-muted-foreground">{o.count}×</span>
                  <span className="w-20 text-right tabular-nums text-muted-foreground">p95 {f(o.p95Ms)} ms</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** Observed calls for a registered mapping, from the app's own server spans ("METHOD route" → count). */
function callsFor(m: SpringContext["mappings"][number], routes: Record<string, number> | undefined): number {
  let n = 0;
  for (const [op, count] of Object.entries(routes ?? {})) {
    const [verb, route] = op.split(" ");
    if (m.patterns.includes(route) && (m.methods.length === 0 || m.methods.includes(verb))) n += count;
  }
  return n;
}
