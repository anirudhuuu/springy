import { buildTree, CATEGORY_LABEL, explain, flatten, type Category, type Explanation, type Node, type TraceDetail } from "./analyze.ts";

export type StepKind = "only-baseline" | "only-this" | "slower" | "faster" | "same";

export interface StepDiff {
  key: string;
  label: string;
  category: Category;
  service: string;
  countBaseline: number;
  countThis: number;
  msBaseline: number;
  msThis: number;
  /** This request minus the baseline, in the step's own (self) time. */
  deltaMs: number;
  kind: StepKind;
}

export interface CategoryDiff {
  category: Category;
  msBaseline: number;
  msThis: number;
  deltaMs: number;
}

export interface Side {
  traceId: string;
  title: string;
  status: number | null;
  totalMs: number;
  sqlCount: number;
  sqlMs: number;
  gcMs: number;
  outcomes: string[];
  rejectedBy: string | null;
}

export interface Comparison {
  baseline: Side;
  thisRequest: Side;
  deltaMs: number;
  deltaPct: number | null;
  sameEndpoint: boolean;
  steps: StepDiff[];
  categories: CategoryDiff[];
  /** Differences that are not about time: status, transaction outcome, security, GC. */
  notes: string[];
  sentence: string;
}

const fmt = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
const sign = (x: number) => (x >= 0 ? "+" : "−");
const signed = (x: number) => `${sign(x)}${fmt(Math.abs(x))} ms`;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Ids in paths would make every request look different: /orders/17 and /orders/18 are the same call. */
const normPath = (p: string) => p.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}(?=\/|$)/gi, "/{id}").replace(/\/\d+(?=\/|$)/g, "/{id}");

function httpTarget(n: Node): string {
  const u = n.span.attributes["url.full"];
  const method = String(n.span.attributes["http.request.method"] ?? n.span.name);
  if (typeof u !== "string") return `${method} ${n.label}`;
  try {
    const x = new URL(u);
    return `${method} ${x.host}${normPath(x.pathname)}`;
  } catch {
    return `${method} ${n.label}`;
  }
}

/** What counts as "the same step" in both requests. */
export function stepKey(n: Node): { key: string; label: string } {
  const svc = n.span.serviceName;
  switch (n.category) {
    case "database": {
      const sql = (n.detail ?? n.label).replace(/\s+/g, " ").trim();
      return { key: `sql|${svc}|${sql}`, label: clip(sql, 120) };
    }
    case "http-client": {
      const t = httpTarget(n);
      return { key: `http|${t}`, label: t };
    }
    case "db-connection":
      return { key: `conn|${svc}`, label: "Database connection" };
    case "security":
      return { key: `sec|${svc}|${n.span.name}`, label: n.label };
    default:
      return { key: `${n.category}|${svc}|${n.span.name}`, label: n.label };
  }
}

function aggregate(nodes: Node[]) {
  const m = new Map<string, { label: string; category: Category; service: string; count: number; ms: number }>();
  for (const n of nodes) {
    const { key, label } = stepKey(n);
    const g = m.get(key) ?? { label, category: n.category, service: n.span.serviceName, count: 0, ms: 0 };
    g.count++;
    g.ms += n.selfMs;
    m.set(key, g);
  }
  return m;
}

function side(t: TraceDetail, nodes: Node[], e: Explanation): Side {
  const root = nodes[0];
  const status = Number(root?.span.attributes["http.response.status_code"] ?? NaN);
  return {
    traceId: t.traceId,
    title: root?.label ?? t.name,
    status: Number.isFinite(status) ? status : null,
    totalMs: e.totalMs,
    sqlCount: e.sql.count,
    sqlMs: e.sql.totalMs,
    gcMs: e.gc?.pausedMs ?? 0,
    outcomes: e.transactions.filter((x) => x.outcome !== "joined").map((x) => `${x.name}: ${x.outcome}`),
    rejectedBy: e.security?.rejectedBy ?? null,
  };
}

/**
 * Compare this request with a baseline. Time is split by each step's own (self) time, so the step
 * differences add up to the difference in total duration instead of double-counting nested spans.
 */
export function compareTraces(baseline: TraceDetail, current: TraceDetail): Comparison {
  const nodesA = flatten(buildTree(baseline.spans));
  const nodesB = flatten(buildTree(current.spans));
  const eA = explain(baseline.spans, baseline.gcPauses ?? []);
  const eB = explain(current.spans, current.gcPauses ?? []);
  const a = side(baseline, nodesA, eA);
  const b = side(current, nodesB, eB);

  const ga = aggregate(nodesA);
  const gb = aggregate(nodesB);
  const steps: StepDiff[] = [];
  for (const key of new Set([...ga.keys(), ...gb.keys()])) {
    const x = ga.get(key);
    const y = gb.get(key);
    const ref = (y ?? x)!;
    const msBaseline = x?.ms ?? 0;
    const msThis = y?.ms ?? 0;
    const deltaMs = msThis - msBaseline;
    const tiny = Math.abs(deltaMs) < Math.max(0.5, 0.05 * Math.max(msBaseline, msThis));
    steps.push({
      key,
      label: ref.label,
      category: ref.category,
      service: ref.service,
      countBaseline: x?.count ?? 0,
      countThis: y?.count ?? 0,
      msBaseline,
      msThis,
      deltaMs,
      kind: !x ? "only-this" : !y ? "only-baseline" : tiny && x.count === y.count ? "same" : deltaMs > 0 ? "slower" : deltaMs < 0 ? "faster" : "same",
    });
  }
  steps.sort((p, q) => Math.abs(q.deltaMs) - Math.abs(p.deltaMs));

  const cats = new Map<Category, CategoryDiff>();
  for (const [cat, ms, which] of [
    ...eA.byCategory.map((c) => [c.category, c.selfMs, "a"] as const),
    ...eB.byCategory.map((c) => [c.category, c.selfMs, "b"] as const),
  ]) {
    const d = cats.get(cat) ?? { category: cat, msBaseline: 0, msThis: 0, deltaMs: 0 };
    if (which === "a") d.msBaseline = ms;
    else d.msThis = ms;
    d.deltaMs = d.msThis - d.msBaseline;
    cats.set(cat, d);
  }
  const categories = [...cats.values()].sort((p, q) => Math.abs(q.deltaMs) - Math.abs(p.deltaMs));

  const deltaMs = b.totalMs - a.totalMs;
  const deltaPct = a.totalMs > 0 ? (deltaMs / a.totalMs) * 100 : null;
  const sameEndpoint = a.title === b.title;

  const notes: string[] = [];
  if (!sameEndpoint) notes.push(`These are different endpoints (${a.title} and ${b.title}), so the comparison is only a rough guide.`);
  if (a.status !== b.status) notes.push(`Status differs: ${a.status ?? "unknown"} in the baseline, ${b.status ?? "unknown"} in this request.`);
  if (JSON.stringify(a.outcomes) !== JSON.stringify(b.outcomes) && (a.outcomes.length || b.outcomes.length)) {
    notes.push(`Transactions differ: baseline ${a.outcomes.join(", ") || "none"}; this request ${b.outcomes.join(", ") || "none"}.`);
  }
  if (a.rejectedBy !== b.rejectedBy) {
    notes.push(`Spring Security: ${a.rejectedBy ? `the baseline was rejected by ${a.rejectedBy}` : "the baseline passed"}; ${b.rejectedBy ? `this request was rejected by ${b.rejectedBy}` : "this request passed"}.`);
  }
  if (Math.abs(a.gcMs - b.gcMs) >= 10) {
    notes.push(`Garbage collection paused the JVM for ${fmt(b.gcMs)} ms in this request and ${fmt(a.gcMs)} ms in the baseline.`);
  }
  if (Math.abs(a.sqlCount - b.sqlCount) >= 3) {
    notes.push(
      `SQL statements: ${b.sqlCount} in this request, ${a.sqlCount} in the baseline${eB.findings.length && b.sqlCount > a.sqlCount ? " (see the possible N+1 on this request)" : ""}.`,
    );
  }

  return { baseline: a, thisRequest: b, deltaMs, deltaPct, sameEndpoint, steps, categories, notes, sentence: sentenceFor(a, b, deltaMs, deltaPct, steps) };
}

function sentenceFor(a: Side, b: Side, deltaMs: number, deltaPct: number | null, steps: StepDiff[]): string {
  const same = Math.abs(deltaMs) < Math.max(2, 0.05 * a.totalMs);
  if (same) return `About the same duration: ${fmt(b.totalMs)} ms against ${fmt(a.totalMs)} ms in the baseline.`;
  const dir = deltaMs > 0 ? "slower" : "faster";
  const pct = deltaPct == null ? "" : `, ${sign(deltaMs)}${Math.abs(Math.round(deltaPct))}%`;
  const head = `This request was ${fmt(Math.abs(deltaMs))} ms ${dir} than the baseline (${fmt(a.totalMs)} → ${fmt(b.totalMs)} ms${pct}).`;
  const top = steps.find((s) => Math.sign(s.deltaMs) === Math.sign(deltaMs) && Math.abs(s.deltaMs) >= 0.2 * Math.abs(deltaMs));
  // A query that ran many more (or fewer) times is the structural story, even when timing noise points elsewhere.
  const repeated = steps
    .filter((s) => s.category === "database" && Math.abs(s.countThis - s.countBaseline) >= 5)
    .sort((p, q) => Math.abs(q.countThis - q.countBaseline) - Math.abs(p.countThis - p.countBaseline))[0];
  const topDominates = !!top && top !== repeated && Math.sign(top.deltaMs) === Math.sign(deltaMs) && Math.abs(top.deltaMs) >= 2 * Math.abs(repeated?.deltaMs ?? 0);
  if (repeated && !topDominates) {
    return `${head} What changed in structure: ${repeated.label} ran ${repeated.countThis}× instead of ${repeated.countBaseline}× (${signed(repeated.deltaMs)} of its own time).`;
  }
  if (!top) return `${head} No single step explains it: the difference is spread over many steps.`;
  const share = Math.min(100, Math.round((Math.abs(top.deltaMs) / Math.abs(deltaMs)) * 100));
  const what =
    top.kind === "only-this"
      ? `${top.label} ran only in this request (${sign(top.deltaMs)}${fmt(Math.abs(top.deltaMs))} ms)`
      : top.kind === "only-baseline"
        ? `${top.label} ran only in the baseline (${sign(top.deltaMs)}${fmt(Math.abs(top.deltaMs))} ms)`
        : top.countBaseline !== top.countThis
          ? `${top.label} ran ${top.countThis}× instead of ${top.countBaseline}× (${fmt(top.msBaseline)} → ${fmt(top.msThis)} ms)`
          : `${top.label} took ${fmt(top.msBaseline)} → ${fmt(top.msThis)} ms`;
  return `${head} Biggest difference (${share}% of it): ${CATEGORY_LABEL[top.category].toLowerCase()}: ${what}.`;
}
