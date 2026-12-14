import type { Span } from "./analyze.ts";

export type FilterState = "passed" | "denied" | "answered";

export interface SecurityFilter {
  name: string;
  /** Time in this filter itself, excluding the filters nested inside it. */
  selfMs: number;
  totalMs: number;
  threw: string | null;
  statusBefore: number;
  statusAfter: number;
  state: FilterState;
}

export interface SecurityAuth {
  authenticated: boolean;
  anonymous: boolean;
  type: string | null;
  authorities: string[];
}

export interface SecurityView {
  service: string;
  status: number | null;
  totalMs: number;
  filters: SecurityFilter[];
  rejectedBy: string | null;
  reason: string | null;
  /** The request got through every filter; later 4xx/5xx statuses are the application's. */
  passed: boolean;
  /** The URL rule that denied the request, parsed from what Spring Security reports. */
  rule: { pattern: string | null; requires: string[] | null; anyAuthenticated: boolean; raw: string } | null;
  auth: SecurityAuth | null;
  /** Set when the error page (/error) was itself denied while rendering the response. */
  errorPageDenied: { rule: string | null } | null;
  /** Plain-language explanation of a 401/403, or null when the request passed. */
  sentence: string | null;
}

const num = (v: unknown) => (typeof v === "number" ? v : v == null ? null : Number(v));
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

function parseFilters(json: unknown, rejectedBy: string | null, passed: boolean): SecurityFilter[] {
  let raw: { n: string; ms: number; t: string | null; b: number; s: number }[] = [];
  try {
    raw = JSON.parse(String(json ?? "[]"));
  } catch {
    return [];
  }
  // Filters outside the one that wrote the response only see the status bubble up, so just the innermost writer counts.
  const writers = raw.flatMap((f, i) => (f.t == null && f.b < 400 && f.s >= 400 ? [i] : []));
  const answerer = writers.length ? writers[writers.length - 1] : -1;
  return raw.map((f, i) => {
    const next = raw[i + 1];
    const state: FilterState = passed || !rejectedBy ? "passed" : f.n === rejectedBy ? "denied" : i === answerer ? "answered" : "passed";
    return {
      name: f.n,
      totalMs: f.ms,
      selfMs: Math.max(0, f.ms - (next ? next.ms : 0)),
      threw: f.t,
      statusBefore: f.b,
      statusAfter: f.s,
      state,
    };
  });
}

export function parseRule(raw: string | null): SecurityView["rule"] {
  if (!raw) return null;
  // Spring Security 6 names the pattern pattern='...'; Spring Security 7 (Boot 4) prints PathPattern [...].
  const pattern =
    /pattern='([^']+)'/.exec(raw)?.[1] ??
    /PathPattern \[([^\]]+)\]/.exec(raw)?.[1] ??
    (raw.startsWith("any request") ? "any request" : null);
  const auths = /authorities=\[([^\]]*)\]/.exec(raw)?.[1];
  const requires = auths ? auths.split(",").map((a) => a.trim()).filter(Boolean) : null;
  return { pattern, requires, anyAuthenticated: /AuthenticatedAuthorizationManager/.test(raw), raw };
}

const who = (a: SecurityAuth | null) =>
  !a ? "" : a.anonymous || !a.authenticated ? "The request was not logged in (anonymous)." : `The request was authenticated with ${a.authorities.length ? a.authorities.join(", ") : "no authorities"}.`;

function sentenceFor(v: Omit<SecurityView, "sentence">): string | null {
  if (!v.rejectedBy) return null;
  const status = v.status ? ` Spring Security answered ${v.status}.` : "";
  const err = v.errorPageDenied
    ? " Note: Spring Security also denied the /error page while building that response, so the real error may be hidden. Permit /error if it should be public."
    : "";
  if (v.rejectedBy === "AuthorizationFilter" || v.rejectedBy === "FilterSecurityInterceptor") {
    const r = v.rule;
    const target = r?.pattern && r.pattern !== "any request" ? r.pattern : "this endpoint";
    const needs = r?.requires?.length
      ? `requires ${r.requires.join(" or ")}`
      : r?.anyAuthenticated
        ? "requires a logged-in user"
        : "is restricted by an authorization rule";
    return `Denied by AuthorizationFilter: ${target} ${needs}. ${who(v.auth)}${status}${err}`.trim();
  }
  if (v.reason?.startsWith("responded")) {
    const hint = /Basic/.test(v.rejectedBy)
      ? "credentials were sent but rejected (wrong username or password)"
      : /Bearer|Jwt|OAuth/.test(v.rejectedBy)
        ? "the token was rejected (invalid, expired or missing a required claim)"
        : "it rejected the request before authorization ran";
    return `Rejected by ${v.rejectedBy}: ${hint}.${status}${err}`.trim();
  }
  return `Rejected by ${v.rejectedBy} (${v.reason ?? "security exception"}).${status}${err}`.trim();
}

/** Reads the "Spring Security filter chain" spans the agent extension records. Null when the request had none. */
export function analyzeSecurity(spans: Span[]): SecurityView | null {
  const chains = spans.filter((s) => s.attributes["springy.kind"] === "security");
  if (chains.length === 0) return null;
  const isError = (s: Span) => s.attributes["spring.security.dispatch"] === "ERROR";
  const requests = chains.filter((s) => !isError(s)).sort((a, b) => a.startNanos - b.startNanos);
  const primary = requests.find((s) => str(s.attributes["spring.security.rejected_by"])) ?? requests[0] ?? chains[0];
  const errChain = chains.find((s) => isError(s) && str(s.attributes["spring.security.rejected_by"]));
  const a = primary.attributes;
  const authenticated = a["spring.security.authenticated"];
  const auth: SecurityAuth | null =
    authenticated === undefined
      ? null
      : {
          authenticated: authenticated === true,
          anonymous: a["spring.security.anonymous"] === true,
          type: str(a["spring.security.auth_type"]),
          authorities: (str(a["spring.security.authorities"]) ?? "").split(",").filter(Boolean),
        };
  const rejectedBy = str(a["spring.security.rejected_by"]);
  const passed = a["spring.security.passed"] === true;
  const base = {
    service: primary.serviceName,
    status: num(a["spring.security.status"]),
    totalMs: (primary.endNanos - primary.startNanos) / 1e6,
    filters: parseFilters(a["spring.security.filters"], rejectedBy, passed),
    rejectedBy,
    passed,
    reason: str(a["spring.security.rejected_reason"]),
    rule: parseRule(str(a["spring.security.rule"])),
    auth,
    errorPageDenied: errChain ? { rule: str(errChain.attributes["spring.security.rule"]) } : null,
  };
  return { ...base, sentence: sentenceFor(base) };
}
