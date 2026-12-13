#!/usr/bin/env bash
# Gate 9: a request slowed by GC is explained as GC, not blamed on whatever code was running.
#  1. GC events arrive per app with wall-clock times (/api/jvm-events), and the uploads never show as traces
#  2. Under memory pressure (export fixture, 128 MB heap), the slow export trace carries the overlapping
#     stop-the-world pauses and the explanation names order-service's GC
#  3. A small export under no pressure is NOT blamed on GC (no false positive)
# ROWS=350000 shows the next stage: GC thrashing ending in OutOfMemoryError (also explained).
# Needs: explorer stack + App C with compose.otel.yaml (agent extension with GC events).
set -uo pipefail
cd "$(dirname "$0")/.."
GW=${GW:-http://127.0.0.1:8100}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}
UI=../../explorer/ui
K='X-API-Key: demo-key'
fail=0
ok()  { echo "  ✅ $*"; }
bad() { echo "  ❌ $*"; fail=1; }
explain() { (cd "$UI" && RECEIVER="$RECEIVER" node src/explain-cli.ts "$@"); }

for i in $(seq 1 120); do curl -sf -H "$K" "$GW/api/orders" >/dev/null && break; sleep 1; done
curl -s -X DELETE "$RECEIVER/api/data" >/dev/null

# Find the newest trace whose order-service part served /api/orders/export, with its GC pauses.
find_export() { # $1 = "pressure" | "calm"
  python3 - "$RECEIVER" "$1" <<'PY'
import json, sys, urllib.request
r, mode = sys.argv[1], sys.argv[2]
get = lambda p: json.load(urllib.request.urlopen(r + p))
best = None
for t in get("/api/traces?limit=100"):
    d = get("/api/traces/" + t["traceId"])
    if not any(s["serviceName"] == "order-service" and s["attributes"].get("http.route") == "/api/orders/export" for s in d["spans"]):
        continue
    score = sum(p["overlapMillis"] for p in d["gcPauses"])
    if mode == "calm":
        print(t["traceId"]); break          # newest
    if best is None or score > best[0]: best = (score, t["traceId"])
if mode == "pressure" and best: print(best[1])
PY
}

echo "3) calm: small export, no pressure"
for i in 1 2 3; do curl -s -o /dev/null -H "$K" "$GW/api/orders/export?rows=2000"; done
sleep 3
id=$(find_export calm)
if [ -z "$id" ]; then bad "no export trace found"; else
  out=$(explain "$id")
  python3 -c '
import json,sys; e=json.loads(sys.argv[1]); print("     UI says:", e["sentence"])
sys.exit(0 if not e["gc"] or e["gc"]["share"] < 0.4 else 1)' "$out" && ok "small export not blamed on GC" || bad "false GC blame on a calm request"
fi

echo "2) pressure: 4 concurrent large exports on a 128 MB heap"
for i in 1 2 3 4; do curl -s -o /dev/null -w "     export $i -> %{http_code} in %{time_total}s\n" -H "$K" "$GW/api/orders/export?rows=${ROWS:-120000}" & done
wait
sleep 4   # GC batch flush (2 s) + span export

echo "1) GC events"
python3 - "$RECEIVER" <<'PY' && ok "GC timeline present, uploads hidden" || fail=1
import json, sys, urllib.request
r = sys.argv[1]
get = lambda p: json.load(urllib.request.urlopen(r + p))
ev = get("/api/jvm-events?service=order-service&sinceMinutes=5")
pauses = [e for e in ev if e["pause"]]
assert pauses, f"no GC pauses recorded for order-service ({len(ev)} events)"
longest = max(pauses, key=lambda e: e["durationMs"])
print(f'     order-service: {len(pauses)} pauses, longest {longest["durationMs"]} ms ({longest["gc"]}, {longest["cause"]}); {len(ev) - len(pauses)} concurrent cycles')
for t in get("/api/traces?limit=500"):
    d = get("/api/traces/" + t["traceId"])
    for s in d["spans"]:
        u = str(s["attributes"].get("url.full", ""))
        assert not u.endswith("/v1/jvm-events"), "GC upload leaked into traces"
PY

id=$(find_export pressure)
if [ -z "$id" ]; then bad "no export trace found under pressure"; else
  out=$(explain "$id")
  python3 -c '
import json,sys; e=json.loads(sys.argv[1]); g=e["gc"]
print("     UI says:", e["sentence"][:400])
if g: print("     gc: %.0f ms paused, %.0f%% of request, %d pauses, longest %s (%s)" % (g["pausedMs"], g["share"]*100, g["count"], g["longest"], g["cause"]))
sys.exit(0 if g and g["share"] >= 0.1 else 1)' "$out" \
    && ok "slow export explained with order-service GC pauses" || bad "GC not surfaced on the slow export"
fi

[ $fail = 0 ] && echo "Gate 9: PASS" || { echo "Gate 9: FAIL"; exit 1; }
