#!/usr/bin/env bash
# Gate 6: the PRD failure table as scripted scenarios on App C. Assertions use the explorer's
# own API and analysis (same code the UI uses), not screenshots.
set -uo pipefail
cd "$(dirname "$0")/.."
GW=${GW:-http://127.0.0.1:8100}
PAY=${PAY:-http://127.0.0.1:8102}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}
UI=../../explorer/ui
K='X-API-Key: demo-key'; J='Content-Type: application/json'
COMPOSE="docker compose -f compose.yaml -f compose.otel.yaml"
fail=0
ok()   { echo "  ✅ $*"; }
bad()  { echo "  ❌ $*"; fail=1; }
skip() { echo "  ⏭  $*"; }
order() { curl -s -o /dev/null -w '%{http_code}' -H "$K" -H "$J" -d "{\"customer\":\"$1\",\"lines\":[{\"sku\":\"A\",\"quantity\":1,\"price\":5},{\"sku\":\"B\",\"quantity\":2,\"price\":3}]}" "$GW/api/orders"; }
chaos() { curl -s -o /dev/null -H "$J" -d "$1" "$PAY/admin/chaos"; }
explain() { (cd "$UI" && RECEIVER="$RECEIVER" node src/explain-cli.ts "$@"); }
api() { curl -s "$RECEIVER$1"; }
py() { python3 -c "$1" "${@:2}"; }

for i in $(seq 1 120); do curl -sf -H "$K" "$GW/api/orders" >/dev/null && break; sleep 1; done
chaos '{"delayMs":0,"fail":false}'
curl -s -X DELETE "$RECEIVER/api/traces" >/dev/null
echo "seeding 15 orders..."; for i in $(seq 1 15); do order "c$i" >/dev/null; done; sleep 2

echo "1) Slow API: payment-service delayed 400 ms"
chaos '{"delayMs":400}'; order slow >/dev/null; chaos '{"delayMs":0}'; sleep 2
out=$(explain latest "/api/orders/**")
py '
import json,sys; e=json.loads(sys.argv[1]); h=e["hotspot"]
print("     UI says:", e["sentence"])
sys.exit(0 if h["service"]=="payment-service" and "PaymentController.authorize" in h["label"] else 1)' "$out" \
  && ok "timeline names the slow step in payment-service" || bad "slow step not identified"

echo "2) N+1: list orders"
curl -s -o /dev/null -H "$K" "$GW/api/orders"; sleep 2
out=$(explain latest "/api/orders/**")
py '
import json,sys; e=json.loads(sys.argv[1]); f=[x for x in e["findings"] if x["kind"]=="n-plus-one"]
if f: print("     UI says:", f[0]["message"]); print("     ", f[0]["sql"][:90])
sys.exit(0 if f and f[0]["count"]>=15 and "order_lines" in f[0]["sql"] else 1)' "$out" \
  && ok "N+1 detected: many similar SQL spans in one request" || bad "N+1 not detected"

echo "3) Pool exhausted: 30 concurrent slow reports, pool max 10, timeout 2 s"
codes=$(seq 1 30 | xargs -P 30 -I{} curl -s -o /dev/null -w '%{http_code}\n' -H "$K" "$GW/api/orders/report?seconds=3" | sort | uniq -c | tr '\n' ' ')
echo "     responses: $codes"
sleep 5
failed_id=$(py '
import json,sys,urllib.request
base=sys.argv[1]; get=lambda p: json.load(urllib.request.urlopen(base+p))
for t in get("/api/traces?limit=300"):
    if t["service"]=="api-gateway" and (t["status"] or 0)>=500 and any(s["attributes"].get("http.route")=="/api/orders/report" for s in get("/api/traces/"+t["traceId"])["spans"]):
        print(t["traceId"]); break' "$RECEIVER")
out=$([ -n "$failed_id" ] && explain "$failed_id" || echo '{}')
py '
import json,sys,urllib.request
base, e = sys.argv[1], json.loads(sys.argv[2])
g=json.load(urllib.request.urlopen(base+"/api/graph?sinceMinutes=5&app=order-service"))
db=[x for x in g["edges"] if x["to"].startswith("db:postgresql") and x["pool"]]
p=db[0]["pool"] if db else {}
print("     pool:", {k: p.get(k) for k in ("name","usedPeak","max","pendingPeak")})
print("     UI says:", e.get("sentence","(no failed trace)")[:230])
f=e.get("failure") or {}
sat = p.get("max") and p.get("usedPeak",0) >= p["max"] and p.get("pendingPeak",0) > 0
sys.exit(0 if sat and "Connection is not available" in f.get("message","") else 1)' "$RECEIVER" "$out" \
  && ok "pool saturation visible (used = max, requests waiting); failure explained by its root cause" || bad "pool exhaustion not visible"

echo "4) 401: no API key"
curl -s -o /dev/null "$GW/api/orders"; sleep 2
py '
import json,sys,urllib.request
ts=json.load(urllib.request.urlopen(sys.argv[1]+"/api/traces?limit=50"))
sys.exit(0 if any(t["service"]=="api-gateway" and t["status"]==401 for t in ts) else 1)' "$RECEIVER" \
  && ok "401 recorded as a failed request at the gateway" || bad "401 not recorded"

echo "5) Downed payment-service"
$COMPOSE stop payment-service >/dev/null 2>&1
code=$(order downed); echo "     order returned $code"; sleep 2
py '
import json,sys,urllib.request
base=sys.argv[1]; get=lambda p: json.load(urllib.request.urlopen(base+p))
t=[t for t in get("/api/traces?limit=50") if t["service"]=="api-gateway" and t["method"]=="POST"][0]
spans=get("/api/traces/"+t["traceId"])["spans"]
c=[s for s in spans if s["kind"]=="CLIENT" and "payment-service" in str(s["attributes"].get("url.full","")) and s["statusCode"]=="ERROR"]
ev=[e["attributes"].get("exception.type","") for s in c for e in s.get("events",[]) if e["name"]=="exception"]
print("     failed client span:", c[0]["name"] if c else None, ev[:1])
g=get("/api/graph?sinceMinutes=5&app=order-service")
err=[e for e in g["edges"] if e["from"]=="service:order-service" and e["to"]=="service:payment-service" and e["errors"]>0]
print("     graph edge order-service -> payment-service errors:", err[0]["errors"] if err else 0)
print("     trace:", t["traceId"])
sys.exit(0 if c and err else 1)' "$RECEIVER" \
  && ok "failed HTTP client span to payment-service, edge marked with errors" || bad "downed downstream not visible"
$COMPOSE start payment-service >/dev/null 2>&1
for i in $(seq 1 90); do curl -sf -o /dev/null -H "$J" -d '{}' "$PAY/admin/chaos" && break; sleep 1; done

echo "6) Cache miss then SQL"
skip "covered by App B, Gate 5 (Redis GET miss → SQL → SET, hit → GET only)"

echo "7) Kafka: event delivery and consumer failure"
kafka_check='
import json,sys,urllib.request
base, want = sys.argv[1], sys.argv[2]
get=lambda p: json.load(urllib.request.urlopen(base+p))
for t in get("/api/traces?limit=80"):
    if t["service"]!="api-gateway" or t["method"]!="POST": continue
    spans=get("/api/traces/"+t["traceId"])["spans"]
    prod=[s for s in spans if s["kind"]=="PRODUCER" and s["serviceName"]=="order-service"]
    cons=[s for s in spans if s["kind"]=="CONSUMER" and s["serviceName"]=="payment-service"]
    if want=="ok" and prod and cons and all(c["statusCode"]!="ERROR" for c in cons): sys.exit(0)
    if want=="error" and prod and any(c["statusCode"]=="ERROR" for c in cons):
        ev=[e["attributes"].get("exception.type","").split(".")[-1] for c in cons for e in c.get("events",[])]
        print("     failing consumer spans:", sum(c["statusCode"]=="ERROR" for c in cons), "exception:", ev[:1]); sys.exit(0)
sys.exit(1)'
seen_ok=0; for i in $(seq 1 12); do order "kafka-ok-$i" >/dev/null; sleep 5; py "$kafka_check" "$RECEIVER" ok && { seen_ok=1; break; }; done
seen_err=0; order poison >/dev/null; for i in $(seq 1 15); do sleep 2; py "$kafka_check" "$RECEIVER" error && { seen_err=1; break; }; done
graph_ok=$(py '
import json,sys,urllib.request
g=json.load(urllib.request.urlopen(sys.argv[1]+"/api/graph?sinceMinutes=5")); ids={(e["from"],e["to"]) for e in g["edges"]}
print(int(("service:order-service","messaging:kafka:orders.placed") in ids and ("messaging:kafka:orders.placed","service:payment-service") in ids))' "$RECEIVER")
echo "     producer→consumer in one trace: $seen_ok | poison → failed consumer: $seen_err | graph order-service → kafka → payment-service: $graph_ok"
[ "$seen_ok$seen_err$graph_ok" = "111" ] && ok "Kafka publish → consume traced across apps; poison message shows a failed consumer span" || bad "Kafka scenario not visible"

echo "8) High allocation / GC"
heap=$(py '
import json,sys,urllib.request
m=json.load(urllib.request.urlopen(sys.argv[1]+"/api/metrics?service=order-service&sinceMinutes=5"))
print(round(sum(s["latest"] for s in m if s["name"]=="jvm.memory.used" and s["attributes"].get("jvm.memory.type")=="heap")/1048576))' "$RECEIVER")
skip "GC charts are P1. Heap metric is available (order-service heap ${heap} MB)"

[ $fail = 0 ] && echo "PASS: Gate 6 (PRD failure scenarios)" || { echo "FAIL: Gate 6"; exit 1; }
