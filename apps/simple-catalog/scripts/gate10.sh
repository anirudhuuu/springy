#!/usr/bin/env bash
# Gate 10: recordings survive a receiver crash/restart.
#  1. Record traces (ok, slow, failing) + Spring metadata, SIGKILL the receiver, start it again:
#     same traces, same span details, same metadata, explanation unchanged
#  2. What reaches disk is the redacted form (card number / email from Gate 8 fixture not in the files)
#  3. Deletes stick across restarts: DELETE /api/traces keeps metadata, DELETE /api/data wipes all
#  4. Restore time and disk use for a realistic recording (load from ab)
# Needs: explorer stack (with the recordings volume) + App A with compose.otel.yaml.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
BASE=${BASE:-http://127.0.0.1:8080}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}
EXPLORER="docker compose -f $ROOT/explorer/compose.yaml"
UI="$ROOT/explorer/ui"
fail=0
ok()  { echo "  ✅ $*"; }
bad() { echo "  ❌ $*"; fail=1; }
api() { curl -s "$RECEIVER$1"; }
crash_restart() {
  sleep 2                                   # > 1 s journal flush interval
  $EXPLORER kill -s SIGKILL receiver >/dev/null 2>&1
  $EXPLORER up -d receiver >/dev/null 2>&1
  for i in $(seq 1 60); do curl -sf "$RECEIVER/api/stats" >/dev/null && return; sleep 0.5; done
  echo "receiver did not come back"; exit 1
}
snapshot() { # trace ids + per-trace span names, plus metadata apps
  python3 - "$RECEIVER" <<'PY'
import json, sys, urllib.request
r = sys.argv[1]; get = lambda p: json.load(urllib.request.urlopen(r + p))
out = {"traces": {}, "apps": sorted(get("/api/spring-metadata").keys())}
for t in get("/api/traces?limit=1000"):
    d = get("/api/traces/" + t["traceId"])
    out["traces"][t["traceId"]] = sorted((s["spanId"], s["name"], s["statusCode"], s["endNanos"] - s["startNanos"]) for s in d["spans"])
print(json.dumps(out, sort_keys=True))
PY
}

# Saving is opt-in; turn it on for this gate (and back off at the end).
export SPRINGY_DATA_DIR=/data
$EXPLORER up -d receiver >/dev/null 2>&1
for i in $(seq 1 60); do curl -sf "$RECEIVER/api/stats" >/dev/null && break; sleep 0.5; done

echo "== 1. crash and restore"
curl -s -X DELETE "$RECEIVER/api/data" >/dev/null
curl -s -o /dev/null "$BASE/api/items"
curl -s -o /dev/null "$BASE/api/items/slow-count"
curl -s -o /dev/null -X POST "$BASE/api/checkout" -H 'Content-Type: application/json' \
     -d '{"card":"4000 1234 5678 9010","email":"leak.victim@example.com","gatewayToken":"LEAKGW55aa"}'
for i in $(seq 1 40); do api /api/spring-metadata | grep -q simple-catalog && break; sleep 1; done  # resend ≤30 s
sleep 2
before=$(snapshot)
slow_before=$(cd "$UI" && RECEIVER=$RECEIVER node src/explain-cli.ts latest /api/items/slow-count | python3 -c 'import json,sys; print(json.load(sys.stdin)["sentence"])')
crash_restart
after=$(snapshot)
slow_after=$(cd "$UI" && RECEIVER=$RECEIVER node src/explain-cli.ts latest /api/items/slow-count | python3 -c 'import json,sys; print(json.load(sys.stdin)["sentence"])')
n=$(echo "$before" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["traces"]))')
# New traces may arrive after the restart (pool upkeep, metadata resend); what existed must be identical.
if python3 -c '
import json,sys; b=json.loads(sys.argv[1]); a=json.loads(sys.argv[2])
missing=[t for t in b["traces"] if a["traces"].get(t)!=b["traces"][t]]
assert not missing and set(b["apps"])<=set(a["apps"]), (missing[:3], b["apps"], a["apps"])' "$before" "$after" && [ "$n" -ge 3 ]
then ok "$n traces, every span and the metadata identical after SIGKILL + restart"
else bad "recording changed across restart"; fi
[ "$slow_before" = "$slow_after" ] && ok "explanation unchanged: $slow_after" || bad "explanation changed: '$slow_before' vs '$slow_after'"
$EXPLORER logs receiver 2>&1 | grep -o 'restored .*' | tail -1 | sed 's/^/     /'

echo "== 2. disk holds the redacted form only"
disk=$($EXPLORER exec -T receiver sh -c 'cat /data/journal-*.jsonl')
hits=$(printf '%s' "$disk" | grep -cE '4000 1234 5678 9010|4000123456789010|leak\.victim@example\.com|LEAKGW55aa' || true)
[ "$hits" = 0 ] && ok "no card/email/token in journal files" || bad "$hits journal lines contain Gate 8 secrets"
printf '%s' "$disk" | grep -c '\[number\] rejected for \[email\]' >/dev/null \
  && ok "failure kept in masked form on disk" || bad "masked checkout failure not on disk"

echo "== 3. deletes stick"
curl -s -X DELETE "$RECEIVER/api/traces" >/dev/null
crash_restart
python3 - "$RECEIVER" <<'PY' && ok "DELETE /api/traces: traces stay gone, metadata kept" || fail=1
import json, sys, urllib.request
r = sys.argv[1]; get = lambda p: json.load(urllib.request.urlopen(r + p))
t, m = get("/api/traces"), get("/api/spring-metadata")
assert t == [], f"{len(t)} traces came back"
assert "simple-catalog" in m, list(m)
PY
t0=$(python3 -c 'import time; print(int(time.time()*1e9))')
curl -s -X DELETE "$RECEIVER/api/data" >/dev/null
crash_restart
python3 - "$RECEIVER" "$t0" <<'PY' && ok "DELETE /api/data: nothing restored from disk, nothing older than the delete" || fail=1
import json, sys, urllib.request
r, t0 = sys.argv[1], int(sys.argv[2]); get = lambda p: json.load(urllib.request.urlopen(r + p))
s = get("/api/stats")
old = [t for t in get("/api/traces") if t["startNanos"] < t0]
assert s["journalLinesRestored"] == 0, f'{s["journalLinesRestored"]} lines restored after delete'
assert not old, f"{len(old)} pre-delete traces came back"
PY

echo "== 4. restore cost for a realistic recording"
ab -q -k -n 20000 -c 8 "$BASE/api/items" >/dev/null 2>&1
sleep 3
spans=$(api /api/stats | python3 -c 'import json,sys; s=json.load(sys.stdin); print(s["spansStored"], "spans,", round(s["journalDiskBytes"] / 1e6, 1), "MB on disk")')
crash_restart
line=$($EXPLORER logs receiver 2>&1 | grep -o 'restored .*' | tail -1)
heap=$(api /api/stats | python3 -c 'import json,sys; s=json.load(sys.stdin); print(round(s["heapUsedBytes"] / 2**20))')
echo "     before: $spans; after restart: $line; heap ${heap} MB"
ok "restore measured (see numbers above)"

curl -s -X DELETE "$RECEIVER/api/data" >/dev/null
unset SPRINGY_DATA_DIR; $EXPLORER up -d receiver >/dev/null 2>&1   # back to the memory-only default

[ $fail = 0 ] && echo "Gate 10: PASS" || { echo "Gate 10: FAIL"; exit 1; }
