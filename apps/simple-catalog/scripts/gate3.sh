#!/usr/bin/env bash
# Gate 3 (automated half): for the seeded slow endpoint, the UI's own analysis must say
# the SQL query dominates, and the UI must be served. The human half is in docs/GATES.md.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE=${BASE:-http://127.0.0.1:8080}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}
UI=../../explorer/ui

curl -sf "$RECEIVER/" | grep -q '<div id="root">' || { echo "FAIL: UI not served at $RECEIVER/"; exit 1; }
curl -s -o /dev/null "$BASE/api/items/slow-count?seconds=0.15"   # warm-up
curl -s -o /dev/null "$BASE/api/items/slow-count?seconds=0.15"
sleep 2

out=$(cd "$UI" && RECEIVER="$RECEIVER" node src/explain-cli.ts latest /api/items/slow-count)
python3 - "$out" "$RECEIVER" <<'PY'
import json, sys
e = json.loads(sys.argv[1])
h = e["hotspot"] or {}
ok = h.get("category") == "database" and "pg_sleep" in (h.get("sql") or "") and e["hotspotShare"] >= 0.5
print("\n".join("   " + r for r in e["rows"]))
print("   UI says: " + e["sentence"])
if not ok:
    print("FAIL: Gate 3, slow SQL not identified as the hotspot"); sys.exit(1)
print(f"PASS: Gate 3 (automated). Open {sys.argv[2]}/#trace={e['traceId']}")
PY
