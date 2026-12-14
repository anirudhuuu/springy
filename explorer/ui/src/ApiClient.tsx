import { useEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlassIcon, PaperPlaneRightIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { api, type SendResult, type SpringContext, type TraceSummary } from "./api.ts";
import { N_PLUS_ONE_MIN } from "./analyze.ts";
import {
  basicAuth, endpointsFromSpring, exposesOpenApi, fillPathVariables, joinUrl, mergeEndpoints, OPENAPI_PATHS,
  parseOpenApi, pathVariables, prettyBody, toCurl, urlFor, METHODS, type DraftRequest, type Endpoint,
} from "./endpoints.ts";
import { MethodBadge, StatusBadge } from "@/components/method-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const DEFAULT_BASE = "http://localhost:8080";
const BASES_KEY = "springy.baseUrls";
const HISTORY_MAX = 20;
const TRACE_WAIT_MS = 20_000;

interface HeaderRow { id: number; key: string; value: string }
type AuthKind = "none" | "basic" | "bearer";
interface Auth { kind: AuthKind; user: string; pass: string; token: string }
interface Sent { id: number; at: number; req: DraftRequest; res: SendResult }
type SpecState = { state: "idle" } | { state: "loading" } | { state: "ok"; path: string; count: number } | { state: "none" };

const label = "text-[0.6875rem] font-semibold tracking-widest text-muted-foreground uppercase";

function loadBases(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(BASES_KEY) ?? "{}") as Record<string, string>; } catch { return {}; }
}

let rowId = 0;
const row = (key = "", value = ""): HeaderRow => ({ id: ++rowId, key, value });

export interface ApiClientProps {
  spring: Record<string, SpringContext[]>;
  traces: TraceSummary[];
  onOpenTrace: (traceId: string) => void;
}

export function ApiClient({ spring, traces, onOpenTrace }: ApiClientProps) {
  const apps = useMemo(
    () => Object.values(spring).flatMap((ctxs) => ctxs.filter((c) => c.context.parentId === null)),
    [spring],
  );
  const [appName, setAppName] = useState<string | null>(null);
  const app = apps.find((a) => a.app.name === appName) ?? apps[0];
  const name = app?.app.name ?? "";

  // Where the app listens: what the user typed, else where its traffic came in, else Spring's default.
  const [bases, setBases] = useState<Record<string, string>>(loadBases);
  const detected = useMemo(() => traces.find((t) => t.service === name && t.origin)?.origin, [traces, name]);
  const base = bases[name] ?? detected ?? DEFAULT_BASE;

  const [specs, setSpecs] = useState<Record<string, { eps: Endpoint[]; path: string }>>({});
  const [specStates, setSpecStates] = useState<Record<string, SpecState>>({});
  const specState: SpecState = specStates[name] ?? { state: "idle" };
  const springEps = useMemo(() => endpointsFromSpring(app), [app]);
  const endpoints = useMemo(() => mergeEndpoints(springEps, specs[name]?.eps ?? []), [springEps, specs, name]);
  const [filter, setFilter] = useState("");

  const [method, setMethod] = useState("GET");
  const [url, setUrl] = useState("");
  const [vars, setVars] = useState<Record<string, string>>({});
  const [headers, setHeaders] = useState<HeaderRow[]>([]);
  const [body, setBody] = useState("");
  const [auth, setAuth] = useState<Auth>({ kind: "none", user: "", pass: "", token: "" });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [shown, setShown] = useState<Sent | null>(null);
  const [history, setHistory] = useState<Sent[]>([]);
  const [copied, setCopied] = useState(false);
  const nextId = useRef(0);

  useEffect(() => { if (!url) setUrl(joinUrl(base, "/")); }, [base, url]);

  const changeBase = (next: string) => {
    if (url.startsWith(base)) setUrl(next + url.slice(base.length));
    const updated = { ...bases, [name]: next };
    setBases(updated);
    try { localStorage.setItem(BASES_KEY, JSON.stringify(updated)); } catch { /* storage unavailable: keep it for this session */ }
  };

  // ---- OpenAPI: fetched on its own when the app serves a spec, or on request

  const loadSpec = async (paths: string[]) => {
    const setSpecState = (st: SpecState) => setSpecStates((all) => ({ ...all, [name]: st }));
    setSpecState({ state: "loading" });
    for (const path of paths) {
      const res = await api.send({ method: "GET", url: joinUrl(base, path), headers: { Accept: "application/json" }, body: null, internal: true });
      if (res.error || res.status !== 200 || !res.body) { if (res.error) break; continue; }
      let doc: unknown;
      try { doc = JSON.parse(res.body); } catch { continue; }
      const eps = parseOpenApi(doc);
      if (eps.length === 0) continue;
      setSpecs((s) => ({ ...s, [name]: { eps, path } }));
      setSpecState({ state: "ok", path, count: eps.length });
      return;
    }
    setSpecState({ state: "none" });
  };

  const autoSpec = exposesOpenApi(app);
  const triedAuto = useRef(new Set<string>());
  useEffect(() => {
    if (!name || !autoSpec || triedAuto.current.has(name)) return;
    triedAuto.current.add(name);
    void loadSpec([autoSpec]);
  }, [name, autoSpec]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- choosing an endpoint

  const pick = (e: Endpoint) => {
    setSelectedKey(e.key);
    setMethod(e.method);
    setUrl(urlFor(base, e));
    setVars(Object.fromEntries(e.params.filter((p) => p.in === "path" && p.example).map((p) => [p.name, p.example!])));
    setBody(e.body ?? "");
    const wantsJson = !!e.body || ["POST", "PUT", "PATCH"].includes(e.method);
    setHeaders((hs) => {
      const rest = hs.filter((h) => h.key.toLowerCase() !== "content-type");
      const headerParams = e.params.filter((p) => p.in === "header" && p.required).map((p) => row(p.name, p.example ?? ""));
      const extra = headerParams.filter((p) => !rest.some((h) => h.key.toLowerCase() === p.key.toLowerCase()));
      return [...(wantsJson ? [row("Content-Type", "application/json")] : []), ...rest, ...extra];
    });
    setNotice(null);
  };

  // ---- sending

  const names = pathVariables(url);

  const draft = (): DraftRequest => {
    const hs: Record<string, string> = {};
    for (const h of headers) if (h.key.trim()) hs[h.key.trim()] = h.value;
    const hasAuth = Object.keys(hs).some((k) => k.toLowerCase() === "authorization");
    if (!hasAuth && auth.kind === "basic" && auth.user) hs.Authorization = basicAuth(auth.user, auth.pass);
    if (!hasAuth && auth.kind === "bearer" && auth.token) hs.Authorization = `Bearer ${auth.token}`;
    return { method, url: fillPathVariables(url.trim(), vars), headers: hs, body };
  };

  const send = async () => {
    const missing = names.filter((n) => !vars[n]);
    if (missing.length) { setNotice(`Fill in ${missing.map((n) => `{${n}}`).join(", ")} first.`); return; }
    if (!/^https?:\/\//i.test(url.trim())) { setNotice("The URL must start with http:// or https://"); return; }
    setNotice(null);
    setSending(true);
    const req = draft();
    const res = await api.send({ ...req, body: req.body && !["GET", "HEAD"].includes(req.method) ? req.body : null });
    // The history keeps what was sent without credentials; they live in memory only.
    const safe: DraftRequest = { ...req, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => k.toLowerCase() !== "authorization")) };
    const sent: Sent = { id: ++nextId.current, at: Date.now(), req: safe, res };
    setShown(sent);
    setHistory((h) => [sent, ...h].slice(0, HISTORY_MAX));
    setSending(false);
  };

  const onSendKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey || e.target instanceof HTMLInputElement)) { e.preventDefault(); void send(); }
  };

  const copyCurl = async () => {
    if (!shown) return;
    try { await navigator.clipboard.writeText(toCurl(shown.req)); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
  };

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return endpoints.filter((e) => !q || e.path.toLowerCase().includes(q) || e.method.toLowerCase().includes(q) || e.group.toLowerCase().includes(q) || (e.summary ?? "").toLowerCase().includes(q));
  }, [endpoints, filter]);
  const groups = useMemo(() => {
    const m = new Map<string, Endpoint[]>();
    for (const e of visible) m.set(e.group, [...(m.get(e.group) ?? []), e]);
    return [...m.entries()];
  }, [visible]);

  const trace = shown?.res.traceId ? traces.find((t) => t.traceId === shown.res.traceId) : undefined;
  const waitingForTrace = !!shown?.res.traceId && !trace && !shown.res.error && Date.now() - shown.at < TRACE_WAIT_MS;
  const missingTrace = !!shown?.res.traceId && !trace && !shown.res.error && !waitingForTrace;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[22rem_1fr] md:overflow-hidden">
      {/* ------------------------------------------------ endpoints */}
      <aside className="flex max-h-[45vh] min-h-0 flex-col border-b bg-card md:max-h-none md:border-r md:border-b-0" aria-label="Endpoints">
        <div className="space-y-3 border-b p-4">
          <div>
            <div className={label}>Base URL</div>
            <Input value={base} onChange={(e) => changeBase(e.target.value)} spellCheck={false} className="font-mono text-xs md:text-xs" aria-label="Base URL" />
            <p className="mt-1 text-[0.6875rem] text-muted-foreground">
              {bases[name] ? "Saved for this app." : detected ? "Detected from this app's traffic." : "Spring's default. Change it if your app listens elsewhere."}
            </p>
          </div>
          {apps.length > 1 && (
            <Select value={name} onValueChange={(v) => v && setAppName(v)} clearable={false}>
              <SelectTrigger aria-label="Application" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {apps.map((a) => <SelectItem key={a.app.name} value={a.app.name}>{a.app.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <div className="flex items-center gap-2 border-b border-input focus-within:border-ring">
            <MagnifyingGlassIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Filter ${endpoints.length} endpoints`} className="h-9 border-0 text-xs md:text-xs" aria-label="Filter endpoints" />
          </div>
          <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-muted-foreground" aria-live="polite">
            <span>
              {specState.state === "loading" ? "Looking for an OpenAPI spec…"
                : specState.state === "ok" ? `OpenAPI from ${specState.path}: ${specState.count} operations`
                : specState.state === "none" ? "No OpenAPI spec found. Showing Spring mappings."
                : "From your Spring mappings."}
            </span>
            {specState.state !== "loading" && apps.length > 0 && (
              <Button variant="ghost" size="xs" onClick={() => void loadSpec(OPENAPI_PATHS)}>{specState.state === "ok" ? "Reload" : "Load OpenAPI"}</Button>
            )}
          </div>
        </div>
        <nav className="min-h-0 flex-1 overflow-auto">
          {apps.length === 0 && (
            <p className="p-4 text-xs leading-relaxed text-muted-foreground">
              No Spring app is connected yet. Start yours with the agent
              (<code className="font-mono">./springy run -- mvn spring-boot:run</code>) and its endpoints appear here.
              You can still send a request to any local URL on the right.
            </p>
          )}
          {groups.map(([group, eps]) => (
            <div key={group}>
              <div className={cn(label, "sticky top-0 z-10 border-b bg-card/95 px-4 py-2 backdrop-blur")}>{group}</div>
              {eps.map((e) => (
                <button
                  key={e.key}
                  type="button"
                  onClick={() => pick(e)}
                  aria-pressed={selectedKey === e.key}
                  className={cn(
                    "flex w-full items-start gap-2 border-b px-4 py-2 text-left outline-none hover:bg-muted/60 focus-visible:bg-muted",
                    selectedKey === e.key && "bg-accent hover:bg-accent",
                  )}
                >
                  <MethodBadge method={e.method} className="mt-px" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-xs break-all">{e.path}</span>
                    {e.summary && <span className="block truncate text-[0.6875rem] text-muted-foreground">{e.summary}</span>}
                  </span>
                </button>
              ))}
            </div>
          ))}
          {apps.length > 0 && visible.length === 0 && <p className="p-4 text-xs text-muted-foreground">No endpoint matches “{filter}”.</p>}
        </nav>
      </aside>

      {/* ------------------------------------------------ request + response */}
      <div className="flex min-h-0 min-w-0 flex-col">
        <section className="max-h-[52%] shrink-0 space-y-3 overflow-auto border-b bg-background p-4" aria-label="Request" onKeyDown={onSendKey}>
          <div className="flex items-end gap-3">
            <div className="w-28 shrink-0">
              <Select value={method} onValueChange={(v) => v && setMethod(v)} clearable={false}>
                <SelectTrigger aria-label="Method"><SelectValue /></SelectTrigger>
                <SelectContent>{METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} placeholder={`${DEFAULT_BASE}/api/…`} aria-label="URL" className="min-w-0 flex-1 font-mono text-xs md:text-xs" />
            <Button onClick={() => void send()} disabled={sending || !url.trim()}>
              {sending ? <Spinner /> : <PaperPlaneRightIcon weight="fill" data-icon="inline-start" />}
              Send
              <Kbd className="ml-1 hidden sm:inline-flex">⌘↵</Kbd>
            </Button>
          </div>

          {names.length > 0 && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4 gap-y-2">
              {names.map((n) => (
                <label key={n} className="block">
                  <span className={label}>{`{${n}}`}</span>
                  <Input value={vars[n] ?? ""} onChange={(e) => setVars((v) => ({ ...v, [n]: e.target.value }))} className="h-9 font-mono text-xs md:text-xs" placeholder="value" />
                </label>
              ))}
            </div>
          )}
          {notice && <p className="text-xs font-medium text-destructive" role="alert">{notice}</p>}

          <Tabs defaultValue="body">
            <TabsList variant="underline">
              <TabsTrigger value="body">Body</TabsTrigger>
              <TabsTrigger value="headers">Headers{headers.filter((h) => h.key).length ? ` (${headers.filter((h) => h.key).length})` : ""}</TabsTrigger>
              <TabsTrigger value="auth">Auth{auth.kind !== "none" ? " •" : ""}</TabsTrigger>
            </TabsList>
            <TabsContent value="body" className="pt-3">
              {method === "GET" || method === "HEAD" ? (
                <p className="text-xs text-muted-foreground">{method} requests do not carry a body. Pick POST, PUT or PATCH to send one.</p>
              ) : (
                <Textarea value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} placeholder='{ "name": "value" }' aria-label="Request body" className="min-h-28 font-mono text-xs md:text-xs" />
              )}
            </TabsContent>
            <TabsContent value="headers" className="space-y-1 pt-3">
              {headers.map((h) => (
                <div key={h.id} className="flex items-center gap-2">
                  <Input value={h.key} onChange={(e) => setHeaders((hs) => hs.map((x) => (x.id === h.id ? { ...x, key: e.target.value } : x)))} placeholder="Header" aria-label="Header name" className="h-9 w-48 font-mono text-xs md:text-xs" />
                  <Input value={h.value} onChange={(e) => setHeaders((hs) => hs.map((x) => (x.id === h.id ? { ...x, value: e.target.value } : x)))} placeholder="Value" aria-label="Header value" className="h-9 flex-1 font-mono text-xs md:text-xs" />
                  <Button variant="ghost" size="icon-xs" aria-label="Remove header" onClick={() => setHeaders((hs) => hs.filter((x) => x.id !== h.id))}><XIcon /></Button>
                </div>
              ))}
              <Button variant="ghost" size="xs" onClick={() => setHeaders((hs) => [...hs, row()])}><PlusIcon data-icon="inline-start" />Add header</Button>
            </TabsContent>
            <TabsContent value="auth" className="space-y-3 pt-3">
              <div className="flex gap-1" role="radiogroup" aria-label="Authentication">
                {(["none", "basic", "bearer"] as const).map((k) => (
                  <Button key={k} role="radio" aria-checked={auth.kind === k} size="xs" variant={auth.kind === k ? "default" : "outline"} onClick={() => setAuth((a) => ({ ...a, kind: k }))}>
                    {k === "none" ? "None" : k === "basic" ? "Basic" : "Bearer token"}
                  </Button>
                ))}
              </div>
              {auth.kind === "basic" && (
                <div className="flex gap-3">
                  <Input value={auth.user} onChange={(e) => setAuth((a) => ({ ...a, user: e.target.value }))} placeholder="Username" aria-label="Username" autoComplete="off" className="h-9 text-xs md:text-xs" />
                  <Input type="password" value={auth.pass} onChange={(e) => setAuth((a) => ({ ...a, pass: e.target.value }))} placeholder="Password" aria-label="Password" autoComplete="off" className="h-9 text-xs md:text-xs" />
                </div>
              )}
              {auth.kind === "bearer" && (
                <Input type="password" value={auth.token} onChange={(e) => setAuth((a) => ({ ...a, token: e.target.value }))} placeholder="Token" aria-label="Bearer token" autoComplete="off" className="h-9 font-mono text-xs md:text-xs" />
              )}
              <p className="text-[0.6875rem] text-muted-foreground">
                {auth.kind === "none" ? "Add an Authorization header from here, or in Headers." : "Sent as the Authorization header. Kept in this tab's memory only: never saved, and not kept in the history."}
              </p>
            </TabsContent>
          </Tabs>
        </section>

        <section className="flex min-h-0 flex-1 flex-col bg-card" aria-label="Response" aria-live="polite">
          {!shown ? (
            <div className="m-auto max-w-sm px-6 text-center text-muted-foreground">
              <p className="text-sm text-foreground">Pick an endpoint, then press Send.</p>
              <p className="mt-2 text-xs leading-relaxed">
                The call goes through your Springy agent, so the response comes with its full trace: SQL, security filters and where the time went.
              </p>
            </div>
          ) : (
            <Response sent={shown} trace={trace} waiting={waitingForTrace} missing={missingTrace} copied={copied}
              history={history} onCopy={() => void copyCurl()} onOpenTrace={onOpenTrace} onShow={setShown} />
          )}
        </section>
      </div>
    </div>
  );
}

function Response(props: {
  sent: Sent; trace: TraceSummary | undefined; waiting: boolean; missing: boolean; copied: boolean;
  history: Sent[]; onCopy: () => void; onOpenTrace: (id: string) => void; onShow: (s: Sent) => void;
}) {
  const { sent, trace } = props;
  const res = sent.res;
  const type = res.headers?.["content-type"];
  const text = res.body != null ? prettyBody(res.body, type) : "";
  const size = res.bodyBytes != null ? (res.bodyBytes >= 1024 ? `${(res.bodyBytes / 1024).toFixed(1)} KB` : `${res.bodyBytes} B`) : null;
  const n1 = (trace?.maxRepeatedSelect ?? 0) >= N_PLUS_ONE_MIN;

  return (
    <Tabs defaultValue="body" className="min-h-0 flex-1 gap-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 pt-3">
        {res.error ? (
          <Badge variant="destructive">No response</Badge>
        ) : (
          <>
            <StatusBadge status={res.status} />
            <span className="text-xs tabular-nums">{res.durationMs?.toFixed(0)} ms</span>
            {size && <span className="text-xs text-muted-foreground tabular-nums">{size}</span>}
          </>
        )}
        {trace && (
          <>
            <Chip>{trace.spanCount} spans</Chip>
            {trace.sqlCount ? <Chip tone={n1 ? "danger" : "default"}>{trace.sqlCount} SQL{trace.dbMillis ? ` · ${trace.dbMillis.toFixed(0)} ms` : ""}</Chip> : null}
            {n1 && <Chip tone="danger">possible N+1: same SELECT ×{trace.maxRepeatedSelect}</Chip>}
          </>
        )}
        {props.waiting && <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Spinner className="size-3" />Waiting for the trace…</span>}
        {props.missing && <span className="text-xs text-muted-foreground">No trace arrived. Is this app running with the Springy agent?</span>}
        <span className="flex-1" />
        {trace && <Button size="xs" onClick={() => props.onOpenTrace(trace.traceId)}>Open trace</Button>}
        <Button size="xs" variant="outline" onClick={props.onCopy}>{props.copied ? "Copied" : "Copy cURL"}</Button>
        <TabsList variant="underline" className="order-last w-full">
          <TabsTrigger value="body">Body</TabsTrigger>
          <TabsTrigger value="headers">Headers{res.headers ? ` (${Object.keys(res.headers).length})` : ""}</TabsTrigger>
          <TabsTrigger value="history">History ({props.history.length})</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="body" className="min-h-0 flex-1 overflow-auto p-4">
        {res.error ? (
          <Alert variant="destructive">
            <AlertTitle>Could not get a response</AlertTitle>
            <AlertDescription>{res.error}</AlertDescription>
          </Alert>
        ) : (
          <>
            {res.ignoredHeaders && <p className="mb-2 text-xs text-muted-foreground">Not sent (set by the HTTP client): {res.ignoredHeaders.join(", ")}.</p>}
            {res.binary ? (
              <p className="text-xs text-muted-foreground">Binary response ({type ?? "unknown type"}), {size}. Not shown here.</p>
            ) : text ? (
              <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{text}</pre>
            ) : (
              <p className="text-xs text-muted-foreground">The response has no body.</p>
            )}
            {res.truncated && <p className="mt-2 text-xs text-muted-foreground">Cut at 1 MB.</p>}
          </>
        )}
      </TabsContent>

      <TabsContent value="headers" className="min-h-0 flex-1 overflow-auto p-4">
        {res.headers ? (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 font-mono text-xs">
            {Object.entries(res.headers).map(([k, v]) => (
              <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-all">{v}</dd></div>
            ))}
          </dl>
        ) : <p className="text-xs text-muted-foreground">No response headers.</p>}
      </TabsContent>

      <TabsContent value="history" className="min-h-0 flex-1 overflow-auto">
        {props.history.map((h) => (
          <button key={h.id} type="button" onClick={() => props.onShow(h)}
            className={cn("flex w-full items-center gap-3 border-b px-4 py-2 text-left text-xs outline-none hover:bg-muted/60 focus-visible:bg-muted", h.id === sent.id && "bg-accent hover:bg-accent")}>
            <MethodBadge method={h.req.method} />
            <span className="min-w-0 flex-1 truncate font-mono">{h.req.url.replace(/^https?:\/\/[^/]+/, "")}</span>
            {h.res.error ? <Badge variant="destructive">failed</Badge> : <StatusBadge status={h.res.status} />}
            <span className="w-16 text-right tabular-nums text-muted-foreground">{h.res.durationMs != null ? `${h.res.durationMs.toFixed(0)} ms` : ""}</span>
            <span className="w-16 text-right tabular-nums text-muted-foreground">{new Date(h.at).toLocaleTimeString([], { hour12: false })}</span>
          </button>
        ))}
      </TabsContent>
    </Tabs>
  );
}
