import type { SecurityView } from "./security.ts";

const f = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

export function SecurityPanel({ sec }: { sec: SecurityView }) {
  const a = sec.auth;
  const who = !a ? null : a.anonymous || !a.authenticated ? "not logged in (anonymous)" : a.authorities.join(", ") || "logged in, no authorities";
  const rejected = !!sec.rejectedBy;
  return (
    <details className={rejected ? "secpanel rejected" : "secpanel"} open={rejected}>
      <summary>
        <strong>Spring Security</strong> · {sec.filters.length} filters · {f(sec.totalMs)} ms
        {who && <> · {who}</>}
        {rejected && <span className="tag errtag">{sec.status ?? "rejected"}</span>}
      </summary>
      {sec.rule && (
        <p className="secrule">
          Rule that matched: <code>{sec.rule.pattern ?? "unknown"}</code>
          {sec.rule.requires?.length ? <> requires <strong>{sec.rule.requires.join(" or ")}</strong></> : sec.rule.anyAuthenticated ? <> requires a logged-in user</> : null}
          <span className="muted" title={sec.rule.raw}> (hover for what Spring reported)</span>
        </p>
      )}
      {a?.type && <p className="secauth muted">Authentication: {a.type}. Names and credentials are not recorded.</p>}
      <ol className="secchain" aria-label="Filter chain, in the order Spring runs them">
        {sec.filters.map((x) => (
          <li key={x.name} className={`secfilter ${x.state}`}>
            <span className="secname">{x.name}</span>
            <span className="secms">{f(x.selfMs)} ms</span>
            {x.state === "denied" && <span className="tag errtag">{x.threw ? `threw ${x.threw}` : `answered ${x.statusAfter}`}</span>}
            {x.state === "answered" && <span className="tag warntag">sent {x.statusAfter} response</span>}
          </li>
        ))}
      </ol>
    </details>
  );
}
