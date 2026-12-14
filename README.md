# Springy: Spring Boot Runtime Explorer

**See how your Spring Boot app actually runs.** Attach a Java agent, use your app normally, and open a local page that shows real traffic flowing through your architecture, database queries, security filters, and transactions.

## What you get

- **Request waterfall:** Every HTTP request as a timeline with its SQL, remote calls, and Spring framework details. One-sentence answer to "why was this slow?"
- **N+1 detection:** Flags repeated SQL queries in a single request (the most common Spring performance bug)
- **Spring Security view:** Shows which filter rejected a 401/403, what rule applied, and what roles the request had
- **Transaction explorer:** See transaction boundaries, commits, rollbacks, and the exception handling inside each one
- **Request comparison:** Pick two requests and see what changed (the query that ran 16× instead of 1×, etc.)
- **Architecture graph:** Your app, its database, and downstream services, drawn only from real traffic
- **Spring metadata:** Beans, HTTP endpoints, profiles, versions, and dependency relationships

## Why this matters

- **No code changes.** The agent uses Java instrumentation; your app stays unchanged.
- **Local-first.** Everything runs on `127.0.0.1`. Nothing leaves your machine.
- **Privacy-first.** SQL values, passwords, tokens, and emails are redacted at ingest before storage.
- **Fast.** Adds ~3 seconds to startup and ~5% to request latency under load.

## Install and run

**Requirements:** JDK 21+ for Springy. Your app runs on Java 17+.

```sh
# In your app's folder:
/path/to/springy/springy run -- mvn spring-boot:run
# Or: springy run -- java -jar target/app.jar
```

The first run builds Springy (a few minutes) and downloads the OpenTelemetry agent. Then open **http://127.0.0.1:47318** and send requests to your app.

### IDE integration

```sh
# In the springy folder:
./springy start              # start the explorer
./springy env                # copy these VM options into your IDE
# Paste options into your run configuration, start your app normally
./springy stop               # when done
```

### Commands

| Command | What it does |
| --- | --- |
| `springy run -- <cmd>` | Start explorer, run your app with agent |
| `springy start` / `stop` | Run explorer in background |
| `springy env [--export]` | Print VM options for IDE or shell |
| `springy doctor` | Check Java, Maven, Node, port |
| `springy build` | Rebuild everything |

## Screenshots

**Request comparison:** See what changed between two calls to the same endpoint. Traces the difference to the specific query or step that caused it.

![Request comparison showing which query ran more times](docs/gate11-compare.png)

**Spring Security filter chain:** Shows which filter rejected the request (401/403), the rule that applied, and what roles the request had.

![Security filter chain with rule and roles](docs/gate5c-security-403.png)

**N+1 detection:** Flags when the same query runs many times in one request (most common Spring bug).

![N+1 query detection table](docs/gate6-n-plus-one.png)

## Configuration

Set environment variables before `springy start`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `SPRINGY_PORT` | 47318 | Port (loopback only) |
| `SPRINGY_RETENTION_MINUTES` | 60 | How long to keep traces |
| `SPRINGY_DATA_DIR` | off | Save traces to disk across restarts |
| `SPRINGY_MAX_DISK_MB` | 512 | Disk size cap |
| `SPRINGY_SECURITY_SPANS` | on | Record Spring Security filter chain |
| `SPRINGY_SERVICE_SPANS` | on | Record @Service method spans |

Delete all data: `curl -X DELETE http://127.0.0.1:47318/api/data`

## Privacy

- Runs on `127.0.0.1` only. Host header validation prevents access from other machines.
- SQL values, tokens, passwords, cookies, emails, and card-like numbers are masked before storage.
- Spring Security view records filter names, timings, and rule names. Never records user names, credentials, or exception messages.
- Nothing written to disk unless you set `SPRINGY_DATA_DIR`.
- If Springy goes down or gets flooded, your app keeps running normally.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `needs Java 21+` | Set `JAVA_HOME` to JDK 21+. Your app can use Java 17+. |
| `port 47318 taken` | `SPRINGY_PORT=47400 ./springy start` |
| "No Spring app connected" | Wait for app startup. Send a request. Check `./springy status`. |
| `unknown_service:java` | Set `spring.application.name` in your app |
| Nothing arrives | Check app started with agent in logs. Check port isn't blocked. |
| Build fails | Run `./springy doctor` then `./springy build` to see the error |

## Demo apps

Try it on these included Spring Boot apps (in `apps/` folder):

- **A:** Simple catalog (JPA, Postgres, slow endpoint for testing)
- **B:** Medium shop (login, HTTP downstream, Redis, transactions, rollback)
- **C:** Large orders (gateway, services, Kafka, N+1 scenarios)

## What's supported

- **Spring Boot:** 3.5+ and 4.x
- **Java:** 17, 21, 26 (Springy runs on 21+)
- **Databases:** Postgres, MySQL, etc. (via standard JDBC)
- **Messaging:** Kafka, RabbitMQ (traced as remote calls)
- **Cache:** Redis, Memcached (traced as remote calls)
- **Security:** Spring Security 6.x servlet apps (no method security, OAuth2, or WebFlux yet)
- **Transactions:** `@Transactional` methods (no `TransactionTemplate` or reactive yet)

## How it works

Springy uses OpenTelemetry's Java agent with a custom extension that adds Spring-specific instrumentation:

1. **Agent** attaches to your app at startup and captures HTTP requests, SQL, remote calls, transactions, and GC events
2. **Receiver** (local server) ingests, redacts, deduplicates, and stores these traces in memory
3. **UI** (React/TypeScript) queries the receiver and shows you what happened

No secrets are ever collected. All redaction happens before storage. If the receiver crashes, your app keeps running.

## License

[Check the repo for license](https://github.com/anirudhuuu/springy)
