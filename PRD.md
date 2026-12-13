# **Product Requirements Document (PRD)**

## **Spring Boot Runtime Explorer**

Version 0.1 · Product discovery · December 13, 2026 · Working product name

> Engineering working copy. Illustrated source: [`Spring_Boot_Runtime_Explorer_PRD_v0.1.pdf`](Spring_Boot_Runtime_Explorer_PRD_v0.1.pdf).
> Extracted diagrams live in [`docs/prd/diagrams/`](docs/prd/diagrams/). Full page renders: [`docs/prd/pages/`](docs/prd/pages/). Compact build brief: [`docs/prd/BUILD_CONTEXT.md`](docs/prd/BUILD_CONTEXT.md).

## **1. Executive summary**

Modern backend frameworks have made building complex applications significantly easier. However, the abstractions that improve developer productivity also make it difficult to understand what happens inside an application at runtime.

A Spring Boot developer can build an application containing authentication, caching, database transactions, asynchronous processing, message brokers, external integrations and multiple microservices without having a unified visual understanding of how these components behave and interact.

Existing development and observability tools expose individual pieces of this information, but developers often have to manually correlate information across source code, logs, metrics, traces, profilers and infrastructure dashboards.

We propose building a **local-first, interactive runtime exploration tool for Java and Spring Boot applications**.

Developers should be able to integrate the tool into an existing application with minimal configuration and immediately begin exploring its architecture, internal framework behavior, request execution and infrastructure interactions.

The product should derive its visualizations from actual runtime activity rather than relying exclusively on static code analysis or simulated behavior.

**Core product promise: Bring your existing Spring Boot application and see how it actually works.**

## **2. Problem statement**

Spring Boot developers frequently encounter situations where the source code alone does not adequately explain application behavior.

Some examples include:

- Understanding why a particular API request is slow.
- Identifying which downstream services are involved in an operation.
- Understanding why Spring Security rejected a request.
- Discovering unexpected Hibernate queries or N+1 problems.
- Understanding why a transaction was rolled back.
- Identifying database connection pool exhaustion.
- Understanding how Kafka producers and consumers interact.
- Discovering whether Redis caching is working as expected.
- Understanding how Spring creates and manages beans.
- Identifying thread contention, memory allocation and garbage collection behavior.

Developers can investigate these issues using existing tools, but doing so often requires specialized knowledge, manual instrumentation, multiple dashboards or substantial configuration.

The problem becomes more pronounced as applications grow in complexity and as AI-assisted development enables developers to introduce functionality faster than they can fully understand its runtime implications.

### **Product hypothesis**

Developers would benefit from a unified, interactive representation of their applications that makes runtime behavior easier to discover, understand and investigate.

This hypothesis must be validated through real developer usage rather than assumed from the visual appeal of the product.

## **3. Product philosophy**

The product should be built around five fundamental principles.

| Principle                   | Description                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| Existing applications first | Developers should not have to build their applications using our platform.                       |
| Minimal integration         | Avoid modifications to existing business logic and architectural decisions.                      |
| Runtime evidence            | Visualizations should represent measured application behavior, not assumptions.                  |
| Progressive exploration     | Developers should be able to move from system-level architecture to framework and JVM internals. |
| Developer ownership         | Applications, source code and infrastructure remain under the developer's control.               |

The product should complement existing development tools rather than attempt to replace them.

A developer should be able to continue using IntelliJ IDEA, VS Code, Cursor, Eclipse, Postman and Docker without significantly modifying their existing workflow.

## **4. Target audience**

### **4.1 Primary — Java and Spring Boot developers**

Developers working on existing backend applications who want to understand, investigate and troubleshoot their systems.

Their applications may include monolithic architectures, modular monoliths, microservices, asynchronous communication, databases, caching and external integrations.

### **4.2 Secondary — Students and educators**

Students who understand how to implement functionality but struggle to understand how the underlying framework operates.

Educators who currently rely on static diagrams, documentation, logs and debugger sessions to explain framework behavior.

### **4.3 Future — Engineering teams**

Teams maintaining complex distributed systems that require better onboarding, architectural understanding, runtime investigation and environment comparison.

This audience introduces additional requirements around collaboration, security, permissions, scalability and production instrumentation. These are not initial MVP requirements.

### **4.4 Future — AI coding agents**

Coding agents that need runtime evidence to understand and troubleshoot applications instead of relying exclusively on source code.

The product could eventually expose runtime information through MCP or other programmatic interfaces.

## **5. Product vision**

The long-term vision is to create a visual engineering workspace through which developers can explore software systems at multiple levels of abstraction.

Long-term concept: progressively explore a running application from its distributed architecture down to JVM internals.

Rather than presenting all available information simultaneously, the workspace should allow developers to progressively explore the parts of the system relevant to their current problem.

The long-term vision includes building, running, inspecting, testing and experimenting with software architectures.

However, the initial product will focus exclusively on understanding existing applications.

![Progressive exploration: System → Application → Spring Framework → JVM](docs/prd/diagrams/01-exploration-levels.png)

## **6. Minimum Viable Product (MVP)**

### **6.1 MVP objective**

Enable a developer to connect an existing Spring Boot application to the platform and visually inspect its runtime behavior without modifying its business logic.

The first version should work with a real, reasonably complex application that was not originally designed for this product.

### **6.2 Expected developer experience**

1. **Install the runtime explorer**

   Download and start the local application.
2. **Connect an existing Spring Boot project**

   Add a Java agent, integration dependency or supported launch configuration.
3. **Run the application normally**

   Continue using the existing IDE, Maven, Gradle or terminal workflow.
4. **Discover the application**

   Automatically identify supported endpoints, runtime components and observed dependencies.
5. **Interact with the application**

   Send API requests or use the application through its existing frontend.
6. **Explore runtime behavior**

   Inspect execution timelines, database interactions, downstream requests, errors and application internals.

The proposed onboarding target is five minutes for a supported application, assuming the developer already has the necessary development environment.

### **6.3 Integration constraints**

The developer should not be required to:

- Rewrite existing controllers, services or repositories.
- Manually instrument every method.
- Introduce Eureka or another service discovery mechanism.
- Change their application's architecture.
- Create a cloud account.
- Deploy their application through our platform.
- Replace their existing IDE or development tools.

A Java agent requiring an additional JVM startup argument is acceptable. A lightweight Spring Boot starter dependency may also be offered if it provides necessary framework-specific information.

The final integration mechanism will be determined through technical prototyping.

## **7. Functional requirements**

Priority definitions:

| Priority | Meaning                                               |
| -------- | ----------------------------------------------------- |
| P0       | Required for the first usable MVP                     |
| P1       | Early extension after core functionality is validated |
| P2       | Future product capability                             |

### **7.1 Application discovery**

| ID    | Requirement                                                                           | Priority |
| ----- | ------------------------------------------------------------------------------------- | -------- |
| AD-01 | Detect connected Spring Boot applications.                                            | P0       |
| AD-02 | Display application name, Java version and Spring Boot version.                       | P0       |
| AD-03 | Discover registered HTTP endpoints.                                                   | P0       |
| AD-04 | Discover registered Spring beans.                                                     | P0       |
| AD-05 | Identify active Spring profiles.                                                      | P0       |
| AD-06 | Identify observed external service and database connections.                          | P0       |
| AD-07 | Identify installed Maven and Gradle dependencies where project metadata is available. | P1       |
| AD-08 | Visualize bean dependency relationships.                                              | P1       |
| AD-09 | Discover connected microservice instances.                                            | P1       |
| AD-10 | Detect relevant auto-configuration decisions.                                         | P1       |

The system must distinguish between configured dependencies and dependencies observed during actual execution.

### **7.2 Runtime architecture visualization**

The workspace should generate an interactive architecture graph using collected application metadata and runtime telemetry.

![Illustrative architecture graph with synthetic metrics](docs/prd/diagrams/02-architecture-graph.png)

Illustrative interface with synthetic metrics. Not an implemented product. PostgreSQL is highlighted as pool-exhausted (10/10).

| ID    | Requirement                                                        | Priority |
| ----- | ------------------------------------------------------------------ | -------- |
| AV-01 | Display connected applications as nodes.                           | P0       |
| AV-02 | Display observed communication between supported components.       | P0       |
| AV-03 | Display request counts, durations and error rates where available. | P0       |
| AV-04 | Allow users to select nodes and inspect details.                   | P0       |
| AV-05 | Support filtering by application and time range.                   | P0       |
| AV-06 | Display database and external HTTP dependencies.                   | P0       |
| AV-07 | Visualize Redis and Kafka communication.                           | P1       |
| AV-08 | Display service health and availability indicators.                | P1       |
| AV-09 | Support animated traffic flows.                                    | P1       |
| AV-10 | Preserve architecture layout across sessions.                      | P1       |

Animation should serve a functional purpose rather than merely making the dashboard visually appealing.

An unobserved connection must not automatically be interpreted as a broken connection.

### **7.3 Request execution explorer**

Developers should be able to select an individual request and investigate its execution.

![Example request timeline for POST /api/orders · 200 OK · 184 ms](docs/prd/diagrams/03-request-timeline.png)

Interactive UI concept using synthetic execution data. Nested spans (controller, service, JDBC, HTTP client, transaction commit) sit inside the parent HTTP request.

| ID    | Requirement                                                           | Priority |
| ----- | --------------------------------------------------------------------- | -------- |
| RE-01 | Record incoming HTTP requests.                                        | P0       |
| RE-02 | Display HTTP method, route, status and duration.                      | P0       |
| RE-03 | Visualize correlated execution spans.                                 | P0       |
| RE-04 | Identify supported downstream HTTP calls.                             | P0       |
| RE-05 | Identify database operations associated with a request.               | P0       |
| RE-06 | Display captured exceptions and failed operations.                    | P0       |
| RE-07 | Inspect controller and selected service method execution.             | P1       |
| RE-08 | Visualize security filter execution.                                  | P1       |
| RE-09 | Visualize transaction boundaries.                                     | P1       |
| RE-10 | Trace asynchronous operations where context propagation is supported. | P1       |
| RE-11 | Compare two request executions.                                       | P1       |

The explorer should identify where time is spent while avoiding misleading interpretations of nested or parallel execution durations.

### **7.4 Spring Framework internals**

This is a strategically important capability because it could differentiate the product from generic observability platforms.

| Component            | Information to visualize                        | Priority |
| -------------------- | ----------------------------------------------- | -------- |
| Application Context  | Context hierarchy and registered beans          | P0       |
| Spring MVC           | Endpoints and handler mappings                  | P0       |
| Dependency Injection | Bean relationships and dependency graph         | P1       |
| Bean Lifecycle       | Initialization, destruction and startup timings | P1       |
| Auto-configuration   | Matched and unmatched conditions                | P1       |
| Spring Security      | Filter chains and authorization decisions       | P1       |
| Spring AOP           | Proxies and intercepted method calls            | P1       |
| Transactions         | Begin, commit, rollback and propagation         | P1       |
| Spring Events        | Application events and listeners                | P2       |
| Scheduled Tasks      | Scheduled executions and failures               | P2       |
| Async Processing     | Executors, tasks and thread transitions         | P2       |

The tool should explain framework behavior through measured events and available runtime metadata. It must not invent an execution path when instrumentation is incomplete.

### **7.5 Database and persistence visualization**

| ID    | Requirement                                                             | Priority |
| ----- | ----------------------------------------------------------------------- | -------- |
| DB-01 | Display supported database connections.                                 | P0       |
| DB-02 | Record sanitized SQL statements and execution durations.                | P0       |
| DB-03 | Correlate database operations with incoming requests.                   | P0       |
| DB-04 | Display available connection pool utilization metrics.                  | P0       |
| DB-05 | Display transaction boundaries and outcomes.                            | P1       |
| DB-06 | Identify potential N+1 query patterns.                                  | P1       |
| DB-07 | Visualize Hibernate entity lifecycle events.                            | P2       |
| DB-08 | Visualize database locks and contention through supported integrations. | P2       |
| DB-09 | Compare database performance across recorded executions.                | P1       |

N+1 detection and other diagnostic suggestions should be presented as potential findings rather than guaranteed conclusions.

### **7.6 Caching and messaging**

| Component          | Information to visualize                             | Priority |
| ------------------ | ---------------------------------------------------- | -------- |
| Redis              | Commands, operation durations and failures           | P1       |
| Spring Cache       | Cache hits, misses, evictions                        | P1       |
| Kafka              | Producers, consumers, topics and correlated messages | P1       |
| Kafka metrics      | Consumer lag, throughput and errors                  | P2       |
| RabbitMQ           | Exchanges, queues, consumers and acknowledgements    | P2       |
| Dead-letter queues | Failed message delivery and routing                  | P2       |
| Retry mechanisms   | Retry attempts, delays and outcomes                  | P2       |

Message bodies should not be collected by default.

### **7.7 JVM visualization**

JVM information should be available within the same workspace, allowing developers to correlate application activity with runtime resource utilization.

![Illustrative heap utilization and GC events over 60s](docs/prd/diagrams/04-jvm-heap.png)

Illustrative JVM visualization with synthetic data (heap 682 MB / 1 GB, CPU 24%). Dashed lines mark GC events.

| ID     | Requirement                                            | Priority |
| ------ | ------------------------------------------------------ | -------- |
| JVM-01 | Display heap usage and process CPU metrics.            | P0       |
| JVM-02 | Display available thread counts.                       | P0       |
| JVM-03 | Visualize garbage collection events.                   | P1       |
| JVM-04 | Display object allocation profiles.                    | P2       |
| JVM-05 | Visualize platform and virtual thread activity.        | P2       |
| JVM-06 | Detect thread contention and blocked execution.        | P2       |
| JVM-07 | Correlate JVM events with request execution timelines. | P2       |

## **8. Local workspace and user interface**

The initial workspace should provide four primary views.

![Conceptual workspace: Explorer views beside a request call graph](docs/prd/diagrams/05-workspace-layout.png)

Conceptual workspace layout. Selecting a node (for example Order Service) should reveal endpoints, beans and connections, then drill into PostgreSQL and downstream HTTP.

### **Architecture view**

A high-level representation of the application and its observed dependencies.

### **Request explorer**

A chronological list of requests and their correlated execution details.

### **Spring internals**

A framework-specific view of application context, endpoints, beans and progressively supported framework events.

### **JVM runtime**

A view of available process metrics and runtime recordings.

The views should share context. Selecting an application or time range in one view should make it easier to investigate related information in another.

## **9. Technical feasibility and proposed architecture**

This section describes a preliminary technical direction, not a finalized engineering specification.

The product should reuse established instrumentation technologies wherever practical.

| Technology               | Proposed responsibility                                      |
| ------------------------ | ------------------------------------------------------------ |
| OpenTelemetry            | HTTP, JDBC, messaging instrumentation and distributed traces |
| Java Instrumentation API | Agent-based integration and bytecode instrumentation         |
| Byte Buddy               | Custom instrumentation for selected framework internals      |
| Spring Actuator          | Application metadata, mappings, beans and health information |
| Micrometer               | Application and infrastructure metrics                       |
| JDK Flight Recorder      | JVM events, garbage collection, threads and allocations      |
| OTLP                     | Transporting supported telemetry                             |
| WebSocket or SSE         | Streaming updates to the visualization layer                 |
| Local embedded storage   | Retaining runtime recordings and metadata                    |

OpenTelemetry already supports automatic instrumentation for many Java libraries, including JDBC and Spring Kafka. Spring Actuator exposes framework metadata and metrics, while JDK Flight Recorder provides detailed JVM-level event information. These provide a credible foundation, although deeper framework visualization will still require custom engineering.

### **9.1 Proposed system architecture**

![Proposed local-first telemetry architecture](docs/prd/diagrams/06-system-architecture.png)

The telemetry pipeline should be asynchronous and bounded. If the explorer becomes unavailable, the monitored application must continue operating normally.

### **9.2 Integration mechanisms to evaluate**

| Mechanism            | Advantages                                           | Limitations                                            |
| -------------------- | ---------------------------------------------------- | ------------------------------------------------------ |
| Java agent           | Broad instrumentation without business logic changes | JVM startup configuration and compatibility complexity |
| Spring Boot starter  | Direct access to framework context and metadata      | Requires dependency installation                       |
| Actuator integration | Reuses existing Spring capabilities                  | Limited to available and authorized endpoints          |
| JFR integration      | Rich JVM event information                           | Does not independently explain all framework behavior  |

The recommended technical experiment is to evaluate an OpenTelemetry-based Java agent combined with a small, optional Spring-specific integration.

We should avoid independently rebuilding instrumentation that is already reliably available.

## **10. Non-functional requirements**

| Requirement            | Initial expectation                                                             |
| ---------------------- | ------------------------------------------------------------------------------- |
| Onboarding             | Under five minutes for supported applications                                   |
| Business logic changes | Zero required                                                                   |
| Runtime overhead       | Proposed target of under 5% at p95 latency under representative load            |
| Live updates           | Proposed target of under two seconds under ordinary local development workloads |
| Reliability            | Collector failure must not cause application failure                            |
| Privacy                | Local data processing by default                                                |
| Compatibility          | Explicitly tested Java and Spring Boot version matrix                           |
| Resource management    | Bounded memory, storage and telemetry queues                                    |
| Offline usage          | Core functionality available without internet access                            |
| Data portability       | Export captured recordings in a documented format                               |
| Accessibility          | Core information must remain understandable without animations or color alone   |

These are proposed engineering targets. They must be benchmarked and revised if they prove unrealistic.

## **11. Security and data privacy**

The application may process sensitive runtime information, even when used exclusively in a local development environment.

The product must avoid collecting the following by default: authentication tokens, API keys, passwords, complete request and response bodies, SQL parameter values, message payloads, environment secret values and personally identifiable information.

Telemetry should be sanitized as close to its source as possible.

Local recordings must support configurable retention periods, storage limits and manual deletion. The local receiver and workspace should bind to loopback interfaces by default.

The MVP should not require uploading source code or telemetry to an external service.

Any future production integration must introduce appropriate authentication, authorization, transport encryption, auditability and explicit permissions.

Production environments should remain read-only by default.

## **12. Competitive landscape**

The product enters an established ecosystem. We should not assume that visualizing application telemetry is itself a novel capability.

| Product                        | Primary capability                                                  | Our proposed differentiation                          |
| ------------------------------ | ------------------------------------------------------------------- | ----------------------------------------------------- |
| Microsoft Aspire               | Distributed application orchestration and telemetry                 | Spring-specific internal exploration                  |
| Datadog                        | Application performance monitoring and infrastructure observability | Local development and framework comprehension         |
| Dynatrace                      | Application discovery and enterprise observability                  | Lightweight developer-first workflow                  |
| Grafana / Jaeger               | Metrics, traces and telemetry visualization                         | Unified application-centric exploration               |
| Spring Boot Actuator           | Application metadata and operational endpoints                      | Interactive representation of framework internals     |
| VisualVM / JDK Mission Control | JVM profiling and diagnostics                                       | Connecting JVM behavior to application architecture   |
| Spring Initializr              | Application scaffolding                                             | Understanding applications after creation             |
| gofunc                         | Interactive Go runtime exploration                                  | Similar exploration philosophy applied to Spring Boot |

Microsoft Aspire is a particularly important competitor. It already provides local telemetry visualization, distributed application support, interactive resource views and AI tooling integration.

Our potential competitive advantage is not the architecture graph alone.

It is the combination of seamless onboarding into existing applications, Spring-specific runtime visibility and the ability to progressively explore the relationship between framework behavior and application execution.

This differentiation remains a hypothesis until we test competing products against representative Spring Boot applications.

## **13. Reference application**

The product must be tested against an existing, sufficiently complex application.

The reference application should contain as many of the following characteristics as practical.

![Example reference system (not a mandatory architecture)](docs/prd/diagrams/07-reference-system.png)

Example reference system, not a mandatory architecture.

The reference system should exercise Spring MVC, Spring Security, JPA/Hibernate, PostgreSQL, HikariCP, downstream HTTP communication, Redis, Kafka, asynchronous processing, transactions and exception handling.

It should also contain intentionally reproducible failure scenarios.

| Scenario                       | Expected observable evidence                        |
| ------------------------------ | --------------------------------------------------- |
| Slow API endpoint              | Request timeline identifies slow operations         |
| N+1 queries                    | Repeated database operations become visible         |
| Exhausted connection pool      | Pool saturation and increased waiting time          |
| Unauthorized request           | HTTP failure and available security context         |
| Failed transaction             | Rollback event or supported transaction outcome     |
| Unavailable downstream service | Failed HTTP span and associated exception           |
| Redis cache miss               | Cache operation and subsequent database interaction |
| Kafka consumer failure         | Available messaging and error events                |
| High allocation rate           | Increased allocation activity and GC events         |

Not all scenarios are required for the first release. They establish a growing validation suite for the product.

## **14. MVP acceptance criteria**

The following checklist represents the proposed definition of a successful first release.

**MVP readiness checklist**

0 / 13

Connect an existing Spring Boot application without modifying its business logic.

Complete onboarding within five minutes on a supported development environment.

Automatically discover registered HTTP endpoints and Spring beans.

Identify observed database and downstream HTTP interactions.

Capture and display individual request execution timelines.

Correlate supported SQL operations with their originating requests.

Display request latency, throughput and error information.

Display basic JVM and connection pool metrics.

Demonstrate functionality on both a monolithic application and a small distributed system.

Keep the monitored application operational if the explorer disconnects.

Avoid collecting secrets and sensitive payloads by default.

Benchmark and document instrumentation overhead.

Operate locally without a mandatory cloud account.

## **15. Explicitly out of scope for MVP**

To prevent the initial product from expanding into a complete development platform, the following capabilities are excluded.

| Feature                                | Reason for exclusion                                          |
| -------------------------------------- | ------------------------------------------------------------- |
| Drag-and-drop architecture builder     | Existing applications must be supported first                 |
| Project and code generation            | Not required to validate runtime exploration                  |
| Dependency installation through canvas | Introduces project modification complexity                    |
| Cloud deployment                       | Expands the scope into infrastructure management              |
| Built-in Postman replacement           | Existing API clients are sufficient initially                 |
| Built-in load testing engine           | Existing tools can generate validation traffic                |
| AI chatbot                             | Runtime evidence must be useful independently of AI           |
| MCP server                             | Programmatic access follows a stable telemetry model          |
| Production monitoring                  | Adds significant operational and security requirements        |
| Team collaboration                     | Individual developer adoption comes first                     |
| Multi-language support                 | Spring Boot specialization is the initial advantage           |
| Cloud-hosted sandboxes                 | Introduces infrastructure cost and operational complexity     |
| Automated code fixes                   | Requires reliable diagnosis and separate execution safeguards |

These are deliberate sequencing decisions, not abandoned product ideas.

## **16. Long-term product roadmap**

### **Phase 0 — Technical feasibility**

Validate automatic instrumentation, application discovery, telemetry correlation, installation methods and performance overhead.

Connect an existing application and capture real runtime data before investing heavily in the visualization layer.

### **Phase 1 — Runtime explorer**

Deliver the local workspace with architecture visualization, endpoint discovery, request tracing, database interactions and basic application and JVM metadata.

### **Phase 2 — Deep Spring exploration**

Introduce Spring Security filter chains, bean dependency graphs, lifecycle events, transaction boundaries, Hibernate behavior, caching, messaging and deeper JVM diagnostics.

### **Phase 3 — Interactive engineering laboratory**

Allow developers to conduct experiments against their existing applications, compare runtime behavior before and after changes, execute API requests and integrate load testing tools such as k6 or Gatling.

Introduce isolated failure experiments with explicit safeguards.

### **Phase 4 — Visual architecture builder**

![Future canvas: drag components onto executable infrastructure](docs/prd/diagrams/08-architecture-builder.png)

Future concept: a canvas backed by actual executable infrastructure. Out of scope for MVP.

Allow developers to build new architectures visually.

Dragging components onto the canvas could generate projects, dependencies, Docker Compose configuration and service connection settings.

The generated artifacts must remain editable and exportable.

The canvas should stay connected to the applications after initialization, rather than functioning solely as a one-time project generator.

### **Phase 5 — Environments and deployment**

Introduce local, development, staging and production environment views.

Support environment comparison, deployment visualization, architecture drift detection and integrations with existing cloud services and monitoring platforms.

### **Phase 6 — AI-native runtime workspace**

Expose structured runtime evidence and architecture context to coding agents through MCP or APIs.

Agents could investigate slow requests, inspect framework behavior, compare runtime recordings, propose architectural changes and execute explicitly authorized experiments.

The AI layer should consume genuine runtime evidence rather than replace it with generated explanations.

## **17. Success metrics**

The product should be evaluated on developer outcomes rather than the volume of collected telemetry.

| Metric                | Proposed validation target                                               |
| --------------------- | ------------------------------------------------------------------------ |
| Time to first insight | Under five minutes after connecting an application                       |
| Integration success   | At least 80% of supported pilot applications connect without assistance  |
| Task completion time  | At least 50% faster than the developer's existing investigation workflow |
| Repeat usage          | Developers voluntarily use the tool for subsequent investigations        |
| Runtime overhead      | Within the documented performance budget                                 |
| Diagnostic usefulness | Developers can correctly explain observed runtime behavior               |
| Adoption intent       | Developers are willing to retain the integration in existing projects    |

These are provisional targets, not measured results.

The most important indicator is whether a developer returns to the product after the initial novelty of the visualization wears off.

## **18. Product validation strategy**

### **Technical validation**

Before building a sophisticated frontend, answer the following questions:

Can we automatically discover meaningful information about an existing Spring Boot application? Can we correlate HTTP requests with downstream interactions? Can we instrument Spring internals safely? What overhead does the instrumentation introduce?

### **Developer validation**

Recruit an initial group of approximately 10–15 Java developers across different experience levels.

Give participants a series of debugging and application comprehension tasks using their existing tools, followed by equivalent tasks using the runtime explorer.

Measure completion time, accuracy, integration effort and perceived usefulness.

Educators and students can be an accessible early validation audience through your existing Java and Spring Boot teaching ecosystem, but professional developer testing should remain a separate validation track.&#x20;

### **Commercial validation**

Do not assume that a useful open-source developer tool automatically becomes a viable commercial business.

Potential future monetization models include team workspaces, shared recordings, environment comparison, enterprise integrations, private deployment and advanced diagnostic capabilities.

Pricing and commercial packaging should remain undecided until repeated usage has been demonstrated.

## **19. Risks and mitigation strategies**

| Risk                                           | Mitigation                                                      |
| ---------------------------------------------- | --------------------------------------------------------------- |
| Existing observability tools are sufficient    | Benchmark against Aspire and established Java diagnostics tools |
| Visualization becomes a novelty                | Prioritize actionable investigations over animations            |
| Instrumentation introduces excessive overhead  | Benchmark continuously and allow selective instrumentation      |
| Spring version compatibility becomes expensive | Start with a narrow, explicitly supported version matrix        |
| Large applications produce overwhelming graphs | Use filtering, grouping and progressive exploration             |
| Runtime instrumentation misses interactions    | Clearly indicate partial and unsupported telemetry              |
| Sensitive information is accidentally captured | Default redaction and strict collection policies                |
| Students like it but professionals do not      | Validate both audiences independently                           |
| Scope expands uncontrollably                   | Enforce MVP non-goals                                           |
| Maintenance burden exceeds product value       | Reuse established instrumentation ecosystems                    |

## **20. Open questions**

The following decisions should remain open until technical and product discovery provides sufficient evidence.

| Area                   | Unresolved question                                                    |
| ---------------------- | ---------------------------------------------------------------------- |
| Installation           | Java agent, Spring Boot starter, CLI or a combination?                 |
| Compatibility          | Which Java and Spring Boot versions should be supported first?         |
| Distribution           | Desktop application, local binary or Docker container?                 |
| Instrumentation        | How much framework-specific instrumentation is practical?              |
| Storage                | What embedded storage model best supports runtime recordings?          |
| Retention              | How long should local telemetry be retained by default?                |
| Source integration     | Should developers navigate directly from a runtime event to their IDE? |
| Open source            | Should instrumentation, workspace or both be open source?              |
| Performance            | What overhead is acceptable for deep inspection?                       |
| Commercial positioning | Developer utility, educational product or engineering platform?        |
| Differentiation        | What can we demonstrate that existing tools cannot explain as easily?  |

## **21. Immediate engineering deliverable**

Before implementing the complete MVP, build a proof of concept with the following architecture:

![Proof-of-concept architecture](docs/prd/diagrams/09-poc-architecture.png)

The proof of concept should demonstrate a developer starting an existing application, sending a request through their preferred API client and immediately observing the request's supported database and downstream interactions.

No AI. No architecture builder. No deployment platform. No elaborate design system.

Just genuine runtime visibility.

## **22. Product positioning**

**Working tagline**

Spring Boot. Made visible.

**Short product description**

An interactive runtime explorer for Java and Spring Boot applications. Connect your existing application and discover how requests, framework internals, databases and services behave at runtime.

**Long-term positioning**

A visual engineering workspace for building, understanding and experimenting with software systems.

## **23. Final product definition**

We are not initially building a new IDE, cloud platform, monitoring service or visual programming environment.

We are building a tool that helps developers understand the software they already own.

The immediate objective is to reduce the distance between writing application code and understanding its actual runtime behavior.

Everything else — visual architecture building, sandboxing, traffic generation, deployment, environment management and AI integration — can evolve from that foundation, provided the foundation proves useful.

## **Reference resources**

- [gofunc](https://gofunc.xyz/?utm_source=chatgpt.com)
- [OpenTelemetry Java instrumentation](https://opentelemetry.io/docs/languages/java/instrumentation/?utm_source=chatgpt.com)
- [OpenTelemetry supported Java libraries](https://opentelemetry.io/docs/zero-code/java/agent/supported-libraries/?utm_source=chatgpt.com)
- [Spring Boot Actuator](https://docs.spring.io/spring-boot/reference/actuator/endpoints.html?utm_source=chatgpt.com)
- [JDK Flight Recorder diagnostics](https://docs.oracle.com/en/java/javase/25/troubleshoot/troubleshoot-performance-issues-using-jfr.html?utm_source=chatgpt.com)
- [Microsoft Aspire Dashboard](https://aspire.dev/dashboard/?utm_source=chatgpt.com)

## **My assessment after drafting this PRD**

I would preserve this as **PRD v0.1 — Product Discovery**.

I've deliberately retained our ambitious long-term vision while restricting the MVP to existing application integration and runtime exploration. The product name, technical stack, performance targets and prioritization are proposed decisions rather than finalized commitments.

The biggest unresolved question is whether we can provide sufficiently deep Spring-specific visibility with sufficiently little integration effort. The second is whether developers find that visibility more useful than their existing tools.

Those are the two things we need to prove.

And throughout development, I would keep one sentence at the top of our repository:

**Developers shouldn't have to change how they build their applications just to understand how they work.**