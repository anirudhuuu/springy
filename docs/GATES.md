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
| 5 | App B: 401, downstream HTTP, Redis, async, rollback, service layer | `apps/medium-shop/scripts/gate5.sh` | ✅ pass (rollback and service gaps closed by the extension) |
| 6 | PRD failure table as scripted scenarios on App C | `apps/large-orders/scripts/gate6.sh` | ✅ pass (6 verified, 2 skipped by design) |
| 7–8 | Overhead benchmark, privacy defaults | not yet | ⏳ |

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
| 401 from Spring Security | ✅ | Request recorded with route and status 401. No filter-chain detail (expected). |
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

Still open: Spring Security filter-chain detail (why a 401 happened). It's the next candidate if user tests ask for it.

## Gate 6 results (2026-12-14)

App C: `api-gateway → order-service → payment-service`, Postgres (pool 10), and Kafka. `gate6.sh` drives each scenario and checks it with the explorer's own API and analysis code, the same code the UI uses.

| PRD scenario | Result | What the explorer says |
| --- | --- | --- |
| Slow API | ✅ | "Most of this 459 ms request was spent in controller code: PaymentController.authorize spent 404 ms in its own work (88%)", found two apps downstream of the gateway |
| N+1 | ✅ | "N+1 pattern: the same query ran 55 times in this request", with the SQL. Same-query rows are tagged ×N. |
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
