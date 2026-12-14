# Springy Next Sprint Plan

**Objective:** Establish Spring's identity as a Spring Boot runtime explorer, not a generic observability tool.

**Decision:** Gate 7 overhead is accepted (+5% under load, +3-5ms per traced request is fine for local dev).

---

## Phase 1: Spring-specific identity (Build now)

### Tasks

- [x] **1. Spring internals explorer (new tab)** `391e6eb`
  - ✅ New tab with app metadata (Java, Boot, Framework versions, profiles)
  - ✅ HTTP endpoints list with methods, patterns, handlers (filterable)
  - ✅ Beans list with type, scope, kind (application/framework/infrastructure) (filterable)
  - ✅ App selector for multi-service support
  - ✅ Color-coded bean kinds and HTTP method badges
  - ⏳ TODO: Bean dependency graph (next task)
  - **Why:** Makes Springy visually distinct from Jaeger
  - **Est. effort:** 2 days (1 day used)
  - **Status:** ✅ Core Spring tab done; visuals working on simple-catalog demo (242 beans, 9 endpoints)

- [x] **2. Bean dependency graph visualization** (done, see git log)
  - Graph showing bean A → depends on → bean B
  - Only show instantiated beans (no theoretical beans)
  - Highlight relationships: direct dependency, AOP proxy, transactional boundary
  - Clickable nodes show bean details
  - **Why:** Core differentiator vs generic observability
  - ✅ Agent extension now captures `dependsOn` and proxy type (cglib/jdk) per bean (the data was not collected before)
  - ✅ Click a bean: dependencies and dependents stay lit, the rest dims; side panel shows needs / used by
  - ✅ Option to include framework beans the app uses directly; warns if the agent is too old to send dependencies
  - ✅ Open with `#view=spring`
  - **Status:** ✅ Verified on simple-catalog: itemController → itemService (cglib proxy) → itemRepository → JPA beans

- [x] **3. N+1 query detection** (basic detection already existed from Gate 6; this task made it complete)
  - Detect when same SQL runs multiple times in one request
  - Show in request waterfall: "Possible N+1: SELECT * FROM items ran 47 times"
  - Include query frequency table (which query, how many times)
  - Frame as "potential finding, investigate lazy loading"
  - ✅ Already existed: 5+ identical SQL statements in one request flagged in the request view
  - ✅ Added: "N SQL queries · X ms in the database" line, query frequency table, "possible N+1" tag in the request list (receiver now sends sqlCount, dbMillis, maxRepeatedSelect)
  - ✅ Added: wording is a possible finding, not a diagnosis; repeated INSERT/UPDATE/DELETE get a batching hint, not "N+1"
  - **Why:** Most common real Spring bug
  - **Status:** ✅ Verified on App C (15 lazy order_lines queries); Gate 6 still passes

---

## Phase 2: Security & transactions (Build next)

- [x] **4. Security filter visualization** (done, see git log)
  - New detail panel: show filter chain execution for 401/403 responses
  - Display which filter rejected the request and why
  - Show SecurityContext and Principal information
  - ✅ Extension records one span per request for the whole filter chain, with each filter's own time, exception and status
  - ✅ 403: names the denying filter, the URL rule (`/api/admin/** requires ROLE_ADMIN`) and the request's roles; 401: names the filter that answered
  - ✅ Flags when the `/error` page was denied too; names the slowest filter when authentication is slow
  - ✅ Privacy: no user name, credentials or exception messages recorded
  - Limits: Spring Security 6.x servlet apps; no method security, OAuth2 or WebFlux
  - **Why:** Debug auth issues without adding logs
  - **Status:** ✅ Verified on App B (Gate 5 section g); overhead re-measured in Gate 7

- [x] **5. Transaction lifecycle explorer** (done, see git log)
  - Show transaction begin → INSERT/UPDATE/DELETE → commit/rollback
  - Display transaction propagation setting
  - Show exception handling within transaction boundary
  - Correlate with database operations
  - ✅ Extension now records propagation, isolation, read-only and timeout per boundary
  - ✅ One card per transaction: ordered steps (SQL, remote calls, joined methods), exception, committed / rolled back, writes undone
  - ✅ Possible findings: committed despite an exception (checked exception gotcha), long remote call inside a transaction, write in a read-only transaction
  - ✅ Fixed along the way: app-produced 409/500 no longer blamed on Spring Security; stale "rollback unknown" notice removed when a commit is seen
  - Limits: no TransactionTemplate, self-invocation or reactive transactions
  - **Why:** Understand transaction behavior without debugger
  - **Status:** ✅ Verified on App B against the database (Gate 5 section h)

- [x] **6. Request comparison** (done, see git log)
  - Select two requests (fast vs slow, success vs failure, etc)
  - Side-by-side comparison: what differs?
  - Highlight SQL, downstream calls, GC, durations
  - ✅ "Compare with" menu on a selected request (same endpoint), "fastest" shortcut, shareable link
  - ✅ Steps matched by SQL text / downstream call / method; time compared by self-time so differences add up to the total
  - ✅ Sentence names the cause; leads with a query that ran many more times; lists status, transaction, security, GC and SQL-count differences
  - **Why:** Critical for "why is this slower than yesterday"
  - **Status:** ✅ Verified on App A (402 ms database difference) and App C (16 extra queries); Gate 11

---

## Phase 3: Validation

- [ ] **7. Human validation (Gate 3)**
  - Run 5 independent developer sessions
  - Each developer: install Springy, attach to their own app, find something useful
  - Record: install time, time to find insight, would they use it again?
  - **Why:** Proves product hypothesis before building more features
  - **Est. effort:** 1 week (across 5 devs)
  - **Status:** Not started

---

## Total effort: ~11 days of work

**Current team:** 1 person (you + Claude Code)

**Suggested pace:** 2-3 tasks per week, with Phase 3 running in parallel after Phase 1 starts.

---

## What was already done

| Component | Status | Notes |
| --- | --- | --- |
| Core receiver | ✅ Done | Ingests, scrubs, stores, expires, persists (opt-in) |
| Agent extension | ✅ Done | Spring metadata, GC events, sampler, app-name detection |
| UI: Architecture view | ✅ Done | Graph from observed traffic |
| UI: Requests view | ✅ Done | Waterfall + "why is this slow" sentence |
| CLI | ✅ Done | start, stop, run, env, doctor, build, auto-build on first run |
| README | ✅ Done | Quick start, all commands, settings, troubleshooting |
| Gates 0-10 | ✅ Done (8/10 pass, 7 awaits your decision) | Only Gate 3 (human validation) pending |
| No-Docker end-to-end | ✅ Done | `./springy run -- mvn spring-boot:run` works |

---

## Gates status

| Gate | What it proves | Result | Action |
| --- | --- | --- | --- |
| 0-6, 8-10 | Privacy, reliability, architecture, SQL, GC, recordings | ✅ All pass | Done |
| 7 | Overhead <5% under load | ✅ +5% at p95 | Accept provisionally |
| 3 | A stranger can find the slow SQL in 2 min | ⏳ Automated pass, human test pending | Phase 3 |

---

## Next move

**Pick one:**

**Option A: Build features (fastest to prove value)**
- Start with task 1 (Spring internals explorer)
- I'll build one task at a time, test on the demo apps, commit on main
- Each task: plan → code → test → commit → checklist update

**Option B: Validate first (risk reduction)**
- Recruit 5 Java developers
- Have them try the current MVP
- Adjust features based on feedback
- Then build Phase 1 with real requirements

**Recommendation:** Option A. We can run validation in parallel after task 1 ships.

---

## How to use this document

- I'll update the status of each task as I work
- When task is done: `[x]` and add commit hash
- When task is blocked: add blocking issue below
- When task changes: update estimate or description

Track progress: each task checked off = 1 commit on main.

- [x] Privacy: expanded redaction regression tests (header variants, JSON/form secrets, SQL literals, null safety)
