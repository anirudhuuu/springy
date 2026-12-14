# Validation gates

Each gate is a script you can run. Run them from `apps/simple-catalog` with the explorer stack up (see its README).

| Gate | What it proves | How to run | Status |
| --- | --- | --- | --- |
| 0 | App A is a real app, with no explorer code in it | `scripts/gate0.sh` | ✅ pass |
| 1 | The stock OTel agent links HTTP and SQL in one trace | `scripts/gate1.sh` | ✅ pass |
| 1.5 | Spring metadata (beans, mappings, profiles, versions) with no app change | `scripts/gate1_5.sh` | ✅ pass |
| 2 | The explorer is optional: receiver death or flood never hurts the app | `scripts/gate2.sh` | ✅ pass |
| 3 | The UI explains a slow request | `scripts/gate3.sh` plus the human test below | ✅ automated · ⏳ human test |
| 3.5 | Onboarding on an app we didn't write; startup cost; compared with Jaeger | `tools/onboard-petclinic.sh`, `tools/startup-overhead.sh` | ✅ onboarding · ⚠️ startup cost · ⏳ human comparison |
| 4 | The graph comes from observed traffic; things never called are absent, not red | `scripts/gate4.sh` | ✅ pass |
| 5 | App B: 401/403 (Spring Security filter chain), downstream HTTP, Redis, async, rollback, service layer | `apps/medium-shop/scripts/gate5.sh` | ✅ pass (rollback and service gaps closed by the extension) |
| 6 | PRD failure table as scripted scenarios on App C | `apps/large-orders/scripts/gate6.sh` | ✅ pass (6 verified, 2 skipped by design) |
| 7 | Request overhead on App B stays small | `tools/overhead-bench.sh` | ⚠️ under load: +5% p95 after the sampler fix (was +122%) · one at a time: +5 ms p95 on a 3 ms endpoint, decision pending |
| 8 | Privacy: no secrets stored, loopback only, retention, delete-all | `scripts/gate8.sh` | ✅ pass (found and fixed a real leak) |
| 9 | A request slowed by GC is explained as GC | `apps/large-orders/scripts/gate9.sh` | ✅ pass |
| 10 | Recordings survive a receiver crash (opt-in) | `scripts/gate10.sh` | ✅ pass |
| 11 | Request comparison: a fast and a slow call to the same endpoint | `apps/simple-catalog/scripts/gate11.sh` | ✅ pass |
| — | Runs without Docker: explorer and app from a local JDK | `explorer/bin/springy` | ✅ App A on JDK 26: traces, metadata, GC, UI |

## Gate 3: human test

Ask someone who didn't write App A. Give them only the UI URL (`http://127.0.0.1:47318`) and this question:

> "`GET /api/items/slow-count` is slow. Why?"

**Pass:** within 2 minutes, without reading code or logs, they say the SQL query (`pg_sleep`) takes most of the time.

| Date | Person (initials) | Answer | Time | Pass? |
| --- | --- | --- | --- | --- |
| | | | | |

## Gate 3.5 results (2026-12-14)

### Onboarding on spring-petclinic (not written by us)

Run with `./mvnw spring-boot:run` and only the agent flag added. Time is measured from launch until the first request shows in the explorer. The dependency download is the developer's normal build, so it isn't counted.

| Petclinic | Java | App up | Visible in explorer | Spring metadata |
| --- | --- | --- | --- | --- |
| `b26f235` (Boot 3.5.6) | 17 | 12 s | 13 s | 462 beans (20 app), 19 mappings |
| `1fc12f5` main (Boot **4.2.0**) | 17 | 16 s | 17 s | 460 beans (21 app), 19 mappings |

Found and fixed: petclinic has no `spring.application.name`, so it showed as `unknown_service:java`. The extension now derives a name from the main class or jar (`pet-clinic`).

### Startup cost on App A (median of 5)

| Mode | Startup | Added |
| --- | --- | --- |
| No agent | 2.5 s | n/a |
| OTel agent | 5.5 s | +3.0 s |
| Agent + our extension | 5.7 s | +3.2 s |
| Agent + extension, unused instrumentations off | 4.8 s | +2.3 s |

⚠️ The agent roughly doubles startup on a small app, which hurts the dev loop. Our extension adds about 0.2 s. Still to try: AppCDS or the JDK AOT cache, and checking that the slimmed-down mode keeps every span we need.

### Compared with Jaeger (same agent, same request)

![Jaeger](gates/gate3.5-jaeger-slow-count.png)
![Springy](gates/gate3-springy-slow-count.png)

| | Jaeger | Springy |
| --- | --- | --- |
| Span tree, durations | ✅ | ✅ |
| Says what is slow | ❌ every nested bar looks about 160 ms; you work out the leaf yourself | ✅ one sentence: "database … 94%" |
| Each step's own time | ❌ | ✅ |
| SQL visible without clicking | ❌ | ✅ |
| Step types (controller, repository, DB …) | partly (icons) | ✅ labelled |
| Spring metadata (endpoints, beans, versions) | ❌ | ✅ |

Honest read: on a simple slow-SQL case, Jaeger also makes the answer findable. Our advantage is real but modest here. The timed human test should use harder cases (N+1, downstream call, 401 in App B), where self-time and Spring context should matter more.

**Human comparison protocol:** two tasks per person. One task is done in Jaeger and the other in Springy, swapping the order between people. Record time to a correct answer.

| Date | Person | Task | Tool | Time | Correct? |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

## Gate 4 results (2026-12-14)

`scripts/gate4.sh`: with only `/api/ping` called, there is no database edge from requests. Hikari pool upkeep can still show a dashed, background-only Postgres edge, which is true: the app did talk to the database. After a DB endpoint is called, `simple-catalog → PostgreSQL · catalog` appears, counted as request traffic. Redis and Kafka never appear. Both the time filter and the app filter work.

![Architecture](gates/gate4-architecture.png)

The app inspector lists the registered endpoints next to observed calls, so you can see which ones were never called. The database inspector lists its actual queries, with counts and p95. Database activity outside requests (connection-pool upkeep) is labelled "outside requests". It is not hidden and not mixed in with request traffic.

## Gate 5 results (2026-12-14)

All with the **stock agent** (plus our metadata extension). No custom Spring instrumentation.

| Behaviour | Seen? | Detail |
| --- | --- | --- |
| 401 from Spring Security | ✅ | Request recorded with route and status 401. Filter-chain detail was added later: see Gate 5c. |
| Downstream HTTP | ✅ | `shop-api` client span → `inventory` server span in **one trace**. The graph resolves it as app → app, and the 409 marks the edge as an error. |
| Redis cache | ✅ | Miss: `GET`, SQL, `SET`. Hit: `GET` only. Key values are hidden. |
| `@Async` | ✅ | The audit `INSERT` stays in the request's trace. |
| Transaction rollback | ❌ **gap** | The timeline shows `INSERT shop_orders` with nothing saying it was undone. The database confirms the rollback. |
| Service-layer methods | ❌ gap | `OrderService.place()` is not a span (seen since Gate 1). |

Following the plan, we did not invent spans. Instead the UI now:
- says outright when a failed request wrote to the database and the rollback isn't recorded
- labels time not covered by any span as untraced work (Security filters, exception handling, JSON), instead of crediting it to "HTTP request code"

![Rollback gap notice](gates/gate5-rollback-gap.png)
![Architecture with App A and App B](gates/gate5-architecture.png)

**This is the first real hole the stock agent can't fill.** It justifies the plan's first custom Spring instrumentation: transaction boundaries (begin, commit and rollback through `PlatformTransactionManager`), and possibly `@Service` method spans. Both fit the existing agent extension.

## Gate 5b: closing the gaps with our own Spring instrumentation (2026-12-14)

Gate 5 found the first holes the stock agent can't fill, so this is the plan's first custom Spring instrumentation. It all lives in `explorer/agent-extension`, with no change to the app:

- **`@Transactional` boundaries** (`TransactionInterceptor.invoke`): one span per user-code transaction. Spring-internal boundaries such as `SimpleJpaRepository` are skipped. Joined transactions are labelled "(joins outer)".
- **Commit and rollback** (`AbstractPlatformTransactionManager.processCommit/processRollback`): physical transactions only. A joined transaction that fails shows "marked rollback-only".
- **`@Service` methods**: public methods on `@Service` classes. Turn off with `SPRINGY_SERVICE_SPANS=false`.
- The agent skips `org.springframework.transaction.*` by default, so the extension allows exactly those two classes back in (`IgnoredTypesConfigurer`).
- **UI:** database writes inside a rolled-back transaction are tagged **↺ rolled back**. The "rollback unknown" note now appears only when no rollback span was seen.

![Transactions and rollback](gates/gate5b-transactions.png)

Startup cost on App A with the bigger extension: +2.9 s over no agent, the same as before. App A Gates 1, 1.5, 3 and 4 still pass.

Spring Security filter-chain detail (why a 401 or 403 happened) was the next candidate: see Gate 5c.

## Gate 5c: Spring Security filter chain (2026-12-14)

`FilterChainProxy$VirtualFilterChain.doFilter` is instrumented by the extension. It records **one span per request** (`Spring Security filter chain`), not one per filter, so the waterfall stays readable. The span holds every filter's name, own time, exception and response status. Turn it off with `SPRINGY_SECURITY_SPANS=false`.

What it records on a rejection: the innermost filter that refused, the matching URL rule read from Spring's authorization manager (`/api/admin/** → AuthorityAuthorizationManager[authorities=[ROLE_ADMIN]]`), and the request's roles. It does not record the user's name, credentials or exception messages (the Gate 5 script checks that the name `alice` appears nowhere in the span).

| Request on App B | What the UI says |
| --- | --- |
| `alice` (CUSTOMER) calls `/api/admin/report` | "Denied by AuthorizationFilter: /api/admin/** requires ROLE_ADMIN. The request was authenticated with ROLE_CUSTOMER. Spring Security answered 403." |
| No login | Same rule, "not logged in (anonymous)", 401 |
| Wrong password | "Rejected by BasicAuthenticationFilter: credentials were sent but rejected", 401 |
| `root` (ADMIN) | Passes. No rejection; ROLE_ADMIN shown |

Also seen on real data:
- **Error-page denial.** Spring re-runs the chain for the `/error` page. For an anonymous caller that second pass was denied too ("any request requires authentication"), which hides the real error. It is the classic "my 403 turned into a login prompt" cause, and the UI calls it out.
- **Slow authentication.** `BasicAuthenticationFilter` took about 76 ms on every request (BCrypt password check). The explanation now names the slowest filter inside the chain instead of "Spring Security filter chain".

![Security view for a 403](gates/gate5c-security-403.png)

Overhead with the security span (App B, `GET /api/products` goes through the 11-filter chain, 8 concurrent, median of 3 rounds): p95 7 → 7 ms (+0%), throughput −4%, no errors. No measurable cost beyond the earlier Gate 7 numbers.

Found while building the transaction view: a 409 or 500 produced by the application was being blamed on the last security filter. The extension now notes when the request reached the servlet (`spring.security.passed`), and from then on any error status is the app's, not security's.

Limits: Spring Security 6.x servlet apps only (tested on Boot 3.5.7 / Security 6.5). Method security (`@PreAuthorize`), OAuth2 and WebFlux are not covered. If Spring changes the filter-chain internals, the extension records nothing rather than failing.

## Gate 5d: transaction lifecycle (2026-12-14)

The extension already recorded `@Transactional` boundaries, commits and rollbacks. It now also records the method's settings (propagation, isolation, read-only, timeout) on each boundary span, read from Spring's own `TransactionAttribute`. The UI turns these spans into one card per transaction:

- **Steps in order:** transaction started, the database connection, each SQL statement (writes marked, writes undone by a rollback marked ↺), remote calls made while the transaction was open, joined `@Transactional` methods, the exception that left the method, then committed or rolled back.
- **What the other service did is not shown** inside this transaction (a downstream service's SQL belongs to its own transaction).
- **Possible findings**, worded as possibilities:
  - an exception left the method but the transaction still **committed** (Spring rolls back only for `RuntimeException` and `Error` by default; a checked exception commits unless `rollbackFor` is set)
  - the transaction stayed open for a long remote call (50 ms or more and 30% of its time)
  - a write inside a read-only transaction
  - how many writes a rollback undid

Checked on App B, with data from the database itself:

| Request | Card says | Database agrees |
| --- | --- | --- |
| `POST /api/orders` (stock available) | Committed; joined `ProductService.bySku`; SQL; call to inventory | row inserted |
| `POST /api/orders` (out of stock, 409) | Rolled back; `OutOfStockException`; 1 write undone | row count unchanged |
| `POST /api/orders/checked` (new demo: checked exception, 500) | Committed, with the warning above | **row count went up**, so the request failed but the order was kept |

![Transaction cards](gates/gate5d-transactions.png)

The old "rollback not recorded" notice no longer appears once a commit or rollback span is seen.

Limits: only user-code `@Transactional` boundaries (Spring Data's own internal transactions are skipped, as before). Programmatic `TransactionTemplate` use, self-invocation (where `@Transactional` has no effect and so leaves no boundary to show) and reactive transactions are not covered.

## Gate 6 results (2026-12-14)

App C: `api-gateway → order-service → payment-service`, Postgres (pool 10), and Kafka. `gate6.sh` drives each scenario and checks it with the explorer's own API and analysis code, the same code the UI uses.

| PRD scenario | Result | What the explorer says |
| --- | --- | --- |
| Slow API | ✅ | "Most of this 459 ms request was spent in controller code: PaymentController.authorize spent 404 ms in its own work (88%)", found two apps downstream of the gateway |
| N+1 | ✅ | "Possible N+1: the same query ran 55 times in this request", with the SQL, a query frequency table, a "N SQL queries, X ms in the database" line, and a "possible N+1" tag in the request list. Repeated writes are worded as a batching hint instead. Same-query rows are tagged ×N. |
| Pool exhausted | ✅ | The DB edge and app show the pool **saturated: peak 10/10, 20 waiting**, with a chart. Failed requests lead with the root cause: "Failed (500) in @Transactional OrderService.report: SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 2000ms" |
| 401 | ✅ | Recorded as a failed request at the gateway |
| Downed payment-service | ✅ | Failed client span (`ConnectException`); edge `order-service → payment-service` has errors |
| Cache miss | ⏭ | Covered by App B, Gate 5 |
| Kafka consumer failure | ✅ | `publish → process` traced across apps in one trace. The poison message shows failed consumer spans (`IllegalStateException`, plus 1 retry). Graph: `order-service → kafka · orders.placed → payment-service` |
| High allocation / GC | ⏭ | GC charts are P1. Heap, CPU and thread metrics are shown (JVM-01/02) |

Built for this gate:
- The receiver stores **metrics**: pool and JVM gauges, latest value plus 5 minutes of history, capped at 5,000 series.
- **Database edges carry Hikari pool usage.** The pool name is matched to the database host and name.
- An inspector **Runtime** panel shows heap, CPU, threads and pools.
- **N+1 detection**: 5 or more identical SQL statements in one request.
- **Failure root cause**: the deepest span that recorded an exception, plus the last `Caused by:` in its stack trace.
- The graph now draws the Kafka consumer side. Failed calls to a host known to be a traced app are drawn to that app, not to a phantom external node.
- Endpoint call counts come from the app's own requests, so calls through a gateway are counted correctly.

![N+1](gates/gate6-n-plus-one.png)
![Pool root cause](gates/gate6-pool-root-cause.png)
![Pool saturation](gates/gate6-architecture-pool.png)

Findings about the apps, made visible by the explorer:
- With payment-service down, one order took **71 s**: `RestClient` has no connect timeout.
- Pool timeouts show up as Spring's `CannotCreateTransactionException`. Only the stack trace has the real cause, which is why root-cause extraction matters.

Known UI limits: edges that skip a column run behind nodes, and large graphs need scrolling. Grouping and filtering are needed before bigger systems.

## Gate 8 results (2026-12-14)

Leak search on App A: 13 distinctive secrets sent through every channel, then every receiver API dumped and searched.

| Channel | Secret | Stored? |
| --- | --- | --- |
| `Authorization: Bearer`, HTTP Basic (plain and base64), `X-Api-Key`, `Cookie`, JWT header | 6 values | no |
| Query string (`token=`, `email=`) | 2 values | no |
| Request body (item name, written by SQL insert) | 1 value | no (agent sends parameterized SQL) |
| Exception message built from input: card, email, `gatewayToken=` | 4 values | **first run: `gatewayToken` leaked**; after the fix: no |

The leak was real: the scrubber matched `token=` but not compound names like `gatewayToken=`. It now matches any
name ending in password, secret, token, api key, access key, authorization or cookie. The failure stays useful:
`Card [number] rejected for [email] (gatewayToken=[redacted])`.

Exposure: every published port (receiver, app, Postgres) is bound to 127.0.0.1; a foreign `Host` header gets 403 on
the API and the UI (DNS-rebinding guard); the plain receiver jar listens on 127.0.0.1 by default.

Storage: raw capture is off by default (a warning is logged when on); nothing is written to disk by default; traces
expire after 60 minutes (`SPRINGY_RETENTION_MINUTES`); `DELETE /api/data` wipes traces, metrics, metadata, GC events
and the journal. Apps keep exporting, so fresh data can arrive right after a wipe; nothing older survives it.

## Gate 9 results (2026-12-14)

The extension records each GC with wall-clock time (JDK GC notifications, no JFR) and sends batches every 2 s. The
receiver matches stop-the-world pauses to the part of each trace an app worked on; concurrent cycles are excluded.
App C's `/api/orders/export` builds a whole CSV in memory on a 128 MB heap.

| Load | Result | What the explorer says |
| --- | --- | --- |
| 1 small export | 200 in 11 ms | no GC mention (no false positive) |
| 4 concurrent, 120k rows | 200 in 0.87 s | "order-service's JVM was paused for garbage collection for 645 ms of this 869 ms request (74%) across 24 pauses; longest: G1 Old Generation, 171 ms (G1 Compaction Pause)" |
| 4 concurrent, 350k rows | 500 in 3 s | "Failed (500) in OrderController.export: OutOfMemoryError: Java heap space. … paused for GC for 2497 ms of this 2989 ms request (84%) across 72 pauses" |

The request goes through the gateway, so the pause is credited to the downstream app by name. Under 10% of a request,
GC is not mentioned; 10–40% adds a note; over 40% leads the explanation.

## Gate 10 results (2026-12-14)

Opt-in (`SPRINGY_DATA_DIR`, off by default as decided). The receiver writes an append-only journal of what it already
stored (redacted spans, metadata when it changes, GC events), flushed every second, 16 MB segments, retention and a
disk cap (`SPRINGY_MAX_DISK_MB`, 512).

| Check | Result |
| --- | --- |
| SIGKILL the receiver, start it again | 7 of 7 traces, every span and the metadata identical; explanation unchanged; restored in 106 ms |
| Files on disk | no card, email or token; the failure is there in masked form |
| `DELETE /api/traces`, restart | traces stay gone, metadata kept |
| `DELETE /api/data`, restart | nothing restored |
| 20,000 requests recorded | 5,012 spans (557 traces after the 50/s sampler), 3.2 MB on disk, restored in 270 ms, heap 38 MB |

## Gate 7 results (2026-12-14)

App B `shop-api`, ApacheBench with keep-alive, modes interleaved per round, warmed up after each restart, median of
rounds. ab reports whole milliseconds, so small p95 values move in 1 ms steps.

**First run (stock settings, every request traced): fails.**

| 8 concurrent | p95 none → agent → agent+ext | req/s change |
| --- | --- | --- |
| `GET /api/products` (3 ms, SQL) | 9 → 18 → 20 ms (+122%) | −54% |
| `GET /api/products/1` (BCrypt login, Redis hit) | 181 → 201 → 202 ms (+12%) | −7% |

Most of the cost is the stock agent; our extension adds about 2 ms. Following the plan's rule, we cut instead of
adding: `OTEL_TRACES_SAMPLER=springy` keeps every trace at dev pace and caps new traces at 50/s (parent-based, so
cross-service traces stay whole), and our own metadata/GC uploads are no longer traced.

**After the fix:**

| Load | Endpoint | p50 | p95 | mean | req/s |
| --- | --- | --- | --- | --- | --- |
| 8 concurrent | SQL, none → agent+ext | 4 → 4 ms | 10 → 10 ms (+5%) | 4.06 → 4.60 ms | −14% |
| 8 concurrent | login + Redis, none → agent+ext | 122 → 116 ms | 195 → 180 ms (noise) | 133 → 125 ms | noise |
| 1 at a time | SQL, none → agent+ext | 2 → 2 ms | 3 → 8 ms (+167%) | 1.91 → 3.20 ms (+1.3 ms) | −33% |

"Lean" (only Spring-relevant instrumentations) did not help (+16% p95 under load) and is not used.

Reading: under load the target is met. One request at a time, the median is unchanged and the mean rises 1.3 ms,
but p95 rises 5 ms on a 2 ms endpoint, so "under 5%" fails as a percentage. At 350 requests/s only 50/s are traced;
those traced requests make up the tail. A traced request costs roughly 3–5 ms more than an untraced one.

## Gate 11: request comparison (2026-12-14)

In the Requests view, a selected request has a **Compare with** menu (other requests to the same endpoint, plus a one-click "fastest" shortcut). The comparison is a shareable link (`#trace=…&compare=…`).

How it works (all in the UI, from the two traces; no receiver change):
- Steps are matched between the two requests by what they are: the same SQL text, the same downstream call (ids in paths ignored, so `/orders/17` and `/orders/18` match), the same controller, service or transaction method.
- Time is compared by each step's **own** (self) time, so the step differences add up to the difference in total duration, with no double counting of nested spans. A test checks that sum.
- The sentence names the step that explains the difference. If one query ran many more times (5 or more), it leads with that instead of timing noise.
- Other differences are listed separately: status, transaction outcome, who rejected the request in Spring Security, GC pauses, SQL count (with a pointer to a possible N+1). Different endpoints get a warning rather than a confident answer.

| Case | What the UI says |
| --- | --- |
| App A `slow-count` at 0.05 s vs 0.45 s | "This request was 402 ms slower than the baseline (64.4 → 467 ms, +625%). Biggest difference (99% of it): database: SELECT count(*) FROM items, pg_sleep(?) took 53.9 → 454 ms." Swapped: "402 ms faster". |
| App C order list with 1 order vs 16 orders | "What changed in structure: select … from order_lines … ran 16× instead of 1×", plus "SQL statements: 17 in this request, 2 in the baseline (see the possible N+1)". Total time was about the same: the cost is in the query count, not the duration. |

![Slow vs fast](gates/gate11-compare.png)
![N+1 comparison](gates/gate11-compare-n-plus-one.png)

Limits: the baseline is chosen by hand (or "fastest"). It does not compare across restarts unless recordings are enabled, and it does not yet compare more than two requests or show a diff of exception details.
