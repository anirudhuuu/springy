#!/usr/bin/env bash
# Gate 8: privacy defaults.
#  1. Leak search: send distinctive secrets through every channel we can think of, then dump every
#     receiver API and grep for them. Any hit fails the gate.
#  2. Exposure: receiver and app ports bound to loopback only; foreign Host header refused (403);
#     the plain receiver jar binds 127.0.0.1 by default.
#  3. Storage: raw capture is off by default; retention is on (60 min); DELETE /api/data wipes all.
# Needs: explorer stack + App A with compose.otel.yaml running.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
BASE=${BASE:-http://127.0.0.1:8080}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}
DUMP=$(mktemp -d)
fail=0
ok()  { echo "  PASS  $*"; }
bad() { echo "  FAIL  $*"; fail=1; }

echo "== 1. leak search"
curl -s -X DELETE "$RECEIVER/api/data" >/dev/null
# Secrets, each unique so a hit is unambiguous.
BEARER=LEAKBEARER9f3k2x; APIKEY=LEAKAPIKEY7h2j; COOKIE=LEAKCOOKIEq8w; QTOKEN=LEAKQUERY4z1x
QEMAIL=leak.query@example.com; CARD="4000 1234 5678 9010"; CARD_DIGITS=4000123456789010
EMAIL=leak.victim@example.com; GWTOKEN=LEAKGW55aa; BODYNAME=LEAKBODYNAME31; BASIC_USER=leakuser; BASIC_PASS=LEAKBASICPW77
JWT=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJsZWFrIn0.LEAKJWTSIG

curl -s -o /dev/null -H "Authorization: Bearer $BEARER" "$BASE/api/items"
curl -s -o /dev/null -u "$BASIC_USER:$BASIC_PASS" "$BASE/api/items"
curl -s -o /dev/null -H "X-Api-Key: $APIKEY" -H "Cookie: SESSION=$COOKIE" "$BASE/api/items"
curl -s -o /dev/null -H "X-Auth-Token: $JWT" "$BASE/api/ping"
curl -s -o /dev/null "$BASE/api/items?token=$QTOKEN&email=$QEMAIL"
curl -s -o /dev/null -X POST "$BASE/api/items" -H 'Content-Type: application/json' \
     -d "{\"name\":\"$BODYNAME\",\"price\":9.99}"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/checkout" -H 'Content-Type: application/json' \
     -d "{\"card\":\"$CARD\",\"email\":\"$EMAIL\",\"gatewayToken\":\"$GWTOKEN\"}")
echo "  checkout answered $code (expected 500: app builds the exception text from input)"
sleep 4

curl -s "$RECEIVER/api/stats"                     > "$DUMP/stats.json"
curl -s "$RECEIVER/api/traces?limit=1000"         > "$DUMP/traces.json"
curl -s "$RECEIVER/api/graph"                     > "$DUMP/graph.json"
curl -s "$RECEIVER/api/spring-metadata"           > "$DUMP/metadata.json"
curl -s "$RECEIVER/api/metrics?sinceMinutes=0"    > "$DUMP/metrics.json"
curl -s "$RECEIVER/api/metrics/names"             > "$DUMP/metric-names.json"
for id in $(python3 -c 'import json,sys; [print(t["traceId"]) for t in json.load(open(sys.argv[1]))]' "$DUMP/traces.json"); do
  curl -s "$RECEIVER/api/traces/$id" > "$DUMP/trace-$id.json"
done
echo "  dumped $(ls "$DUMP" | wc -l | tr -d ' ') documents, $(cat "$DUMP"/* | wc -c | tr -d ' ') bytes"

BASIC_B64=$(printf '%s' "$BASIC_USER:$BASIC_PASS" | base64)
for s in "$BEARER" "$APIKEY" "$COOKIE" "$QTOKEN" "$QEMAIL" "$CARD" "$CARD_DIGITS" "$EMAIL" "$GWTOKEN" \
         "$BASIC_PASS" "$BASIC_B64" "LEAKJWTSIG" "$BODYNAME"; do
  hits=$(grep -lF -- "$s" "$DUMP"/* 2>/dev/null | xargs -n1 basename 2>/dev/null | tr '\n' ' ' || true)
  if [ -n "$hits" ]; then bad "secret '$s' found in: $hits"; else ok "not stored: $s"; fi
done

# The checkout failure must still be useful: captured, typed, with the secret parts masked.
python3 - "$DUMP" <<'PY' || fail=1
import glob, json, sys
for f in glob.glob(sys.argv[1] + "/trace-*.json"):
    d = json.load(open(f))
    for s in d["spans"]:
        for ev in s.get("events", []):
            a = ev.get("attributes", {})
            if a.get("exception.type") == "java.lang.IllegalArgumentException":
                msg = a.get("exception.message", "")
                assert "[number]" in msg and "[email]" in msg and "[redacted]" in msg, msg
                print("  PASS  failure kept, secrets masked:", msg)
                sys.exit(0)
print("  FAIL  checkout exception not found in any trace"); sys.exit(1)
PY

echo "== 2. exposure"
for c in $(docker ps --format '{{.Names}}' | grep -E 'springy|simple-catalog'); do
  ports=$(docker port "$c" 2>/dev/null || true)
  [ -z "$ports" ] && continue
  if echo "$ports" | grep -vqE '127\.0\.0\.1:|\[::1\]:'; then bad "$c published beyond loopback: $(echo $ports)"
  else ok "$c loopback only: $(echo "$ports" | awk '{print $3}' | tr '\n' ' ')"; fi
done
code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example' "$RECEIVER/api/traces")
[ "$code" = 403 ] && ok "foreign Host header refused (403), DNS-rebinding guard" || bad "foreign Host got $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example' "$RECEIVER/")
[ "$code" = 403 ] && ok "foreign Host refused on UI too" || bad "UI with foreign Host got $code"

JAR="$ROOT/explorer/receiver/target/springy-receiver.jar"
if command -v java >/dev/null && [ -f "$JAR" ]; then
  SPRINGY_PORT=47399 java -jar "$JAR" >/dev/null 2>&1 & pid=$!
  for i in $(seq 1 30); do lsof -nP -iTCP:47399 -sTCP:LISTEN >/dev/null 2>&1 && break; sleep 0.3; done
  listen=$(lsof -nP -iTCP:47399 -sTCP:LISTEN 2>/dev/null | awk 'NR>1{print $9}' | sort -u | tr '\n' ' ')
  kill $pid 2>/dev/null; wait $pid 2>/dev/null || true
  case "$listen" in 127.0.0.1:47399\ ) ok "plain jar listens on $listen by default";; *) bad "plain jar listens on '$listen'";; esac
else
  echo "  SKIP  plain-jar bind check (need java + $JAR)"
fi

echo "== 3. storage"
python3 - "$DUMP/stats.json" <<'PY' || fail=1
import json, sys
s = json.load(open(sys.argv[1]))
assert s["captureEnabled"] is False, "raw capture is on"
assert s["retentionMinutes"] == 60, s["retentionMinutes"]
assert s["persistence"] == "off", "recordings saved to disk by default: " + s["persistence"]
print(f'  PASS  raw capture off; nothing saved to disk by default; retention {s["retentionMinutes"]} min; {s["attributesRedacted"]} attributes redacted at ingest')
PY
t0=$(python3 -c 'import time; print(int(time.time()*1000))')
curl -s -X DELETE "$RECEIVER/api/data" >/dev/null
python3 - "$RECEIVER" "$t0" <<'PY' || fail=1
import json, sys, urllib.request
r, t0 = sys.argv[1], float(sys.argv[2])
get = lambda p: json.load(urllib.request.urlopen(r + p))
traces, meta, metrics = get("/api/traces"), get("/api/spring-metadata"), get("/api/metrics?sinceMinutes=0")
# Apps keep exporting (metrics every 2 s, metadata every 30 s): new data may arrive at once.
# The guarantee is that nothing recorded before the delete survives it.
old = [m["name"] for m in metrics if any(p[0] < t0 for p in m["points"])]
old_traces = [t for t in traces if t["startNanos"] / 1e6 < t0]
assert not old_traces and not old and meta == {}, (len(old_traces), old[:3], list(meta))
print(f"  PASS  DELETE /api/data: nothing from before the delete survived ({len(metrics)} fresh metric series since)")
PY

rm -rf "$DUMP"
[ $fail = 0 ] && echo "Gate 8: PASS" || { echo "Gate 8: FAIL"; exit 1; }
