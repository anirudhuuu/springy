import type { SpringContext } from "./api.ts";

export interface ParamSpec {
  name: string;
  in: "path" | "query" | "header";
  required: boolean;
  example?: string;
}

/** One callable operation of the app, from its Spring mappings and, when available, its OpenAPI spec. */
export interface Endpoint {
  key: string;
  method: string;
  path: string;
  summary?: string;
  group: string;
  params: ParamSpec[];
  /** An example JSON request body. */
  body?: string;
  source: "spring" | "openapi";
}

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

/** `/users/{id:\d+}` -> `/users/{id}`; a trailing slash is not significant. */
export function normalizePath(path: string): string {
  const p = path.replace(/\{([^}:/]+):[^}]*\}/g, "{$1}");
  return p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p;
}

const keyOf = (method: string, path: string) => `${method} ${normalizePath(path)}`;

/** `dev.app.Foo$Bar#list(int)` -> { group: "Bar", summary: "list" } */
function describeHandler(handler: string): { group: string; summary: string } {
  const [cls, method = ""] = handler.split("#");
  const simple = cls.split(/[.$]/).filter(Boolean).pop() ?? "Other";
  const group = simple.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  return { group, summary: method.replace(/\(.*$/, "") };
}

/** The app's own mappings; the OpenAPI library's endpoints (springdoc) are not the app's API. */
export const isAppMapping = (m: { handler: string }) => !m.handler.startsWith("org.springdoc.");

export function endpointsFromSpring(ctx: SpringContext | undefined): Endpoint[] {
  if (!ctx) return [];
  const out: Endpoint[] = [];
  for (const m of ctx.mappings) {
    const { group, summary } = describeHandler(m.handler);
    if (!isAppMapping(m)) continue;
    for (const raw of m.patterns) {
      const path = normalizePath(raw);
      if (path.includes("*") || path === "/error") continue;
      for (const method of m.methods.length ? m.methods : ["GET"]) {
        const upper = method.toUpperCase();
        out.push({
          key: keyOf(upper, path),
          method: upper,
          path,
          summary,
          group,
          source: "spring",
          params: [...path.matchAll(/\{([^}]+)\}/g)].map((x) => ({ name: x[1], in: "path" as const, required: true })),
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- OpenAPI

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function resolveRef(root: Json, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  let cur: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    if (!isObj(cur)) return undefined;
    cur = cur[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return cur;
}

const deref = (root: Json, v: unknown): unknown => (isObj(v) && typeof v.$ref === "string" ? resolveRef(root, v.$ref) : v);

/** A plausible example value for a JSON schema, so a POST body is ready to send. */
export function exampleFromSchema(schema: unknown, root: Json, depth = 0, seen: string[] = []): unknown {
  if (depth > 6) return null;
  let s = schema;
  if (isObj(s) && typeof s.$ref === "string") {
    if (seen.includes(s.$ref)) return null;
    seen = [...seen, s.$ref];
    s = resolveRef(root, s.$ref);
  }
  if (!isObj(s)) return null;
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  if (Array.isArray(s.allOf)) {
    const merged: Json = {};
    for (const part of s.allOf) {
      const ex = exampleFromSchema(part, root, depth + 1, seen);
      if (isObj(ex)) Object.assign(merged, ex);
    }
    return merged;
  }
  for (const k of ["oneOf", "anyOf"] as const) {
    const alts = s[k];
    if (Array.isArray(alts) && alts.length) return exampleFromSchema(alts[0], root, depth + 1, seen);
  }
  const type = s.type ?? (isObj(s.properties) ? "object" : undefined);
  switch (type) {
    case "object": {
      const out: Json = {};
      const props = isObj(s.properties) ? s.properties : {};
      for (const [name, p] of Object.entries(props)) out[name] = exampleFromSchema(p, root, depth + 1, seen);
      return out;
    }
    case "array":
      return [exampleFromSchema(s.items, root, depth + 1, seen)];
    case "integer":
    case "number":
      return 0;
    case "boolean":
      return false;
    case "string":
      switch (s.format) {
        case "date-time": return "2024-01-01T00:00:00Z";
        case "date": return "2024-01-01";
        case "uuid": return "00000000-0000-0000-0000-000000000000";
        case "email": return "user@example.com";
        default: return "string";
      }
    default:
      return null;
  }
}

function paramsOf(root: Json, ...lists: unknown[]): ParamSpec[] {
  const byName = new Map<string, ParamSpec>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const p = deref(root, raw);
      if (!isObj(p) || typeof p.name !== "string") continue;
      if (p.in !== "path" && p.in !== "query" && p.in !== "header") continue;
      const schema = deref(root, p.schema);
      const ex = p.example ?? (isObj(schema) ? (schema.example ?? schema.default ?? (Array.isArray(schema.enum) ? schema.enum[0] : undefined)) : undefined);
      byName.set(`${p.in}:${p.name}`, {
        name: p.name,
        in: p.in,
        required: p.in === "path" || p.required === true,
        example: ex === undefined || ex === null ? undefined : String(ex),
      });
    }
  }
  return [...byName.values()];
}

function bodyExample(root: Json, op: Json): string | undefined {
  const rb = deref(root, op.requestBody);
  if (isObj(rb) && isObj(rb.content)) {
    const json = Object.entries(rb.content).find(([type]) => type.includes("json"));
    if (json && isObj(json[1])) {
      const media = json[1];
      const ex = media.example ?? (isObj(media.examples) ? firstExample(root, media.examples) : undefined) ?? exampleFromSchema(media.schema, root);
      return JSON.stringify(ex, null, 2);
    }
    return undefined;
  }
  // Swagger 2: the body is a parameter with in: body.
  for (const raw of Array.isArray(op.parameters) ? op.parameters : []) {
    const p = deref(root, raw);
    if (isObj(p) && p.in === "body") return JSON.stringify(exampleFromSchema(p.schema, root), null, 2);
  }
  return undefined;
}

function firstExample(root: Json, examples: Json): unknown {
  const first = deref(root, Object.values(examples)[0]);
  return isObj(first) ? first.value : undefined;
}

/** Operations of an OpenAPI 3 or Swagger 2 document; anything unreadable is skipped, never thrown. */
export function parseOpenApi(doc: unknown): Endpoint[] {
  if (!isObj(doc) || !isObj(doc.paths)) return [];
  const out: Endpoint[] = [];
  for (const [rawPath, item] of Object.entries(doc.paths)) {
    if (!isObj(item)) continue;
    const path = normalizePath(rawPath);
    for (const method of HTTP_METHODS) {
      const op = item[method];
      if (!isObj(op)) continue;
      const upper = method.toUpperCase();
      const tag = Array.isArray(op.tags) && typeof op.tags[0] === "string" ? op.tags[0] : "API";
      out.push({
        key: keyOf(upper, path),
        method: upper,
        path,
        summary: typeof op.summary === "string" ? op.summary : typeof op.operationId === "string" ? op.operationId : undefined,
        group: tag,
        source: "openapi",
        params: paramsOf(doc, item.parameters, op.parameters),
        body: bodyExample(doc, op),
      });
    }
  }
  return out;
}

/** The OpenAPI operation wins where both know it (it has parameters and bodies); the rest comes from Spring. */
export function mergeEndpoints(spring: Endpoint[], openapi: Endpoint[]): Endpoint[] {
  const byKey = new Map<string, Endpoint>();
  for (const e of spring) byKey.set(e.key, e);
  for (const e of openapi) {
    const known = byKey.get(e.key);
    byKey.set(e.key, known ? { ...e, group: known.group !== "Other" ? known.group : e.group, summary: e.summary ?? known.summary } : e);
  }
  return [...byKey.values()].sort((a, b) => a.group.localeCompare(b.group) || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

// ---------------------------------------------------------------- building a request

export function pathVariables(url: string): string[] {
  return [...new Set([...url.matchAll(/\{([^{}/?#]+)\}/g)].map((m) => m[1]))];
}

export function fillPathVariables(url: string, values: Record<string, string>): string {
  return url.replace(/\{([^{}/?#]+)\}/g, (whole, name: string) => (values[name] ? encodeURIComponent(values[name]) : whole));
}

export function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, "") + (path.startsWith("/") ? path : `/${path}`);
}

/** The URL for an endpoint, with its required query parameters ready to fill in. */
export function urlFor(base: string, e: Endpoint): string {
  const query = e.params.filter((p) => p.in === "query" && p.required).map((p) => `${encodeURIComponent(p.name)}=${p.example ? encodeURIComponent(p.example) : ""}`);
  return joinUrl(base, e.path) + (query.length ? `?${query.join("&")}` : "");
}

export interface DraftRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function toCurl(r: DraftRequest): string {
  const parts = ["curl", "-X", r.method, shq(r.url)];
  for (const [k, v] of Object.entries(r.headers)) parts.push("-H", shq(`${k}: ${v}`));
  if (r.body && r.method !== "GET" && r.method !== "HEAD") parts.push("--data", shq(r.body));
  return parts.join(" ");
}

export function basicAuth(user: string, password: string): string {
  const bytes = new TextEncoder().encode(`${user}:${password}`);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `Basic ${btoa(bin)}`;
}

/** Pretty-prints JSON bodies; anything else is returned as it came. */
export function prettyBody(body: string, contentType: string | undefined): string {
  if (!body) return body;
  if (contentType?.includes("json") || /^\s*[[{]/.test(body)) {
    try { return JSON.stringify(JSON.parse(body), null, 2); } catch { /* not JSON after all */ }
  }
  return body;
}

export const OPENAPI_PATHS = ["/v3/api-docs", "/v2/api-docs", "/openapi.json", "/swagger.json"];

/** Whether the app itself exposes a spec (springdoc, springfox), so it is worth fetching without being asked. */
export function exposesOpenApi(ctx: SpringContext | undefined): string | null {
  if (!ctx) return null;
  const paths = ctx.mappings.flatMap((m) => m.patterns.map(normalizePath));
  return OPENAPI_PATHS.find((p) => paths.includes(p)) ?? null;
}
