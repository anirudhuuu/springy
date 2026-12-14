import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { CATEGORY_LABEL, type TraceDetail } from "./analyze.ts";
import { compareTraces, type Side } from "./compare.ts";

const f = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${f(Math.abs(x))} ms`;
const TOP = 10;

function Card({ title, s }: { title: string; s: Side }) {
  return (
    <div className="cmpcard">
      <div className="muted">{title}</div>
      <strong className="cmptitle">{s.title}</strong>
      <div>
        <span className={s.status != null && s.status >= 400 ? "tag errtag" : "tag"}>{s.status ?? "?"}</span>{" "}
        <strong>{f(s.totalMs)} ms</strong>
      </div>
      <div className="muted">{s.sqlCount} SQL · {f(s.sqlMs)} ms in the database</div>
    </div>
  );
}

export function Compare(props: { baseline: TraceDetail; current: TraceDetail; onClose: () => void; onOpenBaseline: () => void }) {
  const c = useMemo(() => compareTraces(props.baseline, props.current), [props.baseline, props.current]);
  const [all, setAll] = useState(false);
  const shown = (all ? c.steps : c.steps.slice(0, TOP)).filter((s) => s.kind !== "same" || all);
  const max = Math.max(0.001, ...c.steps.map((s) => Math.abs(s.deltaMs)));
  const catMax = Math.max(0.001, ...c.categories.map((s) => Math.abs(s.deltaMs)));

  return (
    <div className="compare">
      <div className="cmpbar">
        <Button variant="outline" size="xs" onClick={props.onClose}>← Back to this request</Button>
        <Button variant="outline" size="xs" onClick={props.onOpenBaseline}>Open the baseline</Button>
      </div>
      <div className="cmpcards">
        <Card title="Baseline" s={c.baseline} />
        <div className={`cmpdelta ${c.deltaMs > 0 ? "worse" : c.deltaMs < 0 ? "better" : ""}`}>
          {signed(c.deltaMs)}
          {c.deltaPct != null && <small>{c.deltaPct >= 0 ? "+" : "−"}{Math.abs(Math.round(c.deltaPct))}%</small>}
        </div>
        <Card title="This request" s={c.thisRequest} />
      </div>

      <p className="explain" role="status">{c.sentence}</p>
      {c.notes.map((n) => (
        <p key={n} className="finding" role="note">{n}</p>
      ))}

      <h3 className="cmphead">Where the difference is</h3>
      <p className="muted cmpnote">Each step's own time (time not spent in the steps under it), so the differences add up to the total.</p>
      <table className="cmptable" aria-label="Step differences">
        <thead>
          <tr><th>Step</th><th className="num">Baseline</th><th className="num">This request</th><th className="cmpbarcol">Difference</th></tr>
        </thead>
        <tbody>
          {shown.map((s) => (
            <tr key={s.key} className={s.kind === "same" ? "muted" : ""}>
              <td>
                <span className={`tag cat-${s.category}`}>{CATEGORY_LABEL[s.category]}</span>{" "}
                <span className="cmplabel">{s.label}</span>
                {s.kind === "only-this" && <span className="tag warntag">only in this request</span>}
                {s.kind === "only-baseline" && <span className="tag">only in the baseline</span>}
              </td>
              <td className="num">{s.countBaseline ? `${s.countBaseline > 1 ? `${s.countBaseline}× · ` : ""}${f(s.msBaseline)} ms` : "—"}</td>
              <td className="num">{s.countThis ? `${s.countThis > 1 ? `${s.countThis}× · ` : ""}${f(s.msThis)} ms` : "—"}</td>
              <td className="cmpbarcol">
                <span className="cmpbarwrap">
                  <span className={s.deltaMs > 0 ? "cmpbar-fill worse" : "cmpbar-fill better"} style={{ width: `${(Math.abs(s.deltaMs) / max) * 100}%` }} />
                </span>
                <span className="cmpnum">{signed(s.deltaMs)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {c.steps.length > TOP && (
        <Button variant="outline" size="xs" onClick={() => setAll(!all)}>{all ? "Show only the biggest differences" : `Show all ${c.steps.length} steps`}</Button>
      )}

      <h3 className="cmphead">By kind of work</h3>
      <table className="cmptable" aria-label="Category differences">
        <tbody>
          {c.categories.filter((x) => Math.abs(x.deltaMs) >= 0.05 || x.msThis >= 0.5 || x.msBaseline >= 0.5).map((x) => (
            <tr key={x.category}>
              <td><span className={`tag cat-${x.category}`}>{CATEGORY_LABEL[x.category]}</span></td>
              <td className="num">{f(x.msBaseline)} ms</td>
              <td className="num">{f(x.msThis)} ms</td>
              <td className="cmpbarcol">
                <span className="cmpbarwrap">
                  <span className={x.deltaMs > 0 ? "cmpbar-fill worse" : "cmpbar-fill better"} style={{ width: `${(Math.abs(x.deltaMs) / catMax) * 100}%` }} />
                </span>
                <span className="cmpnum">{signed(x.deltaMs)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
