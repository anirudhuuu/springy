import { analyzeSecurity, type SecurityFilter, type SecurityView } from "./security.ts";
import { analyzeTransactions, type TxView } from "./transactions.ts";

// Pure trace analysis: tree building, self-time, categories and a plain-language explanation.
// No React here, so it runs in tests and in the CLI (`node src/explain-cli.ts`).

export interface Span {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  kind: string;
  startNanos: number;
  endNanos: number;
  statusCode: string;
  statusMessage?: string | null;
  serviceName: string;
  scope: string;
  attributes: Record<string, unknown>;
  events?: { name: string; timeNanos: number; attributes: Record<string, unknown> }[];
}

export interface GcPause {
  service: string;
  gc: string;
  action: string;
  cause: string;
  startNanos: number;
  durationMillis: number;
  /** Part of the pause inside the time this service spent on the trace. */
  overlapMillis: number;
}

export interface TraceDetail {
  traceId: string;
  name: string;
  durationMillis: number;
  spans: Span[];
  gcPauses?: GcPause[];
}

/** GC pauses inside the request: the app's threads were stopped, whatever span was "running". */
export interface GcImpact {
  pausedMs: number;
  share: number;
  count: number;
  longest: GcPause;
  message: string;
}

/** Above this share of the request, GC is called out; above GC_LEAD_SHARE it leads the explanation. */
export const GC_NOTE_SHARE = 0.1;
export const GC_LEAD_SHARE = 0.4;

export type Category =
  | "http-server"
  | "controller"
  | "repository"
  | "orm"
  | "service"
  | "transaction"
  | "security"
  | "database"
  | "db-connection"
  | "http-client"
  | "messaging"
  | "other";

export const CATEGORY_LABEL: Record<Category, string> = {
  "http-server": "HTTP request",
  controller: "Controller",
  service: "Service",
  repository: "Repository",
  orm: "Hibernate",
  transaction: "Transaction",
  security: "Security",
  database: "Database",
  "db-connection": "DB connection",
  "http-client": "Downstream HTTP",
  messaging: "Messaging",
  other: "Other",
};

export interface Node {
  span: Span;
  depth: number;
  children: Node[];
  offsetMs: number; // start relative to the trace start
  durationMs: number;
  selfMs: number; // duration not covered by any child (overlaps counted once)
  category: Category;
  label: string;
  detail: string | null; // e.g. the SQL text
  error: boolean;
  rolledBack: boolean; // a DB write inside a transaction we saw roll back
}

const ms = (nanos: number) => nanos / 1e6;

export function categorize(s: Span): Category {
  const a = s.attributes;
  if (a["springy.kind"] === "service") return "service";
  if (a["springy.kind"] === "transaction") return "transaction";
  if (a["springy.kind"] === "security") return "security";
  const db = a["db.system"] ?? a["db.system.name"];
  const sql = (a["db.query.text"] ?? a["db.statement"]) as string | undefined;
  if (db) return sql && sql.trim() ? "database" : "db-connection";
  if (s.kind === "SERVER") return "http-server";
  if (s.kind === "CLIENT" && (a["http.request.method"] || a["url.full"])) return "http-client";
  if (s.kind === "PRODUCER" || s.kind === "CONSUMER" || a["messaging.system"]) return "messaging";
  if (s.scope.includes("spring-webmvc") || s.scope.includes("spring-webflux")) return "controller";
  if (s.scope.includes("spring-data")) return "repository";
  if (/^Transaction\.(commit|rollback)$/.test(s.name)) return "transaction";
  if (s.scope.includes("hibernate")) return "orm";
  return "other";
}

function label(s: Span, c: Category): string {
  const a = s.attributes;
  if (c === "database") {
    if ((a["db.system"] ?? a["db.system.name"]) === "redis") return `Redis ${s.name}`;
    const op = (a["db.operation"] ?? a["db.operation.name"]) as string | undefined;
    const db = (a["db.name"] ?? a["db.namespace"]) as string | undefined;
    return [op ?? "SQL", db].filter(Boolean).join(" · ");
  }
  if (c === "db-connection") return `connection · ${a["db.name"] ?? a["db.namespace"] ?? s.name}`;
  return s.name;
}

/** Total length of the union of [start,end) intervals, clipped to [lo,hi). */
export function coveredMs(intervals: [number, number][], lo: number, hi: number): number {
  const clipped = intervals
    .map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let curA = -Infinity;
  let curB = -Infinity;
  for (const [a, b] of clipped) {
    if (a > curB) {
      if (curB > curA) total += curB - curA;
      curA = a;
      curB = b;
    } else if (b > curB) {
      curB = b;
    }
  }
  if (curB > curA) total += curB - curA;
  return total;
}

/** Builds the span tree. Spans whose parent is missing (not arrived, or upstream service) become roots. */
export function buildTree(spans: Span[]): Node[] {
  if (spans.length === 0) return [];
  const t0 = Math.min(...spans.map((s) => s.startNanos));
  const nodes = new Map<string, Node>();
  for (const s of spans) {
    const category = categorize(s);
    const sql = (s.attributes["db.query.text"] ?? s.attributes["db.statement"]) as string | undefined;
    nodes.set(s.spanId, {
      span: s,
      depth: 0,
      children: [],
      offsetMs: ms(s.startNanos - t0),
      durationMs: ms(s.endNanos - s.startNanos),
      selfMs: 0,
      category,
      label: label(s, category),
      detail: sql && sql.trim() ? sql : null,
      error: s.statusCode === "ERROR",
      rolledBack: false,
    });
  }
  const roots: Node[] = [];
  for (const n of nodes.values()) {
    const parent = n.span.parentSpanId ? nodes.get(n.span.parentSpanId) : undefined;
    if (parent) parent.children.push(n);
    else roots.push(n);
  }
  const byStart = (a: Node, b: Node) => a.span.startNanos - b.span.startNanos;
  const visit = (n: Node, depth: number) => {
    n.depth = depth;
    n.children.sort(byStart);
    n.selfMs = Math.max(
      0,
      n.durationMs -
        coveredMs(
          n.children.map((c) => [c.offsetMs, c.offsetMs + c.durationMs]),
          n.offsetMs,
          n.offsetMs + n.durationMs,
        ),
    );
    n.children.forEach((c) => visit(c, depth + 1));
  };
  roots.sort((a, b) => (a.span.kind === "SERVER" ? -1 : 0) - (b.span.kind === "SERVER" ? -1 : 0) || byStart(a, b));
  roots.forEach((r) => visit(r, 0));
  markRolledBack(roots);
  return roots;
}

const isWrite = (n: Node) => n.category === "database" && /^\s*(insert|update|delete|merge)\b/i.test(n.detail ?? "");

/** A "Transaction rollback" span's parent is the transaction boundary: every write under it was undone. */
function markRolledBack(roots: Node[]) {
  const walk = (n: Node, f: (n: Node) => void) => {
    f(n);
    n.children.forEach((c) => walk(c, f));
  };
  roots.forEach((r) =>
    walk(r, (n) => {
      if (n.children.some((c) => c.span.name === "Transaction rollback")) {
        walk(n, (d) => {
          if (isWrite(d)) d.rolledBack = true;
        });
      }
    }),
  );
}

/** Depth-first rows for the waterfall. */
export function flatten(roots: Node[]): Node[] {
  const out: Node[] = [];
  const walk = (n: Node) => {
    out.push(n);
    n.children.forEach(walk);
  };
  roots.forEach(walk);
  return out;
}

export interface Finding {
  kind: "n-plus-one";
  message: string;
  sql: string;
  count: number;
  totalMs: number;
  /** The repeated statement is an INSERT/UPDATE/DELETE, not a read. */
  write: boolean;
}

export interface QueryGroup { sql: string; count: number; totalMs: number; write: boolean }
export interface SqlStats { count: number; totalMs: number; groups: QueryGroup[] }

const normSql = (n: Node) => (n.detail ?? "").replace(/\s+/g, " ").trim();

/** Every SQL statement in the request, grouped by identical text (values are already parameterized). */
export function sqlStats(nodes: Node[]): SqlStats {
  const groups = new Map<string, QueryGroup>();
  let count = 0, totalMs = 0;
  for (const n of nodes) {
    if (n.category !== "database" || !n.detail) continue;
    count++;
    totalMs += n.durationMs;
    const key = normSql(n);
    const g = groups.get(key) ?? { sql: key, count: 0, totalMs: 0, write: isWrite(n) };
    g.count++;
    g.totalMs += n.durationMs;
    groups.set(key, g);
  }
  return { count, totalMs, groups: [...groups.values()].sort((a, b) => b.count - a.count || b.totalMs - a.totalMs) };
}

/** Same SQL shape run this many times in one request counts as an N+1 pattern. */
export const N_PLUS_ONE_MIN = 5;

/** Repeated identical (parameterized) SQL in one request. Reads are a possible N+1; writes suggest batching. */
export function findRepeatedQueries(nodes: Node[]): Finding[] {
  return sqlStats(nodes)
    .groups.filter((g) => g.count >= N_PLUS_ONE_MIN)
    .map((g) => ({
      kind: "n-plus-one" as const,
      sql: g.sql,
      count: g.count,
      totalMs: g.totalMs,
      write: g.write,
      message: g.write
        ? `The same write ran ${g.count} times in this request (${fmt(g.totalMs)} ms total). If these are rows in a loop, batching them can cut the round trips.`
        : `Possible N+1: the same query ran ${g.count} times in this request (${fmt(g.totalMs)} ms total). If it loads related rows one at a time (for example lazy-loaded relationships), a join fetch or batch loading can replace it with one query.`,
    }));
}

export interface Failure {
  where: string; // label of the deepest step that recorded an exception
  service: string;
  type: string; // root cause type (simple name)
  message: string;
}

/** "Caused by: a.b.Type: message" lines → the last one is the root cause. */
export function rootCause(type: string, message: string, stack: string | undefined): { type: string; message: string } {
  const causes = (stack ?? "").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("Caused by: "));
  const last = causes.length ? causes[causes.length - 1].slice("Caused by: ".length) : null;
  if (last) {
    const i = last.indexOf(": ");
    const t = i < 0 ? last : last.slice(0, i);
    return { type: t.split(".").pop() ?? t, message: i < 0 ? "" : last.slice(i + 2) };
  }
  return { type: type.split(".").pop() ?? type, message };
}

/** Where did the failure start? The deepest span that recorded an exception, with its root cause. */
export function findFailure(rows: Node[]): Failure | null {
  let best: Node | null = null;
  for (const n of rows) {
    const ex = (n.span.events ?? []).find((e) => e.name === "exception");
    if (ex && (!best || n.depth > best.depth)) best = n;
  }
  if (!best) return null;
  const a = (best.span.events ?? []).find((e) => e.name === "exception")!.attributes;
  const rc = rootCause(String(a["exception.type"] ?? "Exception"), String(a["exception.message"] ?? ""), a["exception.stacktrace"] as string | undefined);
  return { where: best.label, service: best.span.serviceName, ...rc };
}

/** The security chain is one span, so name the slowest filter inside it. */
function securityHotspot(n: Node): string {
  const top = analyzeSecurity([n.span])?.filters.reduce<SecurityFilter | null>((b, f) => (!b || f.selfMs > b.selfMs ? f : b), null);
  return top
    ? `Spring Security: ${top.name} took ${fmt(top.selfMs)} ms in its own work (the whole filter chain took ${fmt(n.durationMs)} ms)`
    : `Spring Security: the filter chain took ${fmt(n.durationMs)} ms`;
}

export interface Explanation {
  failure: Failure | null;
  findings: Finding[];
  security: SecurityView | null;
  transactions: TxView[];
  sql: SqlStats;
  /** Set when the request failed after writing to the database: we cannot see whether it was rolled back. */
  rollbackUnknown: boolean;
  totalMs: number;
  hotspot: Node | null;
  hotspotShare: number;
  byCategory: { category: Category; selfMs: number; share: number }[];
  sentence: string;
  gc: GcImpact | null;
}

const fmt = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

/** Where did the time go? Uses self-time, so nested and parallel spans are never double-counted. */
/**
 * Union of pause intervals inside the root request window, so overlapping pauses are not double-counted.
 * Pauses come from any app in the trace (the receiver matched each to that app's part of it): a
 * downstream service stuck in GC delays the whole request.
 */
export function gcImpact(pauses: GcPause[], rootService: string, startNs: number, endNs: number, totalMs: number): GcImpact | null {
  const mine = pauses;
  if (mine.length === 0 || totalMs <= 0) return null;
  const iv = mine.map((p) => [p.startNanos / 1e6, p.startNanos / 1e6 + p.durationMillis] as [number, number]);
  const pausedMs = coveredMs(iv, startNs / 1e6, endNs / 1e6);
  const share = pausedMs / totalMs;
  if (share < GC_NOTE_SHARE) return null;
  const longest = mine.reduce((a, b) => (b.durationMillis > a.durationMillis ? b : a));
  const message =
    `${longest.service === rootService ? "The JVM" : `${longest.service}'s JVM`} was paused for garbage collection for ${fmt(pausedMs)} ms of this ${fmt(totalMs)} ms request (${Math.round(share * 100)}%)` +
    `${mine.length > 1 ? ` across ${mine.length} pauses` : ""}; longest: ${longest.gc}, ${fmt(longest.durationMillis)} ms (${longest.cause}). ` +
    `No application code ran during a pause, so any step overlapping it looks slower than it is.`;
  return { pausedMs, share, count: mine.length, longest, message };
}

export function explain(spans: Span[], gcPauses: GcPause[] = []): Explanation {
  const roots = buildTree(spans);
  const rows = flatten(roots);
  if (rows.length === 0) return { failure: null, findings: [], security: null, transactions: [], sql: { count: 0, totalMs: 0, groups: [] }, rollbackUnknown: false, totalMs: 0, hotspot: null, hotspotShare: 0, byCategory: [], sentence: "No spans.", gc: null };
  const root = roots[0];
  const totalMs = root.durationMs;
  // Only spans inside the main request count toward its time.
  const inRequest = flatten([root]);
  const totals = new Map<Category, number>();
  for (const n of inRequest) totals.set(n.category, (totals.get(n.category) ?? 0) + n.selfMs);
  const byCategory = [...totals.entries()]
    .map(([category, selfMs]) => ({ category, selfMs, share: totalMs > 0 ? selfMs / totalMs : 0 }))
    .sort((a, b) => b.selfMs - a.selfMs);
  const hotspot = inRequest.reduce((best, n) => (n.selfMs > best.selfMs ? n : best), inRequest[0]);
  const hotspotShare = totalMs > 0 ? hotspot.selfMs / totalMs : 0;
  const pct = Math.round(hotspotShare * 100);

  const untraced = hotspot === root && hotspot.category === "http-server";
  const what = untraced
    ? `time no traced step accounts for (${fmt(hotspot.selfMs)} ms): servlet filters, exception handling and JSON (de)serialization are not traced`
    : hotspot.category === "security"
      ? securityHotspot(hotspot)
      : hotspot.category === "database"
      ? `the database: ${hotspot.label} took ${fmt(hotspot.selfMs)} ms`
      : hotspot.category === "http-client"
        ? `a downstream call: ${hotspot.label} took ${fmt(hotspot.selfMs)} ms`
        : `${CATEGORY_LABEL[hotspot.category].toLowerCase()} code: ${hotspot.label} spent ${fmt(hotspot.selfMs)} ms in its own work`;
  const sentence = untraced
    ? `${pct >= 40 ? "Most" : `${pct}%`} of this ${fmt(totalMs)} ms request (${fmt(hotspot.selfMs)} ms${pct >= 40 ? `, ${pct}%` : ""}) is not covered by any traced step: likely servlet filters, exception handling or JSON (de)serialization, which are not traced.`
    : pct >= 40
      ? `Most of this ${fmt(totalMs)} ms request was spent in ${what} (${pct}%).`
      : `No single step dominates this ${fmt(totalMs)} ms request; the largest is ${what} (${pct}%).`;
  const failed =
    root.error || Number(root.span.attributes["http.response.status_code"] ?? 0) >= 400 || inRequest.some((n) => n.error);
  const sawTxEnd = inRequest.some((n) => n.category === "transaction" && /rollback|commit/i.test(n.span.name));
  const rollbackUnknown = failed && inRequest.some(isWrite) && !sawTxEnd;
  const findings = findRepeatedQueries(inRequest);
  const failure = failed ? findFailure(inRequest) : null;
  const status = root.span.attributes["http.response.status_code"];
  const lead = failure
    ? `Failed${status ? ` (${status})` : ""} in ${failure.where}${root.span.serviceName !== failure.service ? ` [${failure.service}]` : ""}: ${failure.type}${failure.message ? `: ${failure.message}` : ""}. `
    : "";
  const gc = gcImpact(gcPauses, root.span.serviceName, root.span.startNanos, root.span.endNanos, totalMs);
  const body = gc && gc.share >= GC_LEAD_SHARE ? `${gc.message} Apart from that: ${sentence}` : sentence;
  const security = analyzeSecurity(spans);
  const rejected = security?.sentence && [401, 403].includes(Number(status));
  return { sentence: rejected ? security.sentence! : lead + body, failure, findings, security, transactions: analyzeTransactions([root]), sql: sqlStats(inRequest), rollbackUnknown, totalMs, hotspot, hotspotShare, byCategory, gc };
}
