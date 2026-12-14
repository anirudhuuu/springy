# Springy

**Debugger for Spring Boot apps.** See your requests, SQL queries, database calls, and security filters in real-time, without changing your code.

## Getting started

### Step 1: Clone Springy

```bash
git clone https://github.com/anirudhuuu/springy.git
cd springy
```

### Step 2: Connect your app

**Option A: Run from command line**

In your app's folder, replace your normal startup with:

```bash
/path/to/springy/springy run -- mvn spring-boot:run
# Or: /path/to/springy/springy run -- java -jar target/app.jar
```

That's it. Springy starts, your app starts with debugging enabled.

**Option B: Run in your IDE (IntelliJ, VS Code, Eclipse)**

1. In the Springy folder, start the debugger:
   ```bash
   ./springy start
   ```

2. Get the VM options:
   ```bash
   ./springy env
   ```
   You'll see something like:
   ```
   -javaagent:/path/to/springy/explorer/agent-notes/lib/opentelemetry-javaagent.jar
   -Dotel.javaagent.extensions=/path/to/springy/explorer/agent-extension/target/springy-extension.jar
   ```

3. Copy those options and paste them into your IDE's run configuration:
   - **IntelliJ:** Run > Edit Configurations > VM options
   - **VS Code:** Paste into launch.json `"args"`
   - **Eclipse:** Run > Run Configurations > Arguments > VM arguments

4. Start your app normally (Ctrl+Shift+D in IntelliJ, etc.)

5. Open debugger: http://127.0.0.1:47318

### Step 3: See what's happening

Send requests to your app:
```bash
curl http://localhost:8080/api/my-endpoint
```

Watch them appear in the debugger dashboard in real-time.

## What you'll see

- **Request timeline:** Every HTTP call broken down into SQL, remote calls, and framework details
- **Why is it slow?** One-sentence explanation: "slow query took 400ms", "GC pause took 200ms", etc.
- **N+1 bugs:** Flags when the same SQL query runs 10+ times in one request
- **Security issues:** Shows which filter blocked a 401/403 and why
- **Transactions:** See commits and rollbacks with the SQL inside each one
- **Compare requests:** Pick two calls to see what changed between them

## Screenshots

**Dashboard:** Request list with timing, SQL count, and status

![Springy dashboard showing request list](docs/springy-dashboard.png)

**Request detail:** Timeline of your request with all spans, timings, and attributes

![Springy request timeline showing spans and details](docs/springy-trace-detail.png)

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

## Common questions

**Q: Can I debug multiple apps at once?**  
A: Yes. Start Springy once. Any number of apps can connect to it (they just need the same Java agent options).

**Q: Does it slow down my app?**  
A: Yes, slightly. About +3 seconds on startup. During requests, +5% latency under load. Acceptable for development.

**Q: What if I don't want to debug everything?**  
A: Set `SPRINGY_SECURITY_SPANS=false` to skip Spring Security recording, or `SPRINGY_SERVICE_SPANS=false` to skip @Service methods.

**Q: Can I debug a production app?**  
A: Technically yes, but Springy is designed for development/staging. It listens on localhost only, and adds overhead.

**Q: Does it require special permissions?**  
A: No. It's just a Java agent. No sudo, no special config, no container magic.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "needs Java 21+" | Set `JAVA_HOME=/path/to/java21` |
| Port 47318 taken | `SPRINGY_PORT=47400 ./springy start` |
| "No app connected yet" | Wait for app to start, send it a request |
| Nothing arrives in debugger | Check if app started with the agent (look for `opentelemetry-javaagent` in startup logs) |
| Can't find `./springy` command | Run `chmod +x springy` or use `./springy/springy run ...` with full path |
| App won't start with agent | Check Java version (`java -version` should show 17+), then try `./springy build` to rebuild |

## How it works

**Springy is a separate tool, not code you add to your app.**

```
Your Spring Boot App          Springy Debugger (separate process)
┌─────────────────────┐       ┌──────────────────────────────┐
│                     │       │                              │
│  When you start:    │───────│  1. Springy starts first     │
│  - HTTP requests    │  with │  2. Attaches Java agent      │
│  - Database calls   │  Java │  3. Listens on port 47318    │
│  - Remote calls     │ agent │                              │
│                     │───────│  4. App sends traces via API │
│                     │       │  5. Web dashboard shows data │
│                     │       │                              │
└─────────────────────┘       └──────────────────────────────┘
   Your unchanged app         http://127.0.0.1:47318
```

**What actually happens:**

1. Springy starts and runs a local HTTP server on port 47318
2. You start your app with a Java agent (from Springy)
3. The agent runs inside your app and watches requests/queries/calls
4. Data flows to Springy's server automatically
5. You open the web dashboard to see it all

**Your code never changes.** Zero modifications needed. The agent uses Java instrumentation, a built-in Java feature.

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
