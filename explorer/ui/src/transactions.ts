import type { Node } from "./analyze.ts";

export type TxOutcome = "committed" | "rolled-back" | "rollback-only" | "joined" | "unknown";

export interface TxStep {
  kind: "connection" | "sql" | "http" | "messaging" | "nested";
  label: string;
  ms: number;
  offsetMs: number;
  write: boolean;
  rolledBack: boolean;
  error: boolean;
}

export interface TxView {
  /** Method, e.g. "OrderService.place". */
  name: string;
  service: string;
  level: number;
  propagation: string | null;
  isolation: string | null;
  readOnly: boolean | null;
  timeoutSeconds: number | null;
  joinsOuter: boolean;
  outcome: TxOutcome;
  totalMs: number;
  offsetMs: number;
  endMs: number | null;
  /** The exception that left the method, if any (type only: messages are not shown). */
  exception: string | null;
  steps: TxStep[];
  writesUndone: number;
  /** Plain-language observations, worded as possibilities. */
  insights: string[];
}

const attr = (n: Node, k: string) => n.span.attributes[k];
const isBoundary = (n: Node) => attr(n, "springy.kind") === "transaction" && n.span.name.startsWith("@Transactional");
const isEnd = (n: Node) => attr(n, "springy.kind") === "transaction" && attr(n, "spring.transaction.outcome") !== undefined;
const isWriteSql = (sql: string | null) => /^\s*(insert|update|delete|merge)\b/i.test(sql ?? "");
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const fmt = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

function target(n: Node): string {
  const u = attr(n, "url.full");
  if (typeof u !== "string") return "";
  try {
    const x = new URL(u);
    return ` ${x.host}${x.pathname}`;
  } catch {
    return "";
  }
}

function card(b: Node, level: number): TxView {
  const steps: TxStep[] = [];
  const ends: Node[] = [];
  const walk = (n: Node) => {
    for (const c of n.children) {
      if (c.span.serviceName !== b.span.serviceName) continue;
      if (isBoundary(c)) {
        steps.push({ kind: "nested", label: c.span.name.replace(/^@Transactional /, "").replace(/ \(joins outer\)$/, ""), ms: c.durationMs, offsetMs: c.offsetMs - b.offsetMs, write: false, rolledBack: false, error: c.error });
        continue;
      }
      if (isEnd(c)) {
        ends.push(c);
        continue;
      }
      const rel = c.offsetMs - b.offsetMs;
      if (c.category === "database") {
        steps.push({ kind: "sql", label: clip((c.detail ?? c.label).replace(/\s+/g, " ").trim(), 110), ms: c.durationMs, offsetMs: rel, write: isWriteSql(c.detail), rolledBack: c.rolledBack, error: c.error });
      } else if (c.category === "db-connection") {
        steps.push({ kind: "connection", label: "Database connection acquired", ms: c.durationMs, offsetMs: rel, write: false, rolledBack: false, error: c.error });
      } else if (c.category === "http-client" || c.category === "messaging") {
        steps.push({ kind: c.category === "http-client" ? "http" : "messaging", label: `${c.label}${target(c)}`, ms: c.durationMs, offsetMs: rel, write: false, rolledBack: false, error: c.error });
        continue; // what the other side did is not part of this transaction
      }
      walk(c);
    }
  };
  walk(b);
  steps.sort((x, y) => x.offsetMs - y.offsetMs);

  const joinsOuter = attr(b, "spring.transaction.new") === false;
  const end = ends[0];
  const outcome: TxOutcome = !end
    ? joinsOuter ? "joined" : "unknown"
    : /rollback-only/i.test(end.span.name) ? "rollback-only"
    : attr(end, "spring.transaction.outcome") === "rollback" ? "rolled-back" : "committed";
  const exEvent = (b.span.events ?? []).find((e) => e.name === "exception");
  const exception = exEvent ? String(exEvent.attributes["exception.type"] ?? "Exception").split(".").pop()! : null;
  const readOnly = typeof attr(b, "spring.transaction.read_only") === "boolean" ? (attr(b, "spring.transaction.read_only") as boolean) : null;
  const timeout = attr(b, "spring.transaction.timeout_seconds");
  const writesUndone = steps.filter((s) => s.rolledBack).length;
  const remoteMs = steps.filter((s) => s.kind === "http" || s.kind === "messaging").reduce((t, s) => t + s.ms, 0);

  const insights: string[] = [];
  if (outcome === "committed" && exception) {
    insights.push(
      `${exception} left the method, but the transaction still committed. By default Spring rolls back only for RuntimeException and Error, so a checked exception commits unless the method sets rollbackFor (or this one is listed in noRollbackFor).`,
    );
  }
  if (!joinsOuter && remoteMs >= 50 && b.durationMs > 0 && remoteMs / b.durationMs >= 0.3) {
    insights.push(
      `The transaction stayed open for ${fmt(remoteMs)} ms of remote calls (${Math.round((remoteMs / b.durationMs) * 100)}% of its time). A slow downstream service keeps the transaction, and usually its database connection and locks, busy. Consider making the call outside the transaction.`,
    );
  }
  if (readOnly && steps.some((s) => s.write)) {
    insights.push("This transaction is marked read-only but ran a write. Depending on the database and driver, that write may be rejected or silently skipped.");
  }
  if (outcome === "rolled-back" && writesUndone > 0) {
    insights.push(`${writesUndone} write${writesUndone === 1 ? " was" : "s were"} undone by the rollback.`);
  }

  return {
    name: b.span.name.replace(/^@Transactional /, "").replace(/ \(joins outer\)$/, ""),
    service: b.span.serviceName,
    level,
    propagation: typeof attr(b, "spring.transaction.propagation") === "string" ? (attr(b, "spring.transaction.propagation") as string) : null,
    isolation: typeof attr(b, "spring.transaction.isolation") === "string" ? (attr(b, "spring.transaction.isolation") as string) : null,
    readOnly,
    timeoutSeconds: typeof timeout === "number" ? timeout : null,
    joinsOuter,
    outcome,
    totalMs: b.durationMs,
    offsetMs: b.offsetMs,
    endMs: end ? end.durationMs : null,
    exception,
    steps,
    writesUndone,
    insights,
  };
}

/** One card per user-code @Transactional boundary, outermost first. Joined boundaries nest under the one they joined. */
export function analyzeTransactions(roots: Node[]): TxView[] {
  const out: TxView[] = [];
  const visit = (n: Node, level: number) => {
    let next = level;
    if (isBoundary(n)) {
      out.push(card(n, level));
      next = level + 1;
    }
    n.children.forEach((c) => visit(c, next));
  };
  roots.forEach((r) => visit(r, 0));
  return out;
}
