import { describe, expect, it } from "vitest";
import { buildTree, coveredMs, explain, flatten, type Span } from "./analyze.ts";
import slowTrace from "./__fixtures__/slow-count-trace.json";

const span = (id: string, parent: string | null, start: number, end: number, extra: Partial<Span> = {}): Span => ({
  traceId: "t", spanId: id, parentSpanId: parent, name: id, kind: "INTERNAL",
  startNanos: start * 1e6, endNanos: end * 1e6, statusCode: "UNSET", serviceName: "svc", scope: "x", attributes: {},
  ...extra,
});

describe("coveredMs", () => {
  it("counts overlapping intervals once", () => {
    expect(coveredMs([[0, 10], [5, 15], [20, 25]], 0, 100)).toBe(20);
  });
  it("clips to the parent", () => {
    expect(coveredMs([[-5, 5], [95, 120]], 0, 100)).toBe(10);
  });
});

describe("buildTree", () => {
  it("does not double-count parallel children in self time", () => {
    const rows = flatten(buildTree([
      span("root", null, 0, 100, { kind: "SERVER" }),
      span("a", "root", 10, 60),
      span("b", "root", 20, 70), // parallel with a
    ]));
    expect(rows[0].selfMs).toBe(40); // 100 - union(10..70)
  });
  it("handles out-of-order arrival and orphans", () => {
    const roots = buildTree([
      span("child", "root", 5, 6),
      span("orphan", "never-arrived", 1, 2),
      span("root", null, 0, 10, { kind: "SERVER" }),
    ]);
    expect(roots[0].span.spanId).toBe("root");
    expect(roots[0].children[0].span.spanId).toBe("child");
    expect(roots.map((r) => r.span.spanId)).toContain("orphan");
  });
});

describe("explain (real slow-count trace from App A)", () => {
  const e = explain((slowTrace as { spans: Span[] }).spans);
  it("names the SQL query as the hotspot", () => {
    expect(e.hotspot?.category).toBe("database");
    expect(e.hotspot?.detail).toContain("pg_sleep");
    expect(e.hotspotShare).toBeGreaterThan(0.8);
  });
  it("says so in plain language", () => {
    expect(e.sentence).toMatch(/^Most of this \d+ ms request was spent in the database: SELECT · catalog took \d+ ms \(\d+%\)\.$/);
  });
  it("self-times add up to the request duration", () => {
    const sum = e.byCategory.reduce((s, c) => s + c.selfMs, 0);
    expect(sum).toBeCloseTo(e.totalMs, 0);
  });
});
