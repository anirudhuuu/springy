#!/usr/bin/env bash
# Gate 3.5 onboarding stopwatch on an app we did not write (spring-petclinic).
# Runs the app the way its README says (./mvnw spring-boot:run), adding only the agent flag.
#
# Usage: tools/onboard-petclinic.sh <petclinic-dir> [java-major]
# Needs: the explorer receiver running (apps/simple-catalog compose), agent + extension built.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC=$(cd "$1" && pwd)
JAVA=${2:-17}
NAME=petclinic-onboard
IMAGE=maven:3.9-eclipse-temurin-$JAVA
NET=${NET:-simple-catalog_default}
RECEIVER=${RECEIVER:-http://127.0.0.1:47318}
APP=http://127.0.0.1:8081

docker rm -f $NAME >/dev/null 2>&1 || true
curl -sf "$RECEIVER/api/stats" >/dev/null || { echo "receiver not running at $RECEIVER"; exit 1; }
curl -s -X DELETE "$RECEIVER/api/traces" >/dev/null

echo "[prep, not timed] the developer's existing build: downloading deps and compiling..."
docker run --rm -v "$SRC":/src -v springy-m2:/root/.m2 -w /src "$IMAGE" \
  ./mvnw -q -B -DskipTests -Dcheckstyle.skip -Dspring-javaformat.skip -Dmaven.gitcommitid.skip=true compile >/dev/null

echo "[timed] start app with the agent, make a request, wait until it shows in the explorer"
t0=$(date +%s)
docker run -d --name $NAME --network "$NET" -p 127.0.0.1:8081:8080 \
  -v "$SRC":/src -v springy-m2:/root/.m2 -w /src \
  -v "$ROOT/explorer/agent-notes/lib/opentelemetry-javaagent.jar":/otel/agent.jar:ro \
  -v "$ROOT/explorer/agent-extension/target/springy-agent-extension.jar":/otel/ext.jar:ro \
  -e OTEL_EXPORTER_OTLP_ENDPOINT=http://receiver:47318 \
  -e OTEL_JAVAAGENT_EXTENSIONS=/otel/ext.jar \
  -e OTEL_LOGS_EXPORTER=none -e OTEL_BSP_SCHEDULE_DELAY=500 -e OTEL_METRIC_EXPORT_INTERVAL=2000 \
  -e OTEL_INSTRUMENTATION_COMMON_CONTROLLER_TELEMETRY_ENABLED=true \
  -e SPRINGY_RECEIVER_URL=http://receiver:47318 \
  "$IMAGE" ./mvnw -q -B -Dcheckstyle.skip -Dspring-javaformat.skip -Dmaven.gitcommitid.skip=true spring-boot:run \
    -Dspring-boot.run.jvmArguments="-javaagent:/otel/agent.jar" >/dev/null

for i in $(seq 1 240); do curl -sf -o /dev/null "$APP/owners?lastName=" && break; sleep 1; done
t_app=$(date +%s)
curl -sf -o /dev/null "$APP/owners?lastName=" ; curl -sf -o /dev/null "$APP/owners/1"

seen=""
for i in $(seq 1 30); do
  seen=$(curl -s "$RECEIVER/api/traces?limit=50" | python3 -c '
import json,sys
ts=[t for t in json.load(sys.stdin) if t.get("kind")=="SERVER" and (t.get("route") or "").startswith("/owners")]
print(ts[0]["service"]+" "+ts[0]["route"] if ts else "")')
  [ -n "$seen" ] && break; sleep 1
done
t_insight=$(date +%s)
[ -n "$seen" ] || { echo "FAIL: no petclinic request reached the explorer"; docker logs --tail 30 $NAME; exit 1; }

python3 - "$RECEIVER" <<'PY'
import json, sys, urllib.request
base = sys.argv[1]
get = lambda p: json.load(urllib.request.urlopen(base + p))
meta = get("/api/spring-metadata")
for name, ctxs in meta.items():
    for c in ctxs:
        if c["context"]["parentId"] is None and "clinic" in name.lower():
            a = c["app"]
            print(f"   metadata: {name}: Java {a['javaVersion']}, Boot {a['springBootVersion']}, "
                  f"{len(c['beans'])} beans ({sum(b['kind']=='application' for b in c['beans'])} app), {len(c['mappings'])} mappings")
traces = [t for t in get("/api/traces?limit=50") if t.get("kind") == "SERVER" and (t.get("route") or "").startswith("/owners")]
d = get("/api/traces/" + traces[0]["traceId"])
db = [s for s in d["spans"] if s["attributes"].get("db.system") or s["attributes"].get("db.system.name")]
print(f"   trace: {traces[0]['method']} {traces[0]['route']} {traces[0]['durationMillis']:.1f}ms, {len(d['spans'])} spans, {len(db)} SQL")
PY
started=$(docker logs $NAME 2>&1 | grep -oE 'Started PetClinicApplication in [0-9.]+ seconds \(process running for [0-9.]+\)' | tail -1)
echo "   app log: $started"
echo "   seen in explorer as: $seen"
echo "RESULT: app up in $((t_app - t0))s, first request visible in explorer after $((t_insight - t0))s total"
