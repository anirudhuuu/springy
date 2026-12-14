import type { Bean } from "./api.ts";

export interface BeanNode {
  bean: Bean;
  col: number;
  x: number;
  y: number;
}
export interface BeanEdge { from: string; to: string }
export interface BeanGraph {
  nodes: BeanNode[];
  edges: BeanEdge[];
  width: number;
  height: number;
  /** True when the agent that sent this metadata predates dependency capture. */
  noDependencyData: boolean;
}

export const BW = 210;
export const BH = 46;
const COL_GAP = 90;
const ROW_GAP = 16;

export const simpleName = (type: string | null, name: string) =>
  type ? type.slice(type.lastIndexOf(".") + 1).replace(/\$.*/, "") || name : name;

/**
 * Application beans, plus (optionally) the framework beans they use directly.
 * Left to right: beans nobody depends on (controllers) first, their dependencies after.
 */
export function buildBeanGraph(beans: Bean[], includeFramework: boolean): BeanGraph {
  const byName = new Map(beans.map((b) => [b.name, b]));
  const app = beans.filter((b) => b.kind === "application");
  const keep = new Set(app.map((b) => b.name));
  if (includeFramework) {
    for (const b of app) for (const d of b.dependsOn ?? []) if (byName.has(d)) keep.add(d);
  }
  const edges: BeanEdge[] = [];
  for (const name of keep) {
    for (const d of byName.get(name)?.dependsOn ?? []) {
      if (keep.has(d) && d !== name) edges.push({ from: name, to: d });
    }
  }
  const noDependencyData = app.length > 0 && app.every((b) => b.dependsOn === undefined);

  const depth = new Map<string, number>([...keep].map((n) => [n, 0]));
  for (let pass = 0; pass < keep.size; pass++) {
    let changed = false;
    for (const e of edges) {
      const d = (depth.get(e.from) ?? 0) + 1;
      if (d > (depth.get(e.to) ?? 0) && d < keep.size) { depth.set(e.to, d); changed = true; }
    }
    if (!changed) break;
  }

  const cols = new Map<number, Bean[]>();
  for (const name of [...keep].sort()) {
    const b = byName.get(name)!;
    const c = depth.get(name) ?? 0;
    cols.set(c, [...(cols.get(c) ?? []), b]);
  }
  const tallest = Math.max(1, ...[...cols.values()].map((l) => l.length));
  const height = tallest * (BH + ROW_GAP) + ROW_GAP;
  const nodes: BeanNode[] = [];
  for (const [c, list] of cols) {
    const colH = list.length * (BH + ROW_GAP) - ROW_GAP;
    list.forEach((bean, i) =>
      nodes.push({ bean, col: c, x: 16 + c * (BW + COL_GAP), y: (height - colH) / 2 + i * (BH + ROW_GAP) }));
  }
  const width = 32 + (Math.max(0, ...nodes.map((n) => n.col)) + 1) * (BW + COL_GAP) - COL_GAP;
  return { nodes, edges, width, height, noDependencyData };
}

/** Everything reachable from `name` following dependencies (down) and dependents (up). */
export function related(edges: BeanEdge[], name: string) {
  const walk = (next: (e: BeanEdge) => [string, string]) => {
    const seen = new Set<string>();
    const stack = [name];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const e of edges) {
        const [a, b] = next(e);
        if (a === cur && !seen.has(b)) { seen.add(b); stack.push(b); }
      }
    }
    return seen;
  };
  return {
    dependencies: walk((e) => [e.from, e.to]),
    dependents: walk((e) => [e.to, e.from]),
  };
}
