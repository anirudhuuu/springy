#!/usr/bin/env bash
# Gate 3.5: how much does attaching the explorer slow App A's startup? (dev-loop cost)
# Compares "process running for" from Spring's startup log across 3 modes, N runs each.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
N=${N:-5}
IMAGE=simple-catalog-app
NET=${NET:-simple-catalog_default}
AGENT="$ROOT/explorer/agent-notes/lib/opentelemetry-javaagent.jar"
EXT="$ROOT/explorer/agent-extension/target/springy-agent-extension.jar"
# Instrumentations the explorer uses today; everything else off.
LEAN=${LEAN:-"tomcat servlet spring-webmvc spring-web jdbc hikaricp hibernate spring-data java-http-client http-url-connection apache-httpclient okhttp lettuce jedis kafka spring-kafka runtime-telemetry executors springy-spring-context"}

run() { # mode
  local args=()
  case $1 in
    agent) args=(-e JAVA_TOOL_OPTIONS=-javaagent:/otel/a.jar) ;;
    agent+ext) args=(-e JAVA_TOOL_OPTIONS=-javaagent:/otel/a.jar -e OTEL_JAVAAGENT_EXTENSIONS=/otel/e.jar
                     -e OTEL_INSTRUMENTATION_COMMON_CONTROLLER_TELEMETRY_ENABLED=true -e SPRINGY_RECEIVER_URL=http://receiver:47318) ;;
    lean) args=(-e JAVA_TOOL_OPTIONS=-javaagent:/otel/a.jar -e OTEL_JAVAAGENT_EXTENSIONS=/otel/e.jar
                -e OTEL_INSTRUMENTATION_COMMON_CONTROLLER_TELEMETRY_ENABLED=true -e SPRINGY_RECEIVER_URL=http://receiver:47318
                -e OTEL_INSTRUMENTATION_COMMON_DEFAULT_ENABLED=false $(for m in $LEAN; do printf -- '-e OTEL_INSTRUMENTATION_%s_ENABLED=true ' "$(echo $m | tr a-z- A-Z_)"; done)) ;;
  esac
  local id
  id=$(docker run -d --network $NET -e DB_URL=jdbc:postgresql://postgres:5432/catalog \
      -e OTEL_EXPORTER_OTLP_ENDPOINT=http://receiver:47318 -e OTEL_LOGS_EXPORTER=none \
      -v "$AGENT":/otel/a.jar:ro -v "$EXT":/otel/e.jar:ro ${args[@]+"${args[@]}"} $IMAGE)
  for i in $(seq 1 120); do
    t=$(docker logs "$id" 2>&1 | grep -oE 'process running for [0-9.]+' | grep -oE '[0-9.]+$' || true)
    [ -n "$t" ] && break; sleep 0.5
  done
  docker rm -f "$id" >/dev/null
  echo "$t"
}

for mode in ${MODES:-none agent agent+ext lean}; do
  run $mode >/dev/null   # warm-up (page cache, CDS)
  vals=(); for i in $(seq 1 "$N"); do vals+=("$(run $mode)"); done
  printf '%-10s %s\n' "$mode" "${vals[*]}"
done | python3 -c '
import sys, statistics as st
rows = [l.split() for l in sys.stdin if l.strip()]
base = None
for mode, *v in rows:
    v = [float(x) for x in v]; med = st.median(v)
    base = base or med
    runs = " ".join("%.2f" % x for x in v)
    print("%-10s median %5.2fs  (runs: %s)  +%.2fs vs none" % (mode, med, runs, med - base))
'
