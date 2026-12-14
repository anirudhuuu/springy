import type { TraceDetail } from "./analyze.ts";

export interface TraceSummary {
  traceId: string;
  service: string;
  name: string;
  kind: string;
  method: string | null;
  route: string | null;
  status: number | null;
  error: boolean;
  startNanos: number;
  durationMillis: number;
  spanCount: number;
  sqlCount?: number;
  dbMillis?: number;
  /** Most times one identical SELECT ran in this request. */
  maxRepeatedSelect?: number;
}

export interface ReceiverStats {
  requestsDroppedQueueFull: number;
  spansEvicted: number;
  spansStored: number;
  maxSpans: number;
}

export interface Bean {
  name: string;
  type: string | null;
  scope: string;
  kind: string;
  proxy?: "cglib" | "jdk" | null;
  dependsOn?: string[];
}

export interface SpringContext {
  app: { name: string; javaVersion: string; springBootVersion: string | null; springFrameworkVersion: string | null };
  profiles: { active: string[]; default: string[] };
  context: { id: string; parentId: string | null };
  beans: Bean[];
  mappings: { methods: string[]; patterns: string[]; handler: string }[];
}

export interface GraphNode {
  id: string;
  type: "clients" | "service" | "database" | "external-http" | "messaging";
  label: string;
  system: string | null;
  stats: { requests?: number; errors?: number; p95Ms?: number; ratePerMin?: number; routes?: Record<string, number> };
}

export interface GraphEdge {
  from: string;
  to: string;
  type: "http" | "database" | "messaging";
  count: number;
  errors: number;
  fromRequests: number;
  background: number;
  p50Ms: number;
  p95Ms: number;
  ratePerMin: number;
  top: { operation: string; count: number; p95Ms: number; totalMs: number }[];
  pool: PoolUsage | null;
}

export interface PoolUsage {
  name: string;
  used?: number;
  usedPeak?: number;
  max?: number;
  pending?: number;
  pendingPeak?: number;
}

export interface MetricSeries {
  service: string;
  name: string;
  unit: string;
  attributes: Record<string, string>;
  latest: number;
  max: number;
  points: [number, number][];
}

/** Pool is "saturated" if it hit max or anyone had to wait in the window. */
export const poolAlert = (p: PoolUsage | null | undefined) =>
  !!p && ((p.max != null && (p.usedPeak ?? 0) >= p.max) || (p.pendingPeak ?? 0) > 0);

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  windowMinutes: number;
}

async function get<T>(path: string): Promise<T> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return (await r.json()) as T;
}

export const api = {
  traces: () => get<TraceSummary[]>("/api/traces?limit=300"),
  trace: (id: string) => get<TraceDetail>(`/api/traces/${id}`),
  stats: () => get<ReceiverStats>("/api/stats"),
  spring: () => get<Record<string, SpringContext[]>>("/api/spring-metadata"),
  graph: (sinceMinutes: number, app: string) =>
    get<Graph>(`/api/graph?sinceMinutes=${sinceMinutes}${app ? `&app=${encodeURIComponent(app)}` : ""}`),
  metrics: (service: string, minutes = 5) =>
    get<MetricSeries[]>(`/api/metrics?service=${encodeURIComponent(service)}&sinceMinutes=${minutes}`),
  clear: () => fetch("/api/traces", { method: "DELETE" }),
};
