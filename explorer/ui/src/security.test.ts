import { describe, expect, it } from "vitest";
import { analyzeSecurity, parseRule } from "./security.ts";
import { explain, type Span } from "./analyze.ts";

const ADMIN_RULE = "Deferred [Mvc [pattern='/api/admin/**'], Ant [pattern='/api/admin/**']] -> AuthorityAuthorizationManager[authorities=[ROLE_ADMIN]]";
const filt = (n: string, ms: number, t: string | null, b: number, s: number) => ({ n, ms, t, b, s });

function span(id: string, parent: string | null, start: number, end: number, attributes: Record<string, unknown>, kind = "INTERNAL", name = id): Span {
  return { traceId: "t", spanId: id, parentSpanId: parent, name, kind, startNanos: start * 1e6, endNanos: end * 1e6, statusCode: "UNSET", serviceName: "shop", scope: "x", attributes };
}
const chain = (id: string, attrs: Record<string, unknown>) =>
  span(id, "root", 1, 5, { "springy.kind": "security", "spring.security.dispatch": "REQUEST", ...attrs }, "INTERNAL", "Spring Security filter chain");

const forbidden = (): Span[] => [
  span("root", null, 0, 20, { "http.response.status_code": 403, "http.request.method": "GET", "http.route": "/api/admin/report" }, "SERVER", "GET /api/admin/report"),
  chain("sec", {
    "spring.security.status": 403,
    "spring.security.filters": JSON.stringify([
      filt("SecurityContextHolderFilter", 5, null, 200, 403),
      filt("ExceptionTranslationFilter", 2, null, 200, 403),
      filt("AuthorizationFilter", 0.5, "AuthorizationDeniedException", 200, 200),
    ]),
    "spring.security.rejected_by": "AuthorizationFilter",
    "spring.security.rejected_reason": "AuthorizationDeniedException",
    "spring.security.rule": ADMIN_RULE,
    "spring.security.authenticated": true,
    "spring.security.anonymous": false,
    "spring.security.auth_type": "UsernamePasswordAuthenticationToken",
    "spring.security.authorities": "ROLE_CUSTOMER",
  }),
];

describe("parseRule", () => {
  it("reads the pattern in both Spring Security naming styles", () => {
    expect(parseRule("Mvc [pattern='/api/admin/**'] -> AuthorityAuthorizationManager[authorities=[ROLE_ADMIN]]")?.pattern).toBe("/api/admin/**");
    const boot4 = parseRule("PathPattern [/api/admin/**] -> AuthorityAuthorizationManager[authorities=[ROLE_ADMIN]]");
    expect(boot4?.pattern).toBe("/api/admin/**");
    expect(boot4?.requires).toEqual(["ROLE_ADMIN"]);
  });
});

describe("security explanation", () => {
  it("says which rule denied a logged-in user and what they had", () => {
    const v = analyzeSecurity(forbidden())!;
    expect(v.rejectedBy).toBe("AuthorizationFilter");
    expect(v.sentence).toContain("/api/admin/** requires ROLE_ADMIN");
    expect(v.sentence).toContain("authenticated with ROLE_CUSTOMER");
    expect(v.sentence).toContain("answered 403");
  });
  it("marks the denying filter and the filter that answered, with self-time", () => {
    const f = analyzeSecurity(forbidden())!.filters;
    expect(f.map((x) => x.state)).toEqual(["passed", "answered", "denied"]);
    expect(f[0].selfMs).toBeCloseTo(3);
    expect(f[2].selfMs).toBeCloseTo(0.5);
  });
  it("explains an anonymous 401", () => {
    const spans = forbidden();
    spans[1].attributes["spring.security.status"] = 401;
    spans[1].attributes["spring.security.anonymous"] = true;
    spans[1].attributes["spring.security.authenticated"] = false;
    expect(analyzeSecurity(spans)!.sentence).toContain("not logged in (anonymous)");
  });
  it("explains a rejected password by the filter that answered 401", () => {
    const v = analyzeSecurity([
      span("root", null, 0, 10, { "http.response.status_code": 401 }, "SERVER"),
      chain("sec", {
        "spring.security.status": 401,
        "spring.security.filters": JSON.stringify([filt("SecurityContextHolderFilter", 3, null, 200, 401), filt("BasicAuthenticationFilter", 2, null, 200, 401)]),
        "spring.security.rejected_by": "BasicAuthenticationFilter",
        "spring.security.rejected_reason": "responded 401",
      }),
    ])!;
    expect(v.sentence).toContain("Rejected by BasicAuthenticationFilter");
    expect(v.sentence).toContain("wrong username or password");
    expect(v.filters[1].state).toBe("denied");
  });
  it("warns when the /error page was denied too", () => {
    const spans = [
      ...forbidden(),
      span("err", "root", 6, 8, {
        "springy.kind": "security", "spring.security.dispatch": "ERROR", "spring.security.rejected_by": "AuthorizationFilter",
        "spring.security.rule": "any request -> org.springframework.security.authorization.AuthenticatedAuthorizationManager@1",
      }),
    ];
    expect(analyzeSecurity(spans)!.sentence).toContain("/error");
  });
  it("has nothing to say about a request that passed", () => {
    const spans = forbidden();
    for (const k of ["spring.security.rejected_by", "spring.security.rejected_reason", "spring.security.rule"]) delete spans[1].attributes[k];
    expect(analyzeSecurity(spans)!.sentence).toBeNull();
    expect(analyzeSecurity([span("root", null, 0, 5, {}, "SERVER")])).toBeNull();
  });
  it("leads the request explanation for a 403", () => {
    const e = explain(forbidden());
    expect(e.security?.rejectedBy).toBe("AuthorizationFilter");
    expect(e.sentence).toMatch(/^Denied by AuthorizationFilter/);
  });
});

describe("parseRule", () => {
  it("reads the pattern and required authorities", () => {
    expect(parseRule(ADMIN_RULE)).toMatchObject({ pattern: "/api/admin/**", requires: ["ROLE_ADMIN"] });
    expect(parseRule("any request -> org.x.AuthenticatedAuthorizationManager@1")).toMatchObject({ pattern: "any request", anyAuthenticated: true });
    expect(parseRule(null)).toBeNull();
  });
});

describe("slow authentication", () => {
  it("names the slowest filter when the chain dominates the request", () => {
    const spans = [
      span("root", null, 0, 100, { "http.response.status_code": 200 }, "SERVER", "GET /api/x"),
      span("sec", "root", 1, 90, {
        "springy.kind": "security", "spring.security.dispatch": "REQUEST", "spring.security.status": 200,
        "spring.security.filters": JSON.stringify([filt("SecurityContextHolderFilter", 88, null, 200, 200), filt("BasicAuthenticationFilter", 80, null, 200, 200), filt("AuthorizationFilter", 1, null, 200, 200)]),
      }, "INTERNAL", "Spring Security filter chain"),
    ];
    expect(explain(spans).sentence).toContain("BasicAuthenticationFilter took 79.0 ms");
  });
});

describe("status produced by the application", () => {
  it("is not blamed on security when the request reached the app", () => {
    const spans = [
      span("root", null, 0, 50, { "http.response.status_code": 409 }, "SERVER"),
      chain("sec", {
        "spring.security.status": 409,
        "spring.security.passed": true,
        "spring.security.filters": JSON.stringify([filt("SecurityContextHolderFilter", 30, null, 200, 409), filt("AuthorizationFilter", 20, null, 200, 409)]),
        "spring.security.authenticated": true,
        "spring.security.authorities": "ROLE_CUSTOMER",
      }),
    ];
    const v = analyzeSecurity(spans)!;
    expect(v.passed).toBe(true);
    expect(v.sentence).toBeNull();
    expect(v.filters.map((f) => f.state)).toEqual(["passed", "passed"]);
  });
});
