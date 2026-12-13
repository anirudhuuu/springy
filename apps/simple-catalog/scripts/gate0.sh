#!/usr/bin/env bash
# Gate 0: App A is a real app. Run from apps/simple-catalog with the stack up.
set -euo pipefail
BASE=${BASE:-http://127.0.0.1:8080}

for i in $(seq 1 60); do curl -sf "$BASE/api/ping" >/dev/null && break; sleep 1; done

status=$(curl -s -o /tmp/gate0-body.json -w '%{http_code}' -X POST "$BASE/api/items" \
  -H 'Content-Type: application/json' -d '{"name":"gate0-book","price":12.50}')
[ "$status" = "201" ] || { echo "FAIL: POST returned $status"; exit 1; }
id=$(sed -E 's/.*"id":([0-9]+).*/\1/' /tmp/gate0-body.json)

rows=$(docker compose exec -T postgres psql -U catalog -d catalog -tAc "select count(*) from items where id=$id")
[ "$rows" = "1" ] || { echo "FAIL: row $id not in Postgres"; exit 1; }

tmpjar=$(mktemp -t gate0-jar).jar
docker compose cp app:/app/app.jar "$tmpjar" >/dev/null
listing=$(unzip -l "$tmpjar")
rm -f "$tmpjar"
echo "$listing" | grep -q 'BOOT-INF/lib/' || { echo "FAIL: could not read app jar"; exit 1; }
if echo "$listing" | grep -qiE 'opentelemetry|springy/explorer'; then
  echo "FAIL: explorer/OTel classes on App A classpath"; exit 1
fi

echo "PASS: Gate 0 (POST 201, row $id in Postgres, no explorer code in app)"
