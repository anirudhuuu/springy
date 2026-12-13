#!/usr/bin/env bash
# Gate 1.5: our agent extension captures Spring metadata with NO app change.
# Restarts the app with a test profile, then checks beans, mappings, profiles, versions.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE=${BASE:-http://127.0.0.1:8080}
OUT=$(mktemp -t springy-meta).json
COMPOSE="docker compose -f compose.yaml -f compose.otel.yaml"

SPRING_PROFILES_ACTIVE=gate15 $COMPOSE up -d --force-recreate app >/dev/null 2>&1
for i in $(seq 1 90); do curl -sf "$BASE/api/ping" >/dev/null && break; sleep 1; done
for i in $(seq 1 10); do $COMPOSE cp app:/tmp/springy-metadata.json "$OUT" >/dev/null 2>&1 && break; sleep 1; done

python3 - "$OUT" <<'PY'
import json, sys
docs = json.load(open(sys.argv[1]))
fail = []
root = [d for d in docs if d["context"]["parentId"] is None]
if len(root) != 1: fail.append(f"expected 1 root context, got {len(root)}")
d = root[0]
app = d["app"]
if app["name"] != "simple-catalog": fail.append(f"app name {app['name']}")
if not app["javaVersion"].startswith("21"): fail.append(f"java {app['javaVersion']}")
if not (app["springBootVersion"] or "").startswith("3."): fail.append(f"boot {app['springBootVersion']}")
if d["profiles"]["active"] != ["gate15"]: fail.append(f"profiles {d['profiles']['active']}")
appbeans = {b["name"]: b["type"] for b in d["beans"] if b["kind"] == "application"}
want = {"itemController": "dev.springy.catalog.ItemController",
        "itemService": "dev.springy.catalog.ItemService",
        "itemRepository": "dev.springy.catalog.ItemRepository",
        "simpleCatalogApplication": "dev.springy.catalog.SimpleCatalogApplication"}
if appbeans != want: fail.append(f"application beans {appbeans}")
if len(d["beans"]) < 100: fail.append(f"only {len(d['beans'])} beans")
maps = {(tuple(m["methods"]), tuple(m["patterns"])): m["handler"] for m in d["mappings"]}
for k in [(("POST",), ("/api/items",)), (("GET",), ("/api/items",)), (("GET",), ("/api/items/{id}",)),
          (("DELETE",), ("/api/items/{id}",)), (("GET",), ("/api/items/slow-count",)), (("GET",), ("/api/ping",))]:
    if k not in maps: fail.append(f"missing mapping {k}")
if d["collectionMillis"] > 500: fail.append(f"collection took {d['collectionMillis']}ms")
if fail:
    print("FAIL: Gate 1.5"); [print("  -", f) for f in fail]; sys.exit(1)
print(f"PASS: Gate 1.5 ({app['name']}, Java {app['javaVersion']}, Boot {app['springBootVersion']}, "
      f"profiles {d['profiles']['active']}, {len(d['beans'])} beans / {len(appbeans)} app, "
      f"{len(d['mappings'])} mappings, {d['collectionMillis']}ms)")
PY
rm -f "$OUT"
