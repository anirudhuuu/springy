import { useEffect, useState } from "react";
import { api, poolAlert, type MetricSeries } from "./api.ts";

/** JVM + connection-pool summary for one app (PRD JVM-01/02, DB-04). Polls every 2 s. */
export function Runtime({ service }: { service: string }) {
  const [m, setM] = useState<MetricSeries[]>([]);
  useEffect(() => {
    let alive = true;
    const tick = () => api.metrics(service).then((x) => alive && setM(x)).catch(() => {});
    tick();
    const id = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [service]);
  if (m.length === 0) return <p className="muted">No runtime metrics yet.</p>;

  const sum = (name: string, pred: (a: Record<string, string>) => boolean = () => true) =>
    m.filter((s) => s.name === name && pred(s.attributes)).reduce((t, s) => t + s.latest, 0);
  const heap = (a: Record<string, string>) => a["jvm.memory.type"] === "heap";
  const heapUsed = sum("jvm.memory.used", heap);
  const heapLimit = sum("jvm.memory.limit", heap);
  const cpu = m.find((s) => s.name === "jvm.cpu.recent_utilization")?.latest;
  const threads = sum("jvm.thread.count");
  const mb = (b: number) => `${Math.round(b / 1048576)} MB`;

  const pools = new Map<string, { used?: MetricSeries; max?: number; pending?: MetricSeries; waitMax?: number }>();
  for (const s of m) {
    const p = s.attributes["pool.name"] ?? s.attributes["db.client.connection.pool.name"];
    if (!p) continue;
    const e = pools.get(p) ?? {};
    const state = s.attributes["state"] ?? s.attributes["db.client.connection.state"];
    if ((s.name === "db.client.connections.usage" || s.name === "db.client.connection.count") && state === "used") e.used = s;
    if (s.name === "db.client.connections.max" || s.name === "db.client.connection.max") e.max = s.latest;
    if (s.name === "db.client.connections.pending_requests" || s.name === "db.client.connection.pending_requests") e.pending = s;
    if (s.name.endsWith("wait_time.max")) e.waitMax = s.max;
    pools.set(p, e);
  }

  return (
    <>
      <h4>Runtime (last 5 min)</h4>
      <table className="ops">
        <tbody>
          <tr><td>Heap</td><td className="num">{mb(heapUsed)} / {heapLimit > 0 ? mb(heapLimit) : "?"}</td>
            <td><Spark points={sumSeries(m.filter((s) => s.name === "jvm.memory.used" && heap(s.attributes)))} /></td></tr>
          <tr><td>CPU (process)</td><td className="num">{cpu != null ? `${Math.round(cpu * 100)}%` : "?"}</td><td /></tr>
          <tr><td>Threads</td><td className="num">{threads}</td><td /></tr>
          {[...pools].map(([name, p]) => {
            const alert = poolAlert({ name, max: p.max, usedPeak: p.used?.max, pendingPeak: p.pending?.max });
            return (
              <tr key={name} className={alert ? "warnRow" : ""}>
                <td>Pool <span className="mono">{name}</span>{alert && <span className="tag errtag">saturated</span>}</td>
                <td className="num">
                  {p.used?.latest ?? "?"}/{p.max ?? "?"} used{p.pending?.max ? ` · peak ${p.pending.max} waiting` : ""}
                  {p.waitMax != null && p.waitMax > 0 ? ` · max wait ${Math.round(p.waitMax)} ms` : ""}
                </td>
                <td><Spark points={p.used?.points ?? []} max={p.max} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function sumSeries(series: MetricSeries[]): [number, number][] {
  const byT = new Map<number, number>();
  for (const s of series) for (const [t, v] of s.points) byT.set(Math.round(t / 1000), (byT.get(Math.round(t / 1000)) ?? 0) + v);
  return [...byT.entries()].sort((a, b) => a[0] - b[0]);
}

/** Tiny line chart; the dashed line marks a limit (e.g. pool max). */
function Spark({ points, max }: { points: [number, number][]; max?: number }) {
  if (points.length < 2) return null;
  const w = 90, h = 22;
  const t0 = points[0][0], t1 = points[points.length - 1][0] || t0 + 1;
  const top = Math.max(max ?? 0, ...points.map((p) => p[1])) || 1;
  const xy = points.map(([t, v]) => `${((t - t0) / (t1 - t0 || 1)) * w},${h - (v / top) * (h - 2) - 1}`).join(" ");
  return (
    <svg width={w} height={h} aria-hidden="true">
      {max != null && <line x1={0} x2={w} y1={1} y2={1} className="sparkMax" />}
      <polyline points={xy} className="spark" />
    </svg>
  );
}
