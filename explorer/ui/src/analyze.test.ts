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

describe("honesty about gaps", () => {
  it("attributes root self-time to untraced work, not 'http request code'", () => {
    const e = explain([
      span("root", null, 0, 100, { kind: "SERVER" }),
      span("c", "root", 90, 95, { scope: "io.opentelemetry.spring-webmvc-6.0" }),
    ]);
    expect(e.sentence).toContain("is not covered by any traced step");
  });
  it("flags unknown rollback when a failed request wrote to the database", () => {
    const e = explain([
      span("root", null, 0, 10, { kind: "SERVER", attributes: { "http.response.status_code": 409 } }),
      span("ins", "root", 1, 2, { kind: "CLIENT", attributes: { "db.system": "postgresql", "db.statement": "insert into t values (?)" } }),
    ]);
    expect(e.rollbackUnknown).toBe(true);
  });
  it("does not flag successful writes", () => {
    const e = explain([
      span("root", null, 0, 10, { kind: "SERVER", attributes: { "http.response.status_code": 201 } }),
      span("ins", "root", 1, 2, { kind: "CLIENT", attributes: { "db.system": "postgresql", "db.statement": "insert into t values (?)" } }),
    ]);
    expect(e.rollbackUnknown).toBe(false);
  });
});

describe("transactions", () => {
  it("marks writes under a rolled-back transaction", () => {
    const rows = flatten(buildTree([
      span("root", null, 0, 20, { kind: "SERVER", attributes: { "http.response.status_code": 409 } }),
      span("tx", "root", 1, 19, { attributes: { "springy.kind": "transaction" } }),
      span("ins", "tx", 2, 3, { kind: "CLIENT", attributes: { "db.system": "postgresql", "db.statement": "insert into t values (?)" } }),
      span("rb", "tx", 17, 18, { name: "Transaction rollback", attributes: { "springy.kind": "transaction" } } as Partial<Span>),
    ]));
    expect(rows.find((r) => r.span.spanId === "ins")?.rolledBack).toBe(true);
    expect(rows.find((r) => r.span.spanId === "tx")?.category).toBe("transaction");
  });
});

describe("N+1 detection", () => {
  it("flags the same SQL repeated in one request", () => {
    const sql = { kind: "CLIENT", attributes: { "db.system": "postgresql", "db.statement": "select * from order_lines where order_id=?" } };
    const spans = [span("root", null, 0, 100, { kind: "SERVER" })];
    for (let i = 0; i < 12; i++) spans.push(span(`q${i}`, "root", i * 5, i * 5 + 2, sql));
    const e = explain(spans);
    expect(e.findings).toHaveLength(1);
    expect(e.findings[0].count).toBe(12);
  });
  it("words a repeated read as a possible N+1, not a certainty", () => {
    const sql = { kind: "CLIENT", attributes: { "db.system": "postgresql", "db.statement": "select * from order_lines where order_id=?" } };
    const spans = [span("root", null, 0, 100, { kind: "SERVER" })];
    for (let i = 0; i < 6; i++) spans.push(span(`q${i}`, "root", i * 5, i * 5 + 2, sql));
    const f = explain(spans).findings[0];
    expect(f.write).toBe(false);
    expect(f.message).toMatch(/^Possible N\+1/);
  });
  it("calls repeated writes a batching opportunity, not N+1", () => {
    const sql = { kind: "CLIENT", attributes: { "db.system": "postgresql", "db.statement": "insert into audit(msg) values (?)" } };
    const spans = [span("root", null, 0, 100, { kind: "SERVER" })];
    for (let i = 0; i < 8; i++) spans.push(span(`w${i}`, "root", i * 5, i * 5 + 2, sql));
    const f = explain(spans).findings[0];
    expect(f.write).toBe(true);
    expect(f.message).not.toMatch(/N\+1/);
    expect(f.message).toMatch(/batching/);
  });
  it("summarizes every query by frequency", () => {
    const q = (statement: string) => ({ kind: "CLIENT", attributes: { "db.system": "postgresql", "db.statement": statement } });
    const spans = [span("root", null, 0, 200, { kind: "SERVER" }), span("o", "root", 1, 11, q("select * from orders"))];
    for (let i = 0; i < 50; i++) spans.push(span(`i${i}`, "root", 12 + i, 13 + i, q("select * from order_items where order_id = ?")));
    const e = explain(spans);
    expect(e.sql.count).toBe(51);
    expect(e.sql.groups.map((g) => g.count)).toEqual([50, 1]);
    expect(e.sql.totalMs).toBeCloseTo(60, 0);
  });
  it("does not flag a few repeats", () => {
    const sql = { kind: "CLIENT", attributes: { "db.system": "postgresql", "db.statement": "select 1" } };
    expect(explain([span("root", null, 0, 10, { kind: "SERVER" }), span("a", "root", 1, 2, sql), span("b", "root", 3, 4, sql)]).findings).toHaveLength(0);
  });
});

describe("failure root cause", () => {
  it("finds the deepest exception and its Caused by", () => {
    const ex = (type: string, msg: string, stack = "") => ({ events: [{ name: "exception", timeNanos: 0, attributes: { "exception.type": type, "exception.message": msg, "exception.stacktrace": stack } }] });
    const stack = "org.springframework.transaction.CannotCreateTransactionException: Could not open JPA EntityManager\n\tat x\nCaused by: org.hibernate.exception.JDBCConnectionException: Unable to acquire JDBC Connection\nCaused by: java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 2001ms.\n\tat y";
    const e = explain([
      span("root", null, 0, 100, { kind: "SERVER", attributes: { "http.response.status_code": 500 }, statusCode: "ERROR", ...ex("X", "outer") }),
      span("tx", "root", 1, 99, { statusCode: "ERROR", attributes: { "springy.kind": "transaction" }, ...ex("org.springframework.transaction.CannotCreateTransactionException", "Could not open JPA EntityManager", stack) }),
    ]);
    expect(e.failure?.type).toBe("SQLTransientConnectionException");
    expect(e.failure?.message).toContain("Connection is not available");
    expect(e.sentence).toMatch(/^Failed \(500\) in tx: SQLTransientConnectionException/);
  });
});

describe("GC pauses", () => {
  const req = () => [span("root", null, 0, 200, { kind: "SERVER" }), span("ctrl", "root", 10, 190, { scope: "io.opentelemetry.spring-webmvc-6.0" })];
  const pause = (startMs: number, ms: number, service = "svc") =>
    ({ service, gc: "G1 Young Generation", action: "end of minor GC", cause: "G1 Evacuation Pause", startNanos: startMs * 1e6, durationMillis: ms, overlapMillis: ms });

  it("leads with GC when pauses cover most of the request", () => {
    const e = explain(req(), [pause(20, 80), pause(90, 50)]);
    expect(e.gc?.pausedMs).toBe(120); // 20–140 union, not 130
    expect(e.sentence).toMatch(/^The JVM was paused for garbage collection for 120 ms of this 200 ms request \(60%\) across 2 pauses/);
  });
  it("notes, but does not lead with, a moderate pause", () => {
    const e = explain(req(), [pause(50, 30)]);
    expect(e.gc?.share).toBeCloseTo(0.15);
    expect(e.sentence).not.toMatch(/garbage/);
  });
  it("ignores small pauses and clips to the request", () => {
    expect(explain(req(), [pause(50, 5)]).gc).toBeNull();
    expect(explain(req(), [pause(-500, 515)]).gc).toBeNull(); // only 15 ms inside
  });
  it("names the downstream app whose JVM paused", () => {
    expect(explain(req(), [pause(20, 150, "order-service")]).sentence).toMatch(/^order-service's JVM was paused/);
  });
});
