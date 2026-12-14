import { describe, expect, it } from "vitest";
import { buildTree, explain, type Span } from "./analyze.ts";
import { analyzeTransactions } from "./transactions.ts";

const sp = (id: string, parent: string | null, start: number, end: number, extra: Partial<Span> & { attrs?: Record<string, unknown> } = {}): Span => {
  const { attrs, ...rest } = extra;
  return { traceId: "t", spanId: id, parentSpanId: parent, name: id, kind: "INTERNAL", startNanos: start * 1e6, endNanos: end * 1e6, statusCode: "UNSET", serviceName: "shop", scope: "x", attributes: attrs ?? {}, ...rest };
};
const tx = (id: string, parent: string, start: number, end: number, name: string, attrs: Record<string, unknown> = {}, events: Span["events"] = []) =>
  sp(id, parent, start, end, { name: `@Transactional ${name}`, events, attrs: { "springy.kind": "transaction", "spring.transaction.new": true, "spring.transaction.propagation": "REQUIRED", "spring.transaction.isolation": "DEFAULT", "spring.transaction.read_only": false, ...attrs } });
const end = (id: string, parent: string, start: number, endMs: number, outcome: "commit" | "rollback") =>
  sp(id, parent, start, endMs, { name: outcome === "commit" ? "Transaction commit" : "Transaction rollback", attrs: { "springy.kind": "transaction", "spring.transaction.outcome": outcome, "spring.transaction.new": true } });
const sql = (id: string, parent: string, start: number, endMs: number, statement: string) =>
  sp(id, parent, start, endMs, { kind: "CLIENT", attrs: { "db.system": "postgresql", "db.statement": statement } });
const http = (id: string, parent: string, start: number, endMs: number) =>
  sp(id, parent, start, endMs, { name: "POST", kind: "CLIENT", attrs: { "http.request.method": "POST", "url.full": "http://inventory:8091/api/reserve" } });
const root = sp("root", null, 0, 500, { kind: "SERVER", name: "POST /api/orders", attrs: { "http.response.status_code": 409 } });
const ex = (type: string) => [{ name: "exception", timeNanos: 0, attributes: { "exception.type": type } }];

const view = (spans: Span[]) => analyzeTransactions(buildTree(spans));

describe("transaction lifecycle", () => {
  it("shows a rollback with its writes, the remote call and the exception", () => {
    const [t] = view([
      root,
      tx("tx", "root", 10, 480, "dev.shop.OrderService.place", {}, ex("dev.shop.OutOfStockException")),
      sql("ins", "tx", 20, 25, "insert into shop_orders values (?)"),
      http("call", "tx", 30, 440),
      end("rb", "tx", 450, 470, "rollback"),
    ]);
    expect(t.name).toBe("dev.shop.OrderService.place");
    expect(t.outcome).toBe("rolled-back");
    expect(t.exception).toBe("OutOfStockException");
    expect(t.propagation).toBe("REQUIRED");
    expect(t.steps.map((s) => s.kind)).toEqual(["sql", "http"]);
    expect(t.steps[0].write).toBe(true);
    expect(t.steps[1].label).toBe("POST inventory:8091/api/reserve");
    expect(t.endMs).toBeCloseTo(20);
    expect(t.insights.join(" ")).toMatch(/remote calls/);
  });
  it("flags a transaction that committed although an exception left the method", () => {
    const [t] = view([root, tx("tx", "root", 10, 100, "shop.OrderService.placeThenFailChecked", {}, ex("java.lang.Exception")), sql("ins", "tx", 20, 25, "insert into shop_orders values (?)"), end("c", "tx", 90, 99, "commit")]);
    expect(t.outcome).toBe("committed");
    expect(t.insights[0]).toMatch(/still committed.*rollbackFor/);
  });
  it("does not blame the transaction for what the downstream service did", () => {
    const inv = sp("inv", "call", 31, 439, { kind: "SERVER", serviceName: "inventory" });
    const invSql = { ...sql("invsql", "inv", 32, 38, "update stock set q=?"), serviceName: "inventory" };
    const [t] = view([root, tx("tx", "root", 10, 480, "shop.OrderService.place"), http("call", "tx", 30, 440), inv, invSql, end("c", "tx", 450, 470, "commit")]);
    expect(t.steps.map((s) => s.kind)).toEqual(["http"]);
  });
  it("nests a joined boundary under its outer transaction", () => {
    const cards = view([
      root,
      tx("outer", "root", 10, 200, "shop.OrderService.place"),
      sp("svc", "outer", 12, 60, { attrs: { "springy.kind": "service" } }),
      tx("inner", "svc", 14, 50, "shop.ProductService.bySku", { "spring.transaction.new": false, "spring.transaction.read_only": true }),
      end("c", "outer", 190, 199, "commit"),
    ]);
    expect(cards.map((c) => [c.name, c.level, c.outcome])).toEqual([
      ["shop.OrderService.place", 0, "committed"],
      ["shop.ProductService.bySku", 1, "joined"],
    ]);
    expect(cards[0].steps.map((s) => s.kind)).toEqual(["nested"]);
  });
  it("flags a write inside a read-only transaction", () => {
    const [t] = view([root, tx("tx", "root", 10, 100, "shop.X.y", { "spring.transaction.read_only": true }), sql("w", "tx", 20, 25, "update t set a=?"), end("c", "tx", 90, 99, "commit")]);
    expect(t.insights.join(" ")).toMatch(/read-only but ran a write/);
  });
  it("is empty for requests without user transactions, and explain exposes the cards", () => {
    expect(view([root])).toEqual([]);
    expect(explain([root, tx("tx", "root", 10, 100, "shop.X.y"), end("c", "tx", 90, 99, "commit")]).transactions).toHaveLength(1);
  });
});

describe("rollback notice", () => {
  it("is not shown when the commit was seen", () => {
    const failing = { ...root, attributes: { "http.response.status_code": 500 } };
    const e = explain([failing, tx("tx", "root", 10, 100, "shop.X.y", {}, ex("java.lang.Exception")), sql("w", "tx", 20, 25, "insert into t values (?)"), end("c", "tx", 90, 99, "commit")]);
    expect(e.rollbackUnknown).toBe(false);
  });
});
