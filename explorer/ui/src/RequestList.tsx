import type { TraceSummary } from "./api.ts";
import { N_PLUS_ONE_MIN } from "./analyze.ts";

const time = (nanos: number) =>
  new Date(nanos / 1e6).toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function RequestList(props: {
  traces: TraceSummary[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const requests = props.traces.filter((t) => t.kind === "SERVER" && t.method);
  return (
    <section className="requests" aria-label="Requests">
      <div className="paneTitle">Requests ({requests.length})</div>
      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>Method</th>
            <th>Route</th>
            <th>Status</th>
            <th className="num" title="SQL statements in the request">SQL</th>
            <th className="num">Duration</th>
          </tr>
        </thead>
        <tbody>
          {requests.map((t) => (
            <tr
              key={t.traceId}
              className={(t.traceId === props.selected ? "sel " : "") + (t.error || (t.status ?? 0) >= 500 ? "err" : "")}
              onClick={() => props.onSelect(t.traceId)}
              tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && props.onSelect(t.traceId)}
            >
              <td className="muted">{time(t.startNanos)}</td>
              <td>{t.method}</td>
              <td className="route">{t.route ?? t.name}</td>
              <td>
                {t.status ?? "?"}
                {(t.error || (t.status ?? 0) >= 500) && <span className="tag errtag">error</span>}
                {(t.status ?? 0) >= 400 && (t.status ?? 0) < 500 && <span className="tag">client error</span>}
              </td>
              <td className="num">
                {t.sqlCount ? t.sqlCount : ""}
                {(t.maxRepeatedSelect ?? 0) >= N_PLUS_ONE_MIN && (
                  <span className="tag warntag" title={`The same SELECT ran ${t.maxRepeatedSelect} times`}>possible N+1</span>
                )}
              </td>
              <td className="num">{t.durationMillis.toFixed(1)} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
