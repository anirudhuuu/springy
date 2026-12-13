#!/usr/bin/env bash
# Gate 1: the stock OTel agent produces ONE trace for POST /api/items containing
# an HTTP server span and a JDBC/Postgres span nested under it.
# Needs: docker compose -f compose.yaml -f compose.otel.yaml up -d
set -euo pipefail
BASE=${BASE:-http://127.0.0.1:8080}
JAEGER=${JAEGER:-http://127.0.0.1:16686}

for i in $(seq 1 90); do curl -sf "$BASE/api/ping" >/dev/null && break; sleep 1; done

start_us=$(( $(date +%s) * 1000000 ))
status=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/items" \
  -H 'Content-Type: application/json' -d '{"name":"gate1-book","price":9.99}')
[ "$status" = "201" ] || { echo "FAIL: POST returned $status"; exit 1; }

from=$(date -u -r $(( start_us / 1000000 - 5 )) +%Y-%m-%dT%H:%M:%SZ)
to=$(date -u -v+1H +%Y-%m-%dT%H:%M:%SZ)
for i in $(seq 1 20); do
  sleep 1
  curl -sf "$JAEGER/api/v3/traces?query.service_name=simple-catalog&query.start_time_min=$from&query.start_time_max=$to&query.num_traces=20" > /tmp/gate1-traces.json || continue
  rc=0
  python3 - /tmp/gate1-traces.json <<'PY' || rc=$?
import json, sys
# Response is OTLP JSON, possibly several {"result":...} chunks back to back.
raw, dec, pos, spans = open(sys.argv[1]).read(), json.JSONDecoder(), 0, []
while pos < len(raw.strip()):
    obj, pos = dec.raw_decode(raw, pos)
    while pos < len(raw) and raw[pos].isspace(): pos += 1
    for rs in obj.get("result", {}).get("resourceSpans", []):
        for ss in rs.get("scopeSpans", []):
            spans += ss.get("spans", [])
def attr(s, k):
    for a in s.get("attributes", []):
        if a["key"] == k:
            v = a["value"]; return next(iter(v.values()))
byid = {s["spanId"]: s for s in spans}
dur = lambda s: (int(s["endTimeUnixNano"]) - int(s["startTimeUnixNano"])) / 1e6
roots = [s for s in spans if s.get("kind") in (2, "SPAN_KIND_SERVER")
         and attr(s, "http.request.method") == "POST" and attr(s, "http.route") == "/api/items"]
if not roots: sys.exit(1)
root = roots[0]
def under(s):
    while s.get("parentSpanId"):
        if s["parentSpanId"] == root["spanId"]: return True
        s = byid.get(s["parentSpanId"])
        if s is None: return False
    return False
trace = [s for s in spans if s["traceId"] == root["traceId"]]
db = [s for s in trace if "postgresql" in (attr(s, "db.system"), attr(s, "db.system.name")) and under(s)]
if not db:
    print(f"FAIL: trace {root['traceId']} has a server span but no Postgres span under it"); sys.exit(2)
print(f"PASS: Gate 1, one trace {root['traceId']}: {root['name']} {dur(root):.1f}ms, {len(db)} Postgres span(s) nested")
for s in sorted(trace, key=lambda s: int(s["startTimeUnixNano"])):
    print(f"   {s['name']:<40} {dur(s):7.2f}ms  {attr(s,'db.query.text') or attr(s,'db.statement') or ''}")
PY
  [ $rc -eq 0 ] && exit 0
  [ $rc -eq 2 ] && exit 1
done
echo "FAIL: no POST /api/items trace reached Jaeger"; exit 1
