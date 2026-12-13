import type { Graph, GraphNode } from "./api.ts";

export interface Placed extends GraphNode {
  x: number;
  y: number;
  col: number;
}

export const NODE_W = 190;
export const NODE_H = 58;
const COL_GAP = 240;
const ROW_GAP = 34;

/**
 * Left-to-right layers: clients, then apps ordered by call depth, then leaf dependencies.
 * Deterministic, so the picture does not jump between refreshes.
 */
export function layout(g: Graph): { nodes: Placed[]; width: number; height: number } {
  const services = g.nodes.filter((n) => n.type === "service").map((n) => n.id);
  const depth = new Map<string, number>(services.map((s) => [s, 0]));
  // Longest-path depth among services (bounded passes protect against cycles).
  for (let pass = 0; pass < services.length; pass++) {
    for (const e of g.edges) {
      if (depth.has(e.from) && depth.has(e.to) && e.from !== e.to) {
        const d = (depth.get(e.from) ?? 0) + 1;
        if (d > (depth.get(e.to) ?? 0) && d < services.length) depth.set(e.to, d);
      }
    }
  }
  const hasClients = g.nodes.some((n) => n.type === "clients");
  const base = hasClients ? 1 : 0;
  const serviceCol = (id: string) => base + (depth.get(id) ?? 0);
  // Dependencies sit one column right of the deepest app that calls them, not after every app.
  const depCol = (id: string) => {
    const callers = g.edges.filter((e) => e.to === id && depth.has(e.from)).map((e) => serviceCol(e.from));
    return (callers.length ? Math.max(...callers) : base) + 1;
  };
  const colOf = (n: GraphNode) =>
    n.type === "clients" ? 0 : n.type === "service" ? serviceCol(n.id) : depCol(n.id);

  const cols = new Map<number, GraphNode[]>();
  for (const n of [...g.nodes].sort((a, b) => a.label.localeCompare(b.label))) {
    const c = colOf(n);
    cols.set(c, [...(cols.get(c) ?? []), n]);
  }
  const tallest = Math.max(1, ...[...cols.values()].map((c) => c.length));
  const height = tallest * (NODE_H + ROW_GAP) + ROW_GAP;
  const placed: Placed[] = [];
  for (const [c, list] of cols) {
    const colH = list.length * (NODE_H + ROW_GAP) - ROW_GAP;
    list.forEach((n, i) =>
      placed.push({ ...n, col: c, x: 20 + c * (NODE_W + COL_GAP), y: (height - colH) / 2 + i * (NODE_H + ROW_GAP) }),
    );
  }
  const width = 40 + (Math.max(0, ...placed.map((p) => p.col)) + 1) * (NODE_W + COL_GAP) - COL_GAP;
  return { nodes: placed, width, height };
}
