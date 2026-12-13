# Build context — Spring Boot Runtime Explorer

Working product name. PRD v0.1 (13 Dec 2026). Proposed targets, not commitments.

**North star:** Developers shouldn't have to change how they build their applications just to understand how they work.

**Promise:** Bring your existing Spring Boot application and see how it actually works.

**Tagline:** Spring Boot. Made visible.

Illustrated PDF: [`../../Spring_Boot_Runtime_Explorer_PRD_v0.1.pdf`](../../Spring_Boot_Runtime_Explorer_PRD_v0.1.pdf)  
Working spec: [`../../PRD.md`](../../PRD.md)

## What we are building (now)

A **local-first, interactive runtime explorer** for existing Java / Spring Boot apps.

Not an IDE, cloud platform, APM product, visual programming tool, Postman replacement, or AI chatbot.

The first thing to prove: a developer starts an **existing** app, sends a request with their usual API client, and immediately sees supported database and downstream HTTP interactions.

## Progressive exploration

![Exploration levels](diagrams/01-exploration-levels.png)

1. **System** — gateway, services, Kafka, database
2. **Application** — controllers, services, repositories
3. **Spring Framework** — beans / IoC, security, AOP / transactions
4. **JVM** — threads, heap, GC, locks

MVP lives in levels 1–2 plus light metadata from 3–4. Deep Spring and JVM are P1/P2.

## Immediate deliverable (Phase 0 proof of concept)

![PoC stack](diagrams/09-poc-architecture.png)

```
Existing Spring Boot app (no business-logic changes)
        → Instrumentation agent (HTTP · JDBC · JVM · Spring metadata)
        → Local telemetry receiver (collect + correlate)
        → Minimal web UI (architecture graph + request timeline)
```

Recommended experiment: **OpenTelemetry Java agent** plus a small optional Spring starter. Do not rebuild established instrumentation.

Pipeline must be **asynchronous and bounded**. If the explorer dies, the app keeps running.

## Target architecture (after PoC)

![Local-first telemetry architecture](diagrams/06-system-architecture.png)

| Layer | Job |
| --- | --- |
| Existing Spring Boot app | Java agent · Spring integration · JFR |
| Local telemetry receiver | Ingestion · filtering · normalization |
| Runtime analysis engine | Correlation · graph · aggregation · local storage |
| Visual workspace | Architecture · requests · Spring · JVM |

**Stack to reuse:** OpenTelemetry, Java Instrumentation API, Byte Buddy (custom Spring internals), Spring Actuator, Micrometer, JDK Flight Recorder, OTLP, WebSocket or SSE, local embedded storage.

## Workspace (MVP UI)

![Workspace layout](diagrams/05-workspace-layout.png)

Four views that **share context** (selected app + time range):

| View | Purpose |
| --- | --- |
| Architecture | Observed apps and dependencies as a live graph |
| Request explorer | Chronological requests and correlated spans |
| Spring internals | Context, endpoints, beans, later framework events |
| JVM runtime | Process metrics and recordings |

### Architecture graph (illustrative)

![Architecture graph](diagrams/02-architecture-graph.png)

HTTP client (120 req/s) → API gateway (p95 148 ms) → Order service (p95 124 ms) / Payment service (p95 86 ms) → Redis (hit 92%), **PostgreSQL (pool 10/10, alert)**, Kafka (42 msg/s).

Unobserved ≠ broken. Animation only if it explains traffic.

### Request timeline (illustrative)

![Request timeline](diagrams/03-request-timeline.png)

`POST /api/orders` · 200 OK · **184 ms**

| Span | Duration |
| --- | --- |
| HTTP request | 184 ms |
| Security filter chain | 8 ms |
| `OrderController.create()` | 169 ms |
| `OrderService.create()` | 158 ms |
| PostgreSQL query | 114 ms |
| External payment API | 21 ms |
| Transaction commit | 6 ms |

Do not mis-sum nested or parallel spans.

### JVM (illustrative)

![Heap and GC](diagrams/04-jvm-heap.png)

Heap 682 MB / 1 GB, CPU 24%, GC drops over 60s. P0 is heap + CPU + thread counts; GC charts are P1.

## Onboarding (five-minute target)

1. Install local explorer
2. Connect existing project (agent, starter, or launch config)
3. Run the app as usual (IDE / Maven / Gradle / terminal)
4. Auto-discover endpoints, components, observed deps
5. Hit the app (existing frontend or API client)
6. Explore timelines, SQL, downstream calls, errors, internals

**Must not require:** rewriting controllers, per-method instrumentation, Eureka, architecture changes, a cloud account, deploying through us, replacing the IDE.

A JVM `-javaagent` argument is acceptable.

## P0 requirements (first usable MVP)

**Discovery:** AD-01–06 — detect apps; name / Java / Spring versions; HTTP endpoints; beans; profiles; observed DB and HTTP deps.

**Architecture:** AV-01–06 — nodes; observed links; counts / durations / errors; inspect node; filter app + time; DB + external HTTP.

**Requests:** RE-01–06 — record HTTP; method/route/status/duration; correlated spans; downstream HTTP; SQL tied to request; exceptions.

**Database:** DB-01–04 — connections; sanitized SQL + duration; correlate to request; pool utilization.

**JVM:** JVM-01–02 — heap + process CPU; thread counts.

**Spring (P0 slice):** application context hierarchy + registered beans; Spring MVC endpoints and handler mappings.

## Hard non-goals for MVP

Architecture builder, codegen, canvas dependency install, cloud deploy, Postman clone, load-test engine, AI chatbot, MCP server, production monitoring, team collab, multi-language, hosted sandboxes, automated code fixes.

Phase 4 canvas (out of scope now):

![Architecture builder (future)](diagrams/08-architecture-builder.png)

## Non-functional (proposed)

- < 5 minutes to first insight on a supported app
- Zero business-logic changes
- < 5% p95 latency overhead under representative load (benchmark, then revise)
- Live updates < 2s in ordinary local workloads
- Collector failure must not fail the app
- Local / loopback by default; core features offline
- Bounded memory, storage, telemetry queues
- Accessible without animation or color alone

## Privacy defaults (do not collect)

Auth tokens, API keys, passwords, full request/response bodies, SQL parameter values, message payloads, env secrets, PII.

Sanitize near the source. Configurable retention, storage caps, manual delete. No required upload of source or telemetry.

## Reference app to test against

![Reference system](diagrams/07-reference-system.png)

Exercise Spring MVC, Security, JPA/Hibernate, PostgreSQL, HikariCP, downstream HTTP, Redis, Kafka, async, transactions, exceptions. Include reproducible failures: slow API, N+1, exhausted pool, 401, rollback, downed downstream, cache miss, Kafka consumer failure, high allocation / GC.

## Two questions we must prove

1. Can we get **enough Spring-specific visibility** with **little enough integration**?
2. Do developers keep using it after the visualization novelty wears off?

Until those are true, do not expand into builder / AI / cloud.
