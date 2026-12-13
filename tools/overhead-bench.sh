#!/usr/bin/env bash
# Gate 7: request overhead of the explorer on App B's shop-api.
# Modes are interleaved in rounds (none, agent, agent+ext, none, ...) so Docker/host drift hits all equally.
# Each restart is warmed up before measuring. Tool: ApacheBench (keep-alive).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT/apps/medium-shop"
ROUNDS=${ROUNDS:-3}; N=${N:-6000}; C=${C:-8}; WARM=${WARM:-6000}
SHOP=http://127.0.0.1:8090
OUT=$(mktemp -d)

compose_for() {
  case $1 in
    none) echo "-f compose.yaml" ;;
    agent) echo "-f compose.yaml -f compose.otel.yaml -f $ROOT/tools/bench/agent-only.yaml" ;;
    agent+ext) echo "-f compose.yaml -f compose.otel.yaml" ;;
    *) echo "-f compose.yaml -f compose.otel.yaml -f $ROOT/tools/bench/$1.yaml" ;;  # agent+ext + tools/bench/<mode>.yaml
  esac
}

run_mode() { # mode round
  docker compose $(compose_for "$1") up -d --force-recreate --no-deps shop >/dev/null 2>&1
  for i in $(seq 1 120); do curl -sf "$SHOP/api/products" >/dev/null && break; sleep 1; done
  curl -s -o /dev/null -u alice:wonderland "$SHOP/api/products/1"   # fill cache
  # warm up only what is measured (the login endpoint is ~100 ms per request)
  case " $ENDPOINTS " in *" sql "*) ab -q -k -n "$WARM" -c "$C" "$SHOP/api/products" >/dev/null 2>&1;; esac
  case " $ENDPOINTS " in *" cache "*) ab -q -k -n "$WARM" -c "$C" -A alice:wonderland "$SHOP/api/products/1" >/dev/null 2>&1;; esac
  case " $ENDPOINTS " in *" sql "*) ab -q -k -n "$N" -c "$C" "$SHOP/api/products" > "$OUT/$1-sql-$2.txt" 2>&1;; esac
  case " $ENDPOINTS " in *" cache "*) ab -q -k -n "$N" -c "$C" -A alice:wonderland "$SHOP/api/products/1" > "$OUT/$1-cache-$2.txt" 2>&1;; esac
  echo "  round $2 $1 done"
}

MODES=${MODES:-none agent agent+ext}
ENDPOINTS=${ENDPOINTS:-sql cache}
for r in $(seq 1 "$ROUNDS"); do for m in $MODES; do run_mode "$m" "$r"; done; done
# leave App B instrumented as before
docker compose -f compose.yaml -f compose.otel.yaml up -d --force-recreate --no-deps shop >/dev/null 2>&1

MODES="$MODES" python3 - "$OUT" <<'PY'
import glob, os, re, statistics as st, sys
d = sys.argv[1]
def parse(f):
    t = open(f).read()
    p = {int(m.group(1)): float(m.group(2)) for m in re.finditer(r"^\s+(\d+)%\s+(\d+)", t, re.M)}
    rps = float(re.search(r"Requests per second:\s+([\d.]+)", t).group(1))
    failed = int(re.search(r"Failed requests:\s+(\d+)", t).group(1))
    non2xx = re.search(r"Non-2xx responses:\s+(\d+)", t)
    mean = float(re.search(r"Time per request:\s+([\d.]+) \[ms\] \(mean\)", t).group(1))
    return dict(p50=p.get(50), p95=p.get(95), p99=p.get(99), rps=rps, mean=mean, errors=failed + (int(non2xx.group(1)) if non2xx else 0))
rows = {}
for f in glob.glob(os.path.join(d, "*.txt")):
    mode, ep, _ = os.path.basename(f)[:-4].rsplit("-", 2)
    rows.setdefault((ep, mode), []).append(parse(f))
for ep, title in (("sql", "GET /api/products (SQL)"), ("cache", "GET /api/products/1 (Security + Redis hit)")):
    print(f"\n{title}")
    print(f"  {'mode':<10} {'p50 ms':>7} {'p95 ms':>7} {'p99 ms':>7} {'mean ms':>8} {'req/s':>8}  {'p95 vs none':>11} {'req/s vs none':>13} errors")
    base = None
    for mode in os.environ["MODES"].split():
        r = rows.get((ep, mode), [])
        if not r: continue
        med = {k: st.median(x[k] for x in r) for k in ("p50", "p95", "p99", "mean", "rps")}
        err = sum(x["errors"] for x in r)
        base = base or med
        dp = (med["p95"] / base["p95"] - 1) * 100 if base["p95"] else 0
        dr = (med["rps"] / base["rps"] - 1) * 100
        print(f"  {mode:<10} {med['p50']:7.0f} {med['p95']:7.0f} {med['p99']:7.0f} {med['mean']:8.2f} {med['rps']:8.0f}  {dp:+10.0f}% {dr:+12.0f}%  {err}")
print("\n(ab reports whole milliseconds; median of rounds)")
PY
rm -rf "$OUT"
