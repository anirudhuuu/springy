import type { TxOutcome, TxView } from "./transactions.ts";

const f = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

const OUTCOME: Record<TxOutcome, { text: string; cls: string }> = {
  committed: { text: "Committed", cls: "ok" },
  "rolled-back": { text: "Rolled back", cls: "bad" },
  "rollback-only": { text: "Marked rollback-only", cls: "bad" },
  joined: { text: "Joined outer transaction", cls: "muted" },
  unknown: { text: "Outcome not recorded", cls: "muted" },
};

export function TransactionPanel({ txs }: { txs: TxView[] }) {
  const attention = txs.some((t) => t.outcome === "rolled-back" || t.outcome === "rollback-only" || t.insights.length > 0);
  return (
    <details className="txpanel" open={attention}>
      <summary>
        <strong>Transactions</strong> · {txs.length}
        {txs.some((t) => t.outcome === "rolled-back") && <span className="tag errtag">rolled back</span>}
        {txs.some((t) => t.insights.some((i) => /still committed/.test(i))) && <span className="tag warntag">committed despite an exception</span>}
      </summary>
      {txs.map((t, i) => (
        <section key={i} className={`txcard ${t.outcome}`} style={{ marginLeft: t.level * 18 }} aria-label={`Transaction ${t.name}`}>
          <header>
            <strong className="txname">@Transactional {t.name}</strong>
            {t.propagation && <span className="tag">{t.propagation}</span>}
            <span className="tag">{t.joinsOuter ? "joins outer" : "new transaction"}</span>
            {t.readOnly && <span className="tag">read-only</span>}
            {t.isolation && t.isolation !== "DEFAULT" && <span className="tag">{t.isolation}</span>}
            {t.timeoutSeconds != null && <span className="tag">timeout {t.timeoutSeconds}s</span>}
            <span className="spacer" />
            <span className={`txoutcome ${OUTCOME[t.outcome].cls}`}>{OUTCOME[t.outcome].text}</span>
            <span className="muted">{f(t.totalMs)} ms</span>
          </header>
          <ol className="txsteps">
            {!t.joinsOuter && <li className="txstart">Transaction started</li>}
            {t.steps.map((s, j) => (
              <li key={j} className={`txstep ${s.kind}${s.error ? " err" : ""}`}>
                <span className="txoff">+{f(Math.max(0, s.offsetMs))}</span>
                <span className="txlabel">
                  {s.kind === "nested" ? "↳ joined " : ""}
                  {s.label}
                </span>
                {s.write && <span className="tag">write</span>}
                {s.rolledBack && <span className="tag rbtag">↺ undone</span>}
                {(s.kind === "http" || s.kind === "messaging") && <span className="tag">remote call</span>}
                <span className="txms">{f(s.ms)} ms</span>
              </li>
            ))}
            {t.exception && <li className="txexc">✗ {t.exception} left the method</li>}
            <li className={`txend ${OUTCOME[t.outcome].cls}`}>
              {t.outcome === "joined"
                ? "The outer transaction decides whether this work is committed or rolled back."
                : `${OUTCOME[t.outcome].text}${t.endMs != null ? ` (${f(t.endMs)} ms)` : ""}`}
            </li>
          </ol>
          {t.insights.map((x) => (
            <p key={x} className="finding" role="note">{x}</p>
          ))}
        </section>
      ))}
    </details>
  );
}
