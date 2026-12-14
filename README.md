# Springy: Spring Boot Runtime Explorer

See how your Spring Boot app actually runs. Attach a Java agent, use your app normally, and open a local page that shows:

- **Architecture:** the app, its database and the services it called, drawn only from real traffic. Click a box to see its endpoints, beans, profiles and versions.
- **Requests:** every request as a waterfall, with a one-sentence answer to "why was this slow?" (slow SQL, a slow downstream service, or a GC pause). Repeated SELECTs are flagged as a possible N+1. Each `@Transactional` method gets a card: its SQL and remote calls in order, and whether it committed or rolled back (including the "checked exception committed anyway" trap). Pick any request and **compare it with another call to the same endpoint**: the difference is traced to the step (or the query that ran 16 times instead of once) that caused it. A 401 or 403 shows the Spring Security filter chain: which filter said no, which rule applied, and what roles the request had.
- **Spring:** the app's beans, HTTP endpoints, profiles and versions, plus a bean dependency graph (controller to service to repository, with proxies marked).

No code changes, no account, nothing leaves your machine.

## Quick start (no Docker)

You need a JDK 21+ for the explorer. Your app can run on Java 17+. Maven and Node are needed once, to build.

```sh
./springy doctor                                 # checks your machine
./springy run -- mvn spring-boot:run             # in your app's folder, or use: ./springy run -- java -jar target/app.jar
```

The first run builds the explorer (a few minutes) and downloads the pinned OpenTelemetry agent. Then open **http://127.0.0.1:47318**, send some requests to your app, and look at the Requests tab.

To run it from your own project folder, use the full path: `/path/to/springy/springy run -- mvn spring-boot:run`.

### Using an IDE

```sh
./springy start      # starts the explorer in the background
./springy env        # prints the VM options to paste into IntelliJ or VS Code
```

Add those options to your run configuration and start the app as usual. Stop the explorer with `./springy stop`.

### All commands

| Command | What it does |
| --- | --- |
| `springy start` / `stop` / `status` / `logs` | Run the explorer in the background |
| `springy run -- <command>` | Start the explorer if needed, then run your app with the agent attached |
| `springy env [--export]` | Print the agent options for an IDE or shell |
| `springy doctor` | Check Java, build tools, built files and the port |
| `springy build` | Rebuild the receiver, extension and UI |

## Quick start (Docker)

```sh
(cd explorer/ui && npm ci && npm run build)
(cd explorer/receiver && mvn -q package)
(cd explorer/agent-extension && mvn -q package)
explorer/agent-notes/fetch-agent.sh
docker compose -f explorer/compose.yaml up -d --build      # http://127.0.0.1:47318
```

Then add `explorer/agent-notes/otel.env` and the agent files to your app's compose file. `apps/simple-catalog/compose.otel.yaml` is a working example.

## Try it on the demo apps

| App | What it is | Folder |
| --- | --- | --- |
| A | Simple catalog (Spring MVC, JPA, Postgres). Has a deliberately slow endpoint. | `apps/simple-catalog` |
| B | Medium shop (login/401, downstream HTTP, Redis, async work, rollback) | `apps/medium-shop` |
| C | Large orders (gateway, order and payment services, Kafka, Postgres) | `apps/large-orders` |

```sh
docker compose -f explorer/compose.yaml up -d
cd apps/simple-catalog && docker compose -f compose.yaml -f compose.otel.yaml up -d
curl "http://127.0.0.1:8080/api/items/slow-count?seconds=0.5"
```

Open the Requests tab and click `GET /api/items/slow-count`.

## What was tested

| | Tested |
| --- | --- |
| Explorer (receiver) runs on | Java 21 (Docker image and local JDK 26) |
| Your app on Java | 17 (petclinic) and 21 (demo apps); the CLI also ran an app on JDK 26 |
| Spring Boot | 3.5.6, 3.5.7 and 4.2.0 (petclinic main) |
| Databases and messaging | Postgres, Redis, Kafka |
| OpenTelemetry Java agent | 2.34.0, pinned and checksum verified |
| OS | macOS (Docker Desktop and local) |

Not tested: Java 8 or 11, Spring Boot 2.x, Gradle projects (the agent doesn't care how you build, but we haven't run one), Windows, native images.

## Settings

Set these as environment variables before `springy start`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SPRINGY_PORT` | 47318 | Port for the explorer and its UI (loopback only) |
| `SPRINGY_RETENTION_MINUTES` | 60 | How long traces are kept |
| `SPRINGY_DATA_DIR` | off | Set a folder to keep (redacted) recordings across restarts |
| `SPRINGY_MAX_DISK_MB` | 512 | Cap for recordings on disk |
| `SPRINGY_MAX_TRACES_PER_SECOND` | 50 | Under heavy traffic, new traces are capped at this rate (agent side) |
| `SPRINGY_HOME` | `~/.springy` | Where the CLI keeps its log and pid file |
| `SPRINGY_SECURITY_SPANS` | on | Set to `false` (in the app's environment) to stop recording the Spring Security filter chain |
| `SPRINGY_SERVICE_SPANS` | on | Set to `false` to stop recording `@Service` method spans |

Delete everything the explorer holds: `curl -X DELETE http://127.0.0.1:47318/api/data`.

## Privacy and safety

- The explorer listens on 127.0.0.1 only, and rejects requests with an unexpected Host header.
- SQL parameter values, tokens, passwords, cookies, emails, card-like numbers and message text are masked before storage.
- The Security view records filter names, timings, the denying rule and role names. It never records the user's name, credentials or exception messages.
- Nothing is written to disk unless you set `SPRINGY_DATA_DIR`.
- If the explorer is down or flooded, your app keeps running normally; telemetry is dropped, not queued without bound.

## Cost

- **Startup:** the agent adds about 3 seconds on a small app (2.5 s to 5.7 s on the demo app).
- **Requests:** under concurrent load p95 latency rises about 5%. Each traced request costs a few milliseconds extra, which is visible only on very fast endpoints.

Details and the numbers behind them are in [docs/GATES.md](docs/GATES.md).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `needs Java 21+` | Set `JAVA_HOME` to a JDK 21+. Your app can use a different Java. |
| `port 47318 is taken` | `SPRINGY_PORT=47400 ./springy start`, and use that port in the URL. |
| Page says "No Spring app connected yet" | Wait for the app to finish starting, then send a request. Run `./springy status` and check the counts. |
| App shows as `unknown_service:java` | Set `spring.application.name` in your app. |
| Nothing at all arrives | Check the app started with the agent (look for `opentelemetry-javaagent` in its startup log) and that its port isn't blocked. |
| Build fails | `./springy doctor`, then `./springy build` to see the error. |

## Repository layout

| Folder | Contents |
| --- | --- |
| `explorer/receiver` | Local server: ingest, redaction, storage, API, serves the UI |
| `explorer/agent-extension` | Our additions to the OpenTelemetry agent (Spring metadata, transaction and service spans, GC events, sampler) |
| `explorer/ui` | The web UI (React, Vite) |
| `explorer/bin/springy` | The CLI |
| `apps/` | Three demo apps used as test subjects |
| `tools/` | Overhead and onboarding benchmarks |
| `docs/GATES.md` | Every validation gate, how to run it and its result |
| `PRD.md` | The product requirements |
