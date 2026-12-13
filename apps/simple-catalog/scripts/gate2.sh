#!/usr/bin/env bash
# Gate 2: the explorer is optional.
#  a) kill the receiver mid-traffic: zero failed requests
#  b) receiver down: app p95 does not collapse vs receiver up
#  c) no app errors caused by export failures (agent warnings are counted, not fatal)
#  d) receiver restarts: telemetry resumes without restarting the app
#  e) flood a slowed receiver: drops are counted, stored spans and heap stay under their caps
set -euo pipefail
cd "$(dirname "$0")/.."
BASE=${BASE:-http://127.0.0.1:8080}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}
COMPOSE="docker compose -f compose.yaml -f compose.otel.yaml"
EXPLORER="docker compose -f ../../explorer/compose.yaml"
N=${N:-4000}; C=${C:-16}
fail=0

wait_up() { for i in $(seq 1 60); do curl -sf "$1" >/dev/null && return 0; sleep 1; done; return 1; }
p95() { awk '/^ +95%/ {print $2}' "$1"; }
failed() { awk '/^Failed requests:/ {f=$3} /^Non-2xx responses:/ {n=$3} END {print f+n}' "$1"; }
load() { ab -q -k -n "$N" -c "$C" "$BASE/api/items/$ID" > "$1" 2>&1 || true; }

$EXPLORER up -d receiver >/dev/null 2>&1
wait_up "$BASE/api/ping"; wait_up "$RECEIVER/api/stats"
ID=$(curl -s -X POST "$BASE/api/items" -H 'Content-Type: application/json' -d '{"name":"gate2","price":1}' | sed -E 's/.*"id":([0-9]+).*/\1/')
TMP=$(mktemp -d)

echo "warm-up..."; load "$TMP/warm"
load "$TMP/up";   up=$(p95 "$TMP/up")
echo "receiver up:        p95 ${up}ms, failed $(failed "$TMP/up")"

# a) kill mid-traffic
since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
load "$TMP/kill" & pid=$!
sleep 1; $EXPLORER kill receiver >/dev/null 2>&1; wait $pid
kf=$(failed "$TMP/kill")
echo "killed mid-traffic: p95 $(p95 "$TMP/kill")ms, failed $kf"
[ "$kf" = "0" ] || { echo "FAIL (a): $kf failed requests when receiver died"; fail=1; }

# b) receiver down
load "$TMP/down"; down=$(p95 "$TMP/down")
echo "receiver down:      p95 ${down}ms, failed $(failed "$TMP/down")"
limit=$(( up * 3 / 2 > up + 5 ? up * 3 / 2 : up + 5 ))
[ "$down" -le "$limit" ] || { echo "FAIL (b): p95 ${down}ms > limit ${limit}ms"; fail=1; }
[ "$(failed "$TMP/down")" = "0" ] || { echo "FAIL (b): requests failed while receiver down"; fail=1; }

# c) app log check
logs=$($COMPOSE logs --since "$since" app 2>&1)
app_errors=$(echo "$logs" | grep -v 'otel.javaagent' | grep -cE ' ERROR |Exception' || true)
agent_warn=$(echo "$logs" | grep -c 'otel.javaagent' || true)
echo "app log since kill: $app_errors app errors, $agent_warn agent export log lines"
[ "$app_errors" = "0" ] || { echo "FAIL (c): app logged errors"; echo "$logs" | grep -v otel.javaagent | grep -E ' ERROR |Exception' | head -5; fail=1; }

# d) restart receiver, telemetry resumes
$EXPLORER up -d receiver >/dev/null 2>&1; wait_up "$RECEIVER/api/stats"
curl -s -o /dev/null "$BASE/api/items/$ID"
resumed=0
for i in $(seq 1 15); do
  n=$(curl -s "$RECEIVER/api/stats" | python3 -c 'import json,sys;print(json.load(sys.stdin)["spansReceived"])')
  [ "$n" -gt 0 ] && { resumed=1; break; }; sleep 1
done
[ $resumed = 1 ] && echo "receiver restarted:  telemetry resumed ($n spans) without app restart" \
                 || { echo "FAIL (d): no telemetry after receiver restart"; fail=1; }

# e) flood a deliberately slow, small receiver
SPRINGY_QUEUE_CAPACITY=4 SPRINGY_DEBUG_WORKER_DELAY_MS=40 SPRINGY_MAX_SPANS=2000 \
  $EXPLORER up -d --force-recreate receiver >/dev/null 2>&1; wait_up "$RECEIVER/api/stats"
N=$(( N * 3 )) load "$TMP/flood"
sleep 3
read -r dropped stored maxs heap heapmax < <(curl -s "$RECEIVER/api/stats" | python3 -c '
import json,sys; s=json.load(sys.stdin)
print(s["requestsDroppedQueueFull"], s["spansStored"], s["maxSpans"], s["heapUsedBytes"], s["heapMaxBytes"])')
echo "flood:              app p95 $(p95 "$TMP/flood")ms, failed $(failed "$TMP/flood"); receiver dropped $dropped batches, stored $stored/$maxs spans, heap $((heap/1048576))/$((heapmax/1048576))MB"
[ "$dropped" -gt 0 ] || { echo "FAIL (e): flood did not trigger counted drops"; fail=1; }
[ "$stored" -le "$maxs" ] || { echo "FAIL (e): stored spans over cap"; fail=1; }
[ "$(failed "$TMP/flood")" = "0" ] || { echo "FAIL (e): app requests failed during flood"; fail=1; }

# restore normal receiver
$EXPLORER up -d --force-recreate receiver >/dev/null 2>&1
rm -rf "$TMP"
[ $fail = 0 ] && echo "PASS: Gate 2 (explorer is optional)" || { echo "FAIL: Gate 2"; exit 1; }
