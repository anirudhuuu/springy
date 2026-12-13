#!/usr/bin/env bash
# Gate 4: the graph is built from observed traffic, not config.
#  - only /api/ping called  -> no request-driven DB edge (pool upkeep may show as background-only)
#  - DB endpoint called     -> Postgres node + edge appear, attributed to requests
#  - never-called things (Redis, Kafka) are absent, not shown as broken
set -euo pipefail
BASE=${BASE:-http://127.0.0.1:8080}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}

graph() { curl -s "$RECEIVER/api/graph?sinceMinutes=${1:-0}${2:+&app=$2}"; }
check() { python3 -c "$1" "$(graph "${2:-0}" "${3:-}")"; }

curl -s -X DELETE "$RECEIVER/api/traces" >/dev/null
for i in 1 2 3; do curl -s -o /dev/null "$BASE/api/ping"; done
sleep 2
check '
import json, sys
g = json.loads(sys.argv[1]); ids = {n["id"] for n in g["nodes"]}
assert "service:simple-catalog" in ids, ids
req_db = [e for e in g["edges"] if e["to"].startswith("db:") and e["fromRequests"] > 0]
assert not req_db, f"request-driven DB edge before any DB call: {req_db}"
bg = [e for e in g["edges"] if e["to"].startswith("db:")]
if bg: print("  (pool background activity seen: %d spans, drawn dashed as background-only)" % bg[0]["background"])
assert any(e["from"] == "clients" and e["to"] == "service:simple-catalog" for e in g["edges"])
print(f"  after /api/ping only: nodes {sorted(ids)}")
'

curl -s -o /dev/null -X POST "$BASE/api/items" -H 'Content-Type: application/json' -d '{"name":"gate4","price":2}'
curl -s -o /dev/null "$BASE/api/items"
sleep 2
check '
import json, sys
g = json.loads(sys.argv[1]); ids = {n["id"] for n in g["nodes"]}
db = [e for e in g["edges"] if e["to"].startswith("db:postgresql")]
assert db, f"no Postgres edge after DB endpoint: {ids}"
assert db[0]["fromRequests"] > 0, db[0]
assert not any("redis" in i or i.startswith("messaging:") for i in ids), f"unobserved deps shown: {ids}"
assert not any(n["stats"].get("errors") for n in g["nodes"]), "something marked as failing"
e = db[0]
print("  after DB endpoint:    %s edge, %d queries (%d from requests), p95 %.2f ms" % (e["to"], e["count"], e["fromRequests"], e["p95Ms"]))
print("  top ops: " + "; ".join("%s x%d" % (o["operation"][:50], o["count"]) for o in e["top"][:3]))
'
check '
import json, sys
g = json.loads(sys.argv[1]); assert any(n["id"] == "service:simple-catalog" for n in g["nodes"])
print("  filters (last 5 min, app=simple-catalog): ok")
' 5 simple-catalog
echo "PASS: Gate 4 (observed graph)"
