import { useMemo, useState } from "react";
import { SecurityPanel } from "./SecurityPanel.tsx";
import { TransactionPanel } from "./TransactionPanel.tsx";
import { buildTree, CATEGORY_LABEL, explain, flatten, N_PLUS_ONE_MIN, type Node, type TraceDetail } from "./analyze.ts";

const f = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

export function Waterfall({ trace }: { trace: TraceDetail }) {
  const rows = useMemo(() => flatten(buildTree(trace.spans)), [trace]);
  const e = useMemo(() => explain(trace.spans, trace.gcPauses ?? []), [trace]);
  const [open, setOpen] = useState<string | null>(null);
  const span = Math.max(...rows.map((r) => r.offsetMs + r.durationMs), 0.001);
  const root = rows[0];
  const status = root?.span.attributes["http.response.status_code"];

  return (
    <div>
      <h2 className="traceTitle">
        {root?.label} {status != null && <span className="muted">· {String(status)}</span>}{" "}
        <span className="muted">· {f(e.totalMs)} ms</span>
      </h2>

      <p className="explain" role="status">
        {e.sentence}
      </p>

      {e.gc && e.gc.share < 0.4 && (
        <p className="finding" role="note">
          <strong>{e.gc.message}</strong>
        </p>
      )}
      {e.security && <SecurityPanel sec={e.security} />}
      {e.transactions.length > 0 && <TransactionPanel txs={e.transactions} />}

      {e.sql.count > 0 && (
        <p className="sqlstats" aria-label="SQL summary">
          <strong>{e.sql.count}</strong> SQL {e.sql.count === 1 ? "query" : "queries"} ·{" "}
          <strong>{f(e.sql.totalMs)} ms</strong> in the database
          {e.totalMs > 0 && ` (${Math.min(100, Math.round((e.sql.totalMs / e.totalMs) * 100))}% of this request)`}
        </p>
      )}
      {e.findings.map((x) => (
        <p key={x.sql} className="finding" role="note">
          <strong>{x.message}</strong>
          <span className="sql">{x.sql}</span>
        </p>
      ))}
      {e.findings.length > 0 && (
        <table className="qfreq" aria-label="Query frequency">
          <thead>
            <tr><th>Query</th><th className="num">Times</th><th className="num">Total</th></tr>
          </thead>
          <tbody>
            {e.sql.groups.slice(0, 6).map((g) => (
              <tr key={g.sql} className={g.count >= N_PLUS_ONE_MIN ? "hot" : ""}>
                <td className="sql">{g.sql}</td>
                <td className="num">{g.count}×</td>
                <td className="num">{f(g.totalMs)} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {e.rollbackUnknown && (
        <p className="gap" role="note">
          This request failed after writing to the database. Whether those writes were rolled back is not recorded
          by the current instrumentation (known gap). Do not assume the INSERT/UPDATE below was kept.
        </p>
      )}

      <div className="breakdown" aria-label="Time by category">
        {e.byCategory
          .filter((c) => c.share >= 0.005)
          .map((c) => (
            <div key={c.category} className={`seg cat-${c.category}`} style={{ flexGrow: c.selfMs }}>
              <span>
                {CATEGORY_LABEL[c.category]} {Math.round(c.share * 100)}%
              </span>
            </div>
          ))}
      </div>

      <table className="wf">
        <thead>
          <tr>
            <th className="wfName">Step</th>
            <th>Timeline</th>
            <th className="num">Total</th>
            <th className="num" title="Time in this step itself, excluding its children">Self</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((n) => (
            <Row
              key={n.span.spanId}
              n={n}
              scale={span}
              hot={n.span.spanId === e.hotspot?.span.spanId}
              repeated={e.findings.find((x) => x.sql === n.detail?.replace(/\s+/g, " ").trim())?.count}
              open={open === n.span.spanId}
              onToggle={() => setOpen(open === n.span.spanId ? null : n.span.spanId)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row(props: { n: Node; scale: number; hot: boolean; repeated?: number; open: boolean; onToggle: () => void }) {
  const { n, scale } = props;
  const left = (n.offsetMs / scale) * 100;
  const width = Math.max((n.durationMs / scale) * 100, 0.3);
  return (
    <>
      <tr className={(props.hot ? "hot " : "") + (n.error ? "err" : "")} onClick={props.onToggle} tabIndex={0}
          onKeyDown={(ev) => ev.key === "Enter" && props.onToggle()}>
        <td className="wfName" style={{ paddingLeft: 8 + n.depth * 16 }}>
          <span className={`tag cat-${n.category}`}>{CATEGORY_LABEL[n.category]}</span> {n.label}
          {props.hot && <span className="hotlabel"> ◀ slowest step</span>}
          {n.error && <span className="tag errtag">error</span>}
          {props.repeated && <span className="tag warntag">×{props.repeated} same query</span>}
          {n.rolledBack && <span className="tag rbtag" title="This write was inside a transaction that rolled back">↺ rolled back</span>}
          {n.detail && <div className="sql">{n.detail}</div>}
        </td>
        <td className="track">
          <div className={`bar cat-${n.category}`} style={{ left: `${left}%`, width: `${width}%` }} />
        </td>
        <td className="num">{f(n.durationMs)} ms</td>
        <td className="num">{f(n.selfMs)} ms</td>
      </tr>
      {props.open && (
        <tr className="attrs">
          <td colSpan={4}>
            <dl>
              <dt>scope</dt>
              <dd>{n.span.scope}</dd>
              {Object.entries(n.span.attributes).map(([k, v]) => (
                <div key={k} className="kv">
                  <dt>{k}</dt>
                  <dd>{typeof v === "string" ? v : JSON.stringify(v)}</dd>
                </div>
              ))}
              {n.span.statusMessage && (
                <div className="kv">
                  <dt>status</dt>
                  <dd>{n.span.statusMessage}</dd>
                </div>
              )}
              {(n.span.events ?? []).map((ev, i) => (
                <div key={i} className="kv">
                  <dt>event: {ev.name}</dt>
                  <dd>{JSON.stringify(ev.attributes)}</dd>
                </div>
              ))}
            </dl>
          </td>
        </tr>
      )}
    </>
  );
}
