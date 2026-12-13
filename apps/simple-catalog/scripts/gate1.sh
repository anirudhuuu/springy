#!/usr/bin/env bash
# Gate 1: the stock OTel agent produces ONE trace for POST /api/items containing
# an HTTP server span and a JDBC/Postgres span nested under it.
# Needs: docker compose -f compose.yaml -f compose.otel.yaml up -d (our receiver)
set -euo pipefail
BASE=${BASE:-http://127.0.0.1:8080}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}

for i in $(seq 1 90); do curl -sf "$BASE/api/ping" >/dev/null && break; sleep 1; done

status=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/items" \
  -H 'Content-Type: application/json' -d '{"name":"gate1-book","price":9.99}')
[ "$status" = "201" ] || { echo "FAIL: POST returned $status"; exit 1; }

for i in $(seq 1 20); do
  sleep 1
  rc=0
  python3 - "$RECEIVER" <<'PY' || rc=$?
import json, sys, urllib.request
base = sys.argv[1]
get = lambda p: json.load(urllib.request.urlopen(base + p))
for t in get("/api/traces?limit=50"):
    if t["method"] != "POST" or t["route"] != "/api/items": continue
    d = get("/api/traces/" + t["traceId"])
    spans = d["spans"]; byid = {s["spanId"]: s for s in spans}
    root = next(s for s in spans if s["kind"] == "SERVER" and s["attributes"].get("http.route") == "/api/items")
    def under(s):
        while s.get("parentSpanId"):
            if s["parentSpanId"] == root["spanId"]: return True
            s = byid.get(s["parentSpanId"])
            if s is None: return False
        return False
    db = [s for s in spans if "postgresql" in (s["attributes"].get("db.system"), s["attributes"].get("db.system.name")) and under(s)]
    if not db:
        print(f"FAIL: trace {t['traceId']} has a server span but no Postgres span under it"); sys.exit(2)
    dur = lambda s: (s["endNanos"] - s["startNanos"]) / 1e6
    print(f"PASS: Gate 1, one trace {t['traceId']}: {root['name']} {dur(root):.1f}ms, {len(db)} Postgres span(s) nested")
    for s in spans:
        a = s["attributes"]
        print(f"   {s['name']:<40} {dur(s):7.2f}ms  {a.get('db.query.text') or a.get('db.statement') or ''}")
    sys.exit(0)
sys.exit(1)
PY
  [ $rc -eq 0 ] && exit 0
  [ $rc -eq 2 ] && exit 1
done
echo "FAIL: no POST /api/items trace reached the receiver"; exit 1
