#!/usr/bin/env bash
# Gate 11: comparing two requests to the same endpoint.
#  - a fast and a slow call: the slower one is named slower, with the database step as the cause and the right size
#  - the step differences add up to the total difference (no double counting)
#  - swapping the two flips the direction
#  - two different endpoints get a "different endpoints" warning instead of a confident answer
set -euo pipefail
cd "$(dirname "$0")/.."
BASE=${BASE:-http://127.0.0.1:8080}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}
UI=../../explorer/ui
fail=0
ok()  { echo "  ✅ $*"; }
bad() { echo "  ❌ $*"; fail=1; }

for i in $(seq 1 90); do curl -sf "$BASE/api/ping" >/dev/null && break; sleep 1; done
curl -s -X DELETE "$RECEIVER/api/traces" >/dev/null
for s in 0.05 0.05 0.05; do curl -s -o /dev/null "$BASE/api/items/slow-count?seconds=$s"; done   # warm up
sleep 1
curl -s -o /dev/null "$BASE/api/items/slow-count?seconds=0.05"; sleep 1
curl -s -o /dev/null "$BASE/api/items/slow-count?seconds=0.45"; sleep 1
curl -s -o /dev/null "$BASE/api/ping"
sleep 4

ids=$(curl -s "$RECEIVER/api/traces?limit=100" | python3 -c "
import json,sys
ts=sorted(json.load(sys.stdin), key=lambda t:t['startNanos'])
sc=[t for t in ts if t['route']=='/api/items/slow-count']
ping=[t for t in ts if t['route']=='/api/ping'][-1]
print(sc[-2]['traceId'], sc[-1]['traceId'], ping['traceId'])")
read -r FAST SLOW PING <<<"$ids"
cmp() { (cd "$UI" && RECEIVER="$RECEIVER" node src/explain-cli.ts compare "$1" "$2"); }

echo "1) fast baseline vs slow request"
out=$(cmp "$FAST" "$SLOW")
python3 -c '
import json,sys
c=json.loads(sys.argv[1]); top=c["steps"][0]
print("     UI says:", c["sentence"])
assert "slower" in c["sentence"], c["sentence"]
assert top["category"]=="database" and top["kind"]=="slower", top
assert 330 <= top["deltaMs"] <= 470, top["deltaMs"]
assert abs(c["stepDeltaSum"]-c["deltaMs"]) < 1.0, (c["stepDeltaSum"], c["deltaMs"])
assert c["sameEndpoint"]' "$out" && ok "slower, caused by the database step (+400 ms), differences add up to the total" || bad "fast vs slow not explained"

echo "2) swapped: the other direction"
out=$(cmp "$SLOW" "$FAST")
python3 -c '
import json,sys
c=json.loads(sys.argv[1]); print("     UI says:", c["sentence"])
assert "faster" in c["sentence"] and c["deltaMs"] < -300' "$out" && ok "faster than the baseline" || bad "swap did not flip"

echo "3) different endpoints"
out=$(cmp "$FAST" "$PING")
python3 -c '
import json,sys
c=json.loads(sys.argv[1]); assert not c["sameEndpoint"]; assert any("different endpoints" in n for n in c["notes"]), c["notes"]' "$out" \
  && ok "warns that the endpoints differ" || bad "no warning for different endpoints"

[ "$fail" -eq 0 ] && echo "PASS: Gate 11 (request comparison)" || { echo "FAIL: Gate 11"; exit 1; }
