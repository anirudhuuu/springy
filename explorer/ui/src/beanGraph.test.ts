import { describe, expect, it } from "vitest";
import { buildBeanGraph, related } from "./beanGraph.ts";
import type { Bean } from "./api.ts";

const b = (name: string, kind: string, dependsOn?: string[]): Bean =>
  ({ name, type: `x.${name}`, scope: "singleton", kind, dependsOn });

const beans = [
  b("orderController", "application", ["orderService"]),
  b("orderService", "application", ["orderRepository", "paymentClient"]),
  b("orderRepository", "application", ["entityManagerFactory"]),
  b("paymentClient", "application", []),
  b("entityManagerFactory", "framework", ["dataSource"]),
  b("dataSource", "framework", []),
];

describe("buildBeanGraph", () => {
  it("lays controllers left of their services and repositories", () => {
    const g = buildBeanGraph(beans, false);
    const col = (n: string) => g.nodes.find((x) => x.bean.name === n)!.col;
    expect(col("orderController")).toBe(0);
    expect(col("orderService")).toBe(1);
    expect(col("orderRepository")).toBe(2);
    expect(g.edges).toContainEqual({ from: "orderService", to: "paymentClient" });
  });
  it("shows only directly used framework beans when asked", () => {
    const names = buildBeanGraph(beans, true).nodes.map((n) => n.bean.name);
    expect(names).toContain("entityManagerFactory");
    expect(names).not.toContain("dataSource");
    expect(buildBeanGraph(beans, false).nodes.map((n) => n.bean.name)).not.toContain("entityManagerFactory");
  });
  it("survives cycles", () => {
    const g = buildBeanGraph([b("a", "application", ["b"]), b("b", "application", ["a"])], false);
    expect(g.nodes).toHaveLength(2);
  });
  it("flags metadata from an older agent", () => {
    expect(buildBeanGraph([b("a", "application")], false).noDependencyData).toBe(true);
    expect(buildBeanGraph(beans, false).noDependencyData).toBe(false);
  });
});

describe("related", () => {
  it("finds transitive dependencies and dependents", () => {
    const g = buildBeanGraph(beans, true);
    const r = related(g.edges, "orderService");
    expect([...r.dependencies].sort()).toEqual(["entityManagerFactory", "orderRepository", "paymentClient"]);
    expect([...r.dependents]).toEqual(["orderController"]);
  });
});
