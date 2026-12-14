import { useMemo, useState } from "react";
import { Background, BaseEdge, Handle, MarkerType, Position, ReactFlow, getBezierPath, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { Bean } from "./api.ts";
import { BH, buildBeanGraph, BW, related, simpleName } from "./beanGraph.ts";
import { cn } from "@/lib/utils";

interface BeanNodeData extends Record<string, unknown> {
  bean: Bean;
  selected: boolean;
  dim: boolean;
}
type BeanFlowNode = Node<BeanNodeData, "bean">;
type BeanFlowEdge = Edge<{ dim: boolean }, "bean">;

const nodeTypes = { bean: BeanNodeView };
const edgeTypes = { bean: BeanEdgeView };

export function BeanGraph({ beans }: { beans: Bean[] }) {
  const [includeFramework, setIncludeFramework] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const g = useMemo(() => buildBeanGraph(beans, includeFramework), [beans, includeFramework]);
  const rel = useMemo(() => (selected ? related(g.edges, selected) : null), [g.edges, selected]);
  const sel = g.nodes.find((n) => n.bean.name === selected)?.bean ?? null;
  const lit = (name: string) => !rel || name === selected || rel.dependencies.has(name) || rel.dependents.has(name);
  const litEdge = (from: string, to: string) =>
    !rel || ((from === selected || rel.dependencies.has(from)) && (to === selected || rel.dependencies.has(to))) ||
    ((to === selected || rel.dependents.has(to)) && (from === selected || rel.dependents.has(from)));
  const usedBy = sel ? g.edges.filter((e) => e.to === sel.name).map((e) => e.from) : [];

  const nodes: BeanFlowNode[] = useMemo(
    () =>
      g.nodes.map((n) => ({
        id: n.bean.name,
        type: "bean",
        position: { x: n.x, y: n.y },
        data: { bean: n.bean, selected: n.bean.name === selected, dim: !lit(n.bean.name) },
        draggable: false,
        selectable: false,
      })),
    // lit() closes over rel and selected; those are the real inputs
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [g.nodes, selected, rel],
  );
  const edges: BeanFlowEdge[] = useMemo(
    () =>
      g.edges.map((e) => ({
        id: `${e.from}>${e.to}`,
        source: e.from,
        target: e.to,
        type: "bean",
        data: { dim: !litEdge(e.from, e.to) },
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "var(--stroke-strong)" },
        selectable: false,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [g.edges, selected, rel],
  );

  if (g.nodes.length === 0) return <div className="rounded-none border bg-card p-6 text-center text-muted-foreground">No application beans found.</div>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={includeFramework} onChange={(e) => setIncludeFramework(e.target.checked)} className="accent-primary" />
          Include framework beans the app uses directly
        </label>
        <span className="text-muted-foreground">Click a bean to follow its dependencies. Arrows point from a bean to what it needs.</span>
      </div>
      {g.noDependencyData && (
        <div className="gap">
          This app is running an older Springy agent, so dependencies were not captured. Restart it with the current agent to see arrows.
        </div>
      )}
      <div className="grid h-[70vh] grid-rows-[minmax(0,1fr)_minmax(0,40%)] grid-cols-1 border bg-card md:h-[640px] md:grid-rows-none md:grid-cols-[1fr_300px] " role="img" aria-label="Bean dependency graph">
        <div className="h-full min-w-0">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodeClick={(_, n) => setSelected(n.id === selected ? null : n.id)}
            onPaneClick={() => setSelected(null)}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            defaultViewport={{ x: 16, y: 16, zoom: 0.8 }}
            minZoom={0.3}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} size={1} />
          </ReactFlow>
        </div>
        <aside className="overflow-auto border-t px-4 py-3 md:border-t-0 md:border-l">
          {sel ? (
            <>
              <h4 className="mb-1 font-mono text-sm break-all">{sel.name}</h4>
              <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted-foreground">Type</dt><dd className="font-mono break-all">{sel.type ?? "unknown"}</dd>
                <dt className="text-muted-foreground">Scope</dt><dd>{sel.scope}</dd>
                <dt className="text-muted-foreground">Kind</dt><dd>{sel.kind}</dd>
                <dt className="text-muted-foreground">Proxy</dt><dd>{sel.proxy ? `${sel.proxy} (calls pass through a Spring proxy)` : "none"}</dd>
              </dl>
              <h4 className="mt-4 mb-1 text-[0.6875rem] font-semibold tracking-widest text-muted-foreground uppercase">Needs ({(sel.dependsOn ?? []).length})</h4>
              <ul className="font-mono text-xs">{(sel.dependsOn ?? []).map((d) => <li key={d}>{d}</li>)}</ul>
              <h4 className="mt-4 mb-1 text-[0.6875rem] font-semibold tracking-widest text-muted-foreground uppercase">Used by ({usedBy.length})</h4>
              <ul className="font-mono text-xs">{usedBy.map((d) => <li key={d}>{d}</li>)}</ul>
            </>
          ) : (
            <div className="text-muted-foreground">Select a bean.</div>
          )}
        </aside>
      </div>
    </div>
  );
}

function BeanNodeView({ data }: NodeProps<BeanFlowNode>) {
  const { bean, selected, dim } = data;
  const kindTint =
    bean.kind === "application" ? "bg-primary/5" : bean.kind === "framework" ? "bg-amber-500/10" : "bg-muted";
  return (
    <div
      style={{ width: BW, height: BH }}
      className={cn("border px-2.5 py-1 shadow-sm transition-opacity", kindTint, selected ? "border-2 border-primary" : "border-border", dim && "opacity-25")}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="!size-1.5 !border-0 !bg-muted-foreground" />
      <div className="truncate text-xs font-semibold">{trunc(bean.name, 26)}</div>
      <div className="truncate font-mono text-[0.6875rem] text-muted-foreground">
        {trunc(simpleName(bean.type, bean.name), 22)}{bean.proxy ? ` · ${bean.proxy} proxy` : ""}
      </div>
      <Handle type="source" position={Position.Right} isConnectable={false} className="!size-1.5 !border-0 !bg-muted-foreground" />
    </div>
  );
}

function BeanEdgeView({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }: EdgeProps<BeanFlowEdge>) {
  const [path] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  return (
    <BaseEdge id={id} path={path} markerEnd={markerEnd}
      style={{ stroke: "var(--stroke-strong)", strokeWidth: 1.4, opacity: data?.dim ? 0.12 : 1 }} />
  );
}

const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
