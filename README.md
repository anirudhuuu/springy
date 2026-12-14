# Springy

**Debugger for Spring Boot apps.** See your requests, SQL queries, database calls, and security filters in real-time, without changing your code.

## How to use

1. **Download** this repo
2. **Run:**
   ```bash
   ./springy run -- mvn spring-boot:run
   ```
   Or if your app is already running in an IDE:
   ```bash
   ./springy start              # start the debugger
   ./springy env                # copy these VM options into your IDE
   # Paste options into your IDE run config, start your app
   ```
3. **Open** http://127.0.0.1:47318
4. **Send requests** to your app and watch them appear

## What you'll see

- **Request timeline:** Every HTTP call broken down into SQL, remote calls, and framework details
- **Why is it slow?** One-sentence explanation: "slow query took 400ms", "GC pause took 200ms", etc.
- **N+1 bugs:** Flags when the same SQL query runs 10+ times in one request
- **Security issues:** Shows which filter blocked a 401/403 and why
- **Transactions:** See commits and rollbacks with the SQL inside each one
- **Compare requests:** Pick two calls to see what changed between them

## Requirements

- **Java 21+** for Springy (your app can use Java 17+)
- **Spring Boot 3.5+** or 4.x
- Maven (for building)

## Configuration

```bash
SPRINGY_PORT=47318                 # change port
SPRINGY_RETENTION_MINUTES=60       # keep traces for N minutes
SPRINGY_DATA_DIR=/tmp/springy      # save traces to disk (optional)
SPRINGY_SECURITY_SPANS=false       # disable Spring Security recording (optional)
```

## Privacy

- Runs on `127.0.0.1` only (your machine only)
- SQL values, passwords, tokens, emails are automatically redacted
- If Springy crashes, your app keeps running normally
- If you don't set `SPRINGY_DATA_DIR`, nothing is saved to disk

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "needs Java 21+" | Set `JAVA_HOME=/path/to/java21` |
| Port 47318 taken | `SPRINGY_PORT=47400 ./springy start` |
| "No app connected yet" | Wait for app to start, send it a request |
| Nothing arrives in debugger | Check if app started with the agent (look for `opentelemetry-javaagent` in startup logs) |

## How it works

Springy attaches a Java agent to your app that records HTTP requests, database queries, remote calls, and security events. The data is sent to a local server (http://127.0.0.1:47318) which stores it and shows it in a web dashboard.

**Your code doesn't change.** The agent uses Java instrumentation.

## Supported

- Spring Boot 3.5+ and 4.x
- Java 17+
- Spring Security (servlet apps)
- @Transactional methods
- SQL databases (Postgres, MySQL, etc.)
- Remote HTTP calls, Kafka, Redis

## Not supported yet

- Spring Boot 2.x
- WebFlux, reactive apps
- Native images
- Windows (tested on macOS, should work on Linux)

---

For questions or issues: [GitHub Issues](https://github.com/anirudhuuu/springy/issues)
