#!/usr/bin/env bash
# Gate 5: App B framework behaviour (stock agent + our Spring extension).
#  a) unauthenticated request -> recorded as a failed (401) request
#  b) order -> downstream HTTP span, linked to inventory's own server span (one trace, two apps)
#  c) Redis: miss = GET, SQL, SET; hit = GET only
#  d) @Async audit write stays in the same trace
#  e) rollback: a 'Transaction rollback' span under the @Transactional boundary (extension)
#  f) service layer: @Service method spans (extension)
set -euo pipefail
cd "$(dirname "$0")/.."
SHOP=${SHOP:-http://127.0.0.1:8090}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}
AUTH=alice:wonderland
COMPOSE="docker compose -f compose.yaml -f compose.otel.yaml"

for i in $(seq 1 90); do curl -sf "$SHOP/api/products" >/dev/null && break; sleep 1; done
curl -s -X DELETE "$RECEIVER/api/traces" >/dev/null
$COMPOSE exec -T redis redis-cli FLUSHALL >/dev/null

curl -s -o /dev/null "$SHOP/api/products/1"                                  # a) 401
curl -s -o /dev/null -u $AUTH "$SHOP/api/products/1"                         # c) miss
curl -s -o /dev/null -u $AUTH "$SHOP/api/products/1"                         # c) hit
curl -s -o /dev/null -u $AUTH -X POST -H 'Content-Type: application/json' \
     -d '{"sku":"BOOK-1","quantity":1}' "$SHOP/api/orders"                   # b, d) 201
before=$(curl -s -u $AUTH "$SHOP/api/orders/count?sku=MUG-1" | sed -E 's/.*:([0-9]+).*/\1/')
curl -s -o /dev/null -u $AUTH -X POST -H 'Content-Type: application/json' \
     -d '{"sku":"MUG-1","quantity":999}' "$SHOP/api/orders"                  # e) 409 -> rollback
after=$(curl -s -u $AUTH "$SHOP/api/orders/count?sku=MUG-1" | sed -E 's/.*:([0-9]+).*/\1/')
sleep 3

python3 - "$RECEIVER" "$before" "$after" <<'PY'
import json, sys, urllib.request
base, before, after = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
get = lambda p: json.load(urllib.request.urlopen(base + p))
traces = [t for t in get("/api/traces?limit=200") if t["kind"] == "SERVER" and t["service"] == "shop-api"]
traces.sort(key=lambda t: t["startNanos"])
detail = lambda t: get("/api/traces/" + t["traceId"])["spans"]
fails, gaps = [], []
def find(method, route, status):
    return [t for t in traces if t["method"] == method and t["route"] == route and t["status"] == status]
is_sql = lambda s: s["scope"].endswith("jdbc") and (s["attributes"].get("db.statement") or "").strip()
is_redis = lambda s: s["attributes"].get("db.system") == "redis"

# a) 401
if find("GET", "/api/products/{id}", 401): print("  a) 401 recorded as a failed request (route + status). Security filter-chain detail: not available (expected)")
else: fails.append("a) no 401 request recorded")

# c) cache miss then hit
ok = find("GET", "/api/products/{id}", 200)
if len(ok) >= 2:
    miss = [s["name"] for s in sorted(detail(ok[0]), key=lambda s: s["startNanos"]) if is_redis(s) or is_sql(s)]
    hit = [s["name"] for s in sorted(detail(ok[1]), key=lambda s: s["startNanos"]) if is_redis(s) or is_sql(s)]
    if miss[:1] == ["GET"] and miss[-1:] == ["SET"] and any(n.startswith("SELECT") for n in miss) and hit == ["GET"]:
        print(f"  c) cache miss {miss} / hit {hit}")
    else: fails.append(f"c) unexpected cache spans miss={miss} hit={hit}")
else: fails.append("c) missing product requests")

# b, d) successful order
order = find("POST", "/api/orders", 201)
if order:
    spans = detail(order[0]); by = {s["spanId"]: s for s in spans}
    client = [s for s in spans if s["kind"] == "CLIENT" and "/api/reserve" in str(s["attributes"].get("url.full", ""))]
    linked = [s for s in spans if s["kind"] == "SERVER" and s["serviceName"] == "inventory" and client and s["parentSpanId"] == client[0]["spanId"]]
    if client and linked: print("  b) downstream: shop-api POST /api/reserve -> inventory server span, same trace")
    else: fails.append("b) downstream call not linked to inventory")
    audit = [s for s in spans if "audit_log" in (s["attributes"].get("db.statement") or "")]
    if audit: print("  d) @Async audit INSERT is in the same trace (context propagated across threads)")
    else: fails.append("d) async audit write not in request trace")
else: fails.append("b/d) no 201 order")

g = get("/api/graph?sinceMinutes=0")
edges = {(e["from"], e["to"]) for e in g["edges"]}
if ("service:shop-api", "service:inventory") in edges: print("  b) graph edge shop-api -> inventory (resolved app-to-app)")
else: fails.append("b) graph lacks shop-api -> inventory")
if any(t.startswith("db:redis") for _, t in edges): print("  c) graph shows Redis")
else: fails.append("c) graph lacks Redis")

# e) rollback
failed = find("POST", "/api/orders", 409)
if failed:
    spans = detail(failed[0])
    rb = [s for s in spans if "rollback" in s["name"].lower()]
    ins = [s for s in spans if "insert into shop_orders" in (s["attributes"].get("db.statement") or "")]
    err = [s for s in spans if s["statusCode"] == "ERROR"]
    print(f"  e) failed order: {len(err)} error spans, INSERT shown: {bool(ins)}, rows before/after: {before}/{after} (rolled back: {before == after})")
    if before != after: fails.append("e) order row was not rolled back (app bug)")
    boundary = [s for s in spans if s["name"].startswith("@Transactional OrderService.place")]
    if rb and boundary and rb[0]["parentSpanId"] == boundary[0]["spanId"]:
        print("  e) 'Transaction rollback' span under '@Transactional OrderService.place'")
    else: fails.append("e) no rollback span under the transaction boundary")
    if any(s["name"] == "OrderService.place" and s["attributes"].get("springy.kind") == "service" for s in spans):
        print("  f) service span OrderService.place present")
    else: fails.append("f) no @Service span")
else: fails.append("e) no 409 order")

for g_ in gaps: print("  KNOWN GAP:", g_)
if fails:
    print("FAIL: Gate 5"); [print("  -", f) for f in fails]; sys.exit(1)
print("PASS: Gate 5" + (f", {len(gaps)} known gap(s) logged" if gaps else ""))
PY
