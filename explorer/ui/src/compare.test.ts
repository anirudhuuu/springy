import { describe, expect, it } from "vitest";
import { compareTraces } from "./compare.ts";
import type { Span, TraceDetail } from "./analyze.ts";

const sp = (id: string, parent: string | null, start: number, end: number, extra: Partial<Span> & { attrs?: Record<string, unknown> } = {}): Span => {
  const { attrs, ...rest } = extra;
  return { traceId: "t", spanId: id, parentSpanId: parent, name: id, kind: "INTERNAL", startNanos: start * 1e6, endNanos: end * 1e6, statusCode: "UNSET", serviceName: "shop", scope: "x", attributes: attrs ?? {}, ...rest };
};
const trace = (id: string, spans: Span[]): TraceDetail => ({ traceId: id, name: "GET /api/items", durationMillis: 0, spans: spans.map((s) => ({ ...s, traceId: id })) });
const server = (end: number, status = 200) => sp("root", null, 0, end, { kind: "SERVER", name: "GET /api/items", attrs: { "http.response.status_code": status, "http.request.method": "GET", "http.route": "/api/items" } });
const sql = (id: string, start: number, end: number, text: string) => sp(id, "root", start, end, { kind: "CLIENT", attrs: { "db.system": "postgresql", "db.statement": text } });
const http = (id: string, start: number, end: number, url: string) => sp(id, "root", start, end, { name: "GET", kind: "CLIENT", attrs: { "http.request.method": "GET", "url.full": url } });

describe("compareTraces", () => {
  it("puts the blame on the step that got slower", () => {
    const fast = trace("a", [server(60), sql("q", 5, 25, "select pg_sleep(?)")]);
    const slow = trace("b", [server(460), sql("q", 5, 425, "select pg_sleep(?)")]);
    const c = compareTraces(fast, slow);
    expect(c.deltaMs).toBeCloseTo(400);
    expect(c.steps[0]).toMatchObject({ category: "database", kind: "slower" });
    expect(c.steps[0].deltaMs).toBeCloseTo(400);
    expect(c.sentence).toMatch(/400 ms slower/);
    expect(c.sentence).toMatch(/database.*pg_sleep/);
  });
  it("step differences add up to the total difference", () => {
    const a = trace("a", [server(100), sql("q1", 10, 30, "select 1"), http("h", 40, 80, "http://inv:8080/reserve")]);
    const b = trace("b", [server(300), sql("q1", 10, 50, "select 1"), http("h", 60, 260, "http://inv:8080/reserve")]);
    const c = compareTraces(a, b);
    expect(c.steps.reduce((t, s) => t + s.deltaMs, 0)).toBeCloseTo(c.deltaMs);
  });
  it("sees a query that only ran in one request, and an N+1 count change", () => {
    const one = trace("a", [server(50), sql("q", 5, 10, "select * from orders")]);
    const many = [server(200), sql("q", 5, 10, "select * from orders")];
    for (let i = 0; i < 20; i++) many.push(sql(`l${i}`, 12 + i * 8, 17 + i * 8, "select * from order_lines where order_id=?"));
    const c = compareTraces(one, trace("b", many));
    const lines = c.steps.find((s) => s.label.includes("order_lines"))!;
    expect(lines).toMatchObject({ kind: "only-this", countThis: 20, countBaseline: 0 });
    expect(c.notes.join(" ")).toMatch(/SQL statements: 21 in this request, 1 in the baseline/);
    expect(c.notes.join(" ")).toMatch(/possible N\+1/);
  });
  it("leads with a query that ran many more times, not with timing noise", () => {
    const base = [server(65), sql("o", 5, 8, "select * from orders"), sql("l0", 9, 10, "select * from order_lines where order_id=?")];
    const cold = trace("a", [{ ...base[0] }, { ...base[1] }, { ...base[2] }, sp("h", "root", 12, 30, { attrs: { "springy.kind": "service" }, name: "Warmup" })]);
    const many = [server(56), sql("o", 5, 7, "select * from orders")];
    for (let i = 0; i < 16; i++) many.push(sql(`l${i}`, 8 + i * 2, 9 + i * 2, "select * from order_lines where order_id=?"));
    const c = compareTraces(cold, trace("b", many));
    expect(c.sentence).toMatch(/What changed in structure: select \* from order_lines where order_id=\? ran 16× instead of 1×/);
  });
  it("treats /orders/17 and /orders/18 as the same downstream call", () => {
    const a = trace("a", [server(100), http("h", 10, 60, "http://inv:8080/api/orders/17")]);
    const b = trace("b", [server(100), http("h", 10, 60, "http://inv:8080/api/orders/18")]);
    const c = compareTraces(a, b);
    expect(c.steps.filter((s) => s.category === "http-client")).toHaveLength(1);
  });
  it("reports status and 'about the same' without inventing a cause", () => {
    const c = compareTraces(trace("a", [server(100)]), trace("b", [server(101, 500)]));
    expect(c.sentence).toMatch(/About the same duration/);
    expect(c.notes.join(" ")).toMatch(/Status differs: 200 in the baseline, 500/);
  });
  it("warns when the endpoints differ", () => {
    const other = trace("b", [{ ...server(100), name: "POST /api/orders" }]);
    expect(compareTraces(trace("a", [server(100)]), other).notes[0]).toMatch(/different endpoints/);
  });
  it("is symmetric about direction", () => {
    const fast = trace("a", [server(60), sql("q", 5, 25, "select 1")]);
    const slow = trace("b", [server(460), sql("q", 5, 425, "select 1")]);
    expect(compareTraces(slow, fast).sentence).toMatch(/faster than the baseline/);
  });
});
