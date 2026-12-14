// Usage: node src/explain-cli.ts <traceId|"latest"> [route]   (reads from the receiver)
import { explain, flatten, buildTree, CATEGORY_LABEL, type TraceDetail } from "./analyze.ts";

const base = process.env.RECEIVER ?? "http://127.0.0.1:47318";
const [id = "latest", route] = process.argv.slice(2);

let traceId = id;
if (id === "latest") {
  const list = (await (await fetch(`${base}/api/traces?limit=200`)).json()) as { traceId: string; route: string }[];
  const hit = list.find((t) => !route || t.route === route);
  if (!hit) {
    console.error(`no trace${route ? ` for ${route}` : ""}`);
    process.exit(1);
  }
  traceId = hit.traceId;
}
const t = (await (await fetch(`${base}/api/traces/${traceId}`)).json()) as TraceDetail;
const e = explain(t.spans, t.gcPauses ?? []);
console.log(JSON.stringify({
  traceId,
  sentence: e.sentence,
  hotspot: e.hotspot && { label: e.hotspot.label, category: e.hotspot.category, service: e.hotspot.span.serviceName, selfMs: e.hotspot.selfMs, sql: e.hotspot.detail },
  hotspotShare: e.hotspotShare,
  failure: e.failure,
  security: e.security && { passed: e.security.passed, rejectedBy: e.security.rejectedBy, reason: e.security.reason, status: e.security.status, rule: e.security.rule, auth: e.security.auth, errorPageDenied: e.security.errorPageDenied, filters: e.security.filters.map((f) => `${f.name} ${f.state}`) },
  gc: e.gc && { pausedMs: e.gc.pausedMs, share: e.gc.share, count: e.gc.count, longest: e.gc.longest.gc, cause: e.gc.longest.cause },
  rollbackUnknown: e.rollbackUnknown,
  transactions: e.transactions.map((t) => ({ name: t.name, outcome: t.outcome, propagation: t.propagation, readOnly: t.readOnly, joinsOuter: t.joinsOuter, exception: t.exception, steps: t.steps.map((s) => s.kind), insights: t.insights })),
  findings: e.findings.map((x) => ({ kind: x.kind, count: x.count, sql: x.sql, message: x.message })),
  rows: flatten(buildTree(t.spans)).map((n) => `${"  ".repeat(n.depth)}${n.label} [${CATEGORY_LABEL[n.category]}] ${n.durationMs.toFixed(1)}ms self ${n.selfMs.toFixed(1)}ms`),
}, null, 1));
