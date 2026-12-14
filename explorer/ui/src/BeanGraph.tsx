import { useMemo, useState } from "react";
import type { Bean } from "./api.ts";
import { BH, buildBeanGraph, BW, related, simpleName } from "./beanGraph.ts";

export function BeanGraph({ beans }: { beans: Bean[] }) {
  const [includeFramework, setIncludeFramework] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const g = useMemo(() => buildBeanGraph(beans, includeFramework), [beans, includeFramework]);
  const rel = useMemo(() => (selected ? related(g.edges, selected) : null), [g.edges, selected]);
  const sel = g.nodes.find((n) => n.bean.name === selected)?.bean ?? null;
  const pos = new Map(g.nodes.map((n) => [n.bean.name, n]));
  const lit = (name: string) => !rel || name === selected || rel.dependencies.has(name) || rel.dependents.has(name);
  const litEdge = (from: string, to: string) =>
    !rel || ((from === selected || rel.dependencies.has(from)) && (to === selected || rel.dependencies.has(to))) ||
    ((to === selected || rel.dependents.has(to)) && (from === selected || rel.dependents.has(from)));
  const usedBy = sel ? g.edges.filter((e) => e.to === sel.name).map((e) => e.from) : [];

  if (g.nodes.length === 0) return <div className="empty-state">No application beans found.</div>;

  return (
    <div className="beanGraph">
      <div className="toolbar">
        <label>
          <input type="checkbox" checked={includeFramework} onChange={(e) => setIncludeFramework(e.target.checked)} />{" "}
          Include framework beans the app uses directly
        </label>
        <span className="muted">Click a bean to follow its dependencies. Arrows point from a bean to what it needs.</span>
      </div>
      {g.noDependencyData && (
        <div className="gap">
          This app is running an older Springy agent, so dependencies were not captured. Restart it with the current agent to see arrows.
        </div>
      )}
      <div className="beanGraphBody">
        <div className="beanCanvas">
          <svg width={g.width} height={g.height} role="img" aria-label="Bean dependency graph">
            <defs>
              <marker id="beanArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0,0 L10,5 L0,10 z" className="arrowhead" />
              </marker>
            </defs>
            {g.edges.map((e) => {
              const a = pos.get(e.from)!, b = pos.get(e.to)!;
              const x1 = a.x + BW, y1 = a.y + BH / 2, x2 = b.x, y2 = b.y + BH / 2;
              const mx = (x1 + x2) / 2;
              return (
                <path key={`${e.from}>${e.to}`} className={litEdge(e.from, e.to) ? "bedge" : "bedge dim"}
                      d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} markerEnd="url(#beanArrow)" />
              );
            })}
            {g.nodes.map((n) => (
              <g key={n.bean.name} transform={`translate(${n.x},${n.y})`}
                 className={`bnode kind-${n.bean.kind}${n.bean.name === selected ? " selected" : ""}${lit(n.bean.name) ? "" : " dim"}`}
                 onClick={() => setSelected(n.bean.name === selected ? null : n.bean.name)}>
                <rect width={BW} height={BH} rx="6" />
                <text x="10" y="19" className="nodeTitle">{trunc(n.bean.name, 26)}</text>
                <text x="10" y="35" className="nodeSub">
                  {trunc(simpleName(n.bean.type, n.bean.name), 22)}{n.bean.proxy ? ` · ${n.bean.proxy} proxy` : ""}
                </text>
              </g>
            ))}
          </svg>
        </div>
        <aside className="beanDetail">
          {sel ? (
            <>
              <h4>{sel.name}</h4>
              <dl>
                <dt>Type</dt><dd className="mono">{sel.type ?? "unknown"}</dd>
                <dt>Scope</dt><dd>{sel.scope}</dd>
                <dt>Kind</dt><dd>{sel.kind}</dd>
                <dt>Proxy</dt><dd>{sel.proxy ? `${sel.proxy} (calls pass through a Spring proxy)` : "none"}</dd>
              </dl>
              <h4>Needs ({(sel.dependsOn ?? []).length})</h4>
              <ul className="plain mono">{(sel.dependsOn ?? []).map((d) => <li key={d}>{d}</li>)}</ul>
              <h4>Used by ({usedBy.length})</h4>
              <ul className="plain mono">{usedBy.map((d) => <li key={d}>{d}</li>)}</ul>
            </>
          ) : (
            <div className="muted">Select a bean.</div>
          )}
        </aside>
      </div>
    </div>
  );
}

const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
