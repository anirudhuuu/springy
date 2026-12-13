# Validation gates

Each gate is a script you can run. Run them from `apps/simple-catalog` with the explorer stack up (see its README).

| Gate | What it proves | How to run | Status |
| --- | --- | --- | --- |
| 0 | App A is a real app, with no explorer code in it | `scripts/gate0.sh` | ✅ pass |
| 1 | The stock OTel agent links HTTP and SQL in one trace | `scripts/gate1.sh` | ✅ pass |
| 1.5 | Spring metadata (beans, mappings, profiles, versions) with no app change | `scripts/gate1_5.sh` | ✅ pass |
| 2 | The explorer is optional: receiver death or flood never hurts the app | `scripts/gate2.sh` | ✅ pass |
| 3 | The UI explains a slow request | `scripts/gate3.sh` plus the human test below | ✅ automated · ⏳ human test |
| 3.5 | Better than Jaeger; 5-minute onboarding on spring-petclinic (Java 17) | not yet | ⏳ |
| 4–8 | Observed graph, App B, App C, overhead, privacy | not yet | ⏳ |

## Gate 3: human test

Ask someone who didn't write App A. Give them only the UI URL (`http://127.0.0.1:47318`) and this question:

> "`GET /api/items/slow-count` is slow. Why?"

**Pass:** within 2 minutes, without reading code or logs, they say the SQL query (`pg_sleep`) takes most of the time.

| Date | Person (initials) | Answer | Time | Pass? |
| --- | --- | --- | --- | --- |
| | | | | |
