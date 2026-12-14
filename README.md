# Springy

**See what your Spring Boot app is doing, in a browser, with no code changes.**

Springy shows every request your app handles: which database queries it ran, which transaction it used, which security rule let it through or blocked it, and why a request was slow. It runs on your own computer and nothing is sent anywhere.

**Try it in two minutes:** [open the live demo](https://springy-demo.vercel.app). It is a recording of a small example app, so you can click around without installing anything. Then follow [Try it first](#try-it-first) to run the same example yourself.

![Architecture: your app, its callers and its database, drawn from real traffic](docs/architecture.png)

## What it finds for you

**N+1 queries.** One request ran the same SELECT 15 times. Springy flags it and shows the query.

![N+1 query detection](docs/n-plus-one.png)

**Why you got a 403 (or 401).** Which security filter said no, which rule applied, and which roles the caller had.

![Spring Security filter chain on a 403](docs/security-403.png)

**What a transaction really did.** Committed, rolled back, and the classic trap where a checked exception still commits.

![Transaction that committed despite an exception](docs/transaction-committed-anyway.png)
![Transaction that rolled back](docs/transaction-rollback.png)

**What changed between two requests.** Pick any request, compare it with another, and see which step or query explains the difference.

![Request comparison](docs/compare.png)

**Try an endpoint without leaving Springy.** The API Client lists your app's endpoints (from its OpenAPI spec when it has one), fills in paths, parameters and JSON bodies, and sends the call through Springy, so the response links straight to its trace.

![API Client: send a request and see its trace](docs/api-client.png)

**What is inside your app.** Beans, HTTP endpoints, profiles, versions, and a dependency graph (controller to service to repository, proxies marked).

![Spring beans and endpoints](docs/spring-beans.png)

## Try it first

The `example/` folder is a small Spring Boot app with the situations above built in: an N+1 query, a rollback, a checked exception that still commits, and a secured admin endpoint. Start Springy, run the example with `springy run -- mvn spring-boot:run` from `example/`, then call its endpoints from the API Client.

## Add it to your app

Springy is a separate tool. Your app only gets a Java agent when it starts. You change no code and no dependencies.

You need **JDK 21+** for Springy itself (your app can run on Java 17+), plus **Maven** and **Node** once, to build it.

```bash
git clone https://github.com/anirudhuuu/springy.git
```

### From the command line

Go to your app's folder and put `springy run --` in front of your usual start command:

```bash
/path/to/springy/springy run -- mvn spring-boot:run
# or
/path/to/springy/springy run -- java -jar target/your-app.jar
```

The first run builds Springy (a few minutes). After that it starts in seconds.

### From IntelliJ, VS Code or Eclipse

```bash
/path/to/springy/springy start      # starts the Springy page in the background
/path/to/springy/springy env        # prints the options to add to your app
```

Copy the `-javaagent:... -Dotel...` line that `springy env` prints into your run configuration's **VM options** (VS Code: `vmArgs`), then start your app as usual.

### Then

Open **http://127.0.0.1:47318**, use your app (browser, curl, tests), and watch the requests appear. Stop Springy with `springy stop`.

## How it works

```
your app + Java agent  ──(traces)──▶  Springy on 127.0.0.1:47318  ──▶  the page you open
```

The agent watches HTTP requests, SQL, remote calls, Spring transactions and security filters, then sends them to a small server on your own machine. Nothing leaves your computer.

## Commands

| Command | What it does |
| --- | --- |
| `springy run -- <command>` | Start Springy if needed, then run your app with the agent |
| `springy start` / `stop` / `status` / `logs` | Run Springy in the background |
| `springy env` | Print the options to add to an IDE run configuration |
| `springy doctor` | Check Java, Maven, Node and the port |
| `springy build` | Rebuild Springy |

## Settings

Environment variables, set before `springy start`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `SPRINGY_PORT` | 47318 | Port for the page (loopback only) |
| `SPRINGY_RETENTION_MINUTES` | 60 | How long requests are kept in memory |
| `SPRINGY_DATA_DIR` | off | Folder to keep (already redacted) recordings across restarts |
| `SPRINGY_SECURITY_SPANS` | on | `false` (in your app's environment) stops recording the security filter chain |
| `SPRINGY_SERVICE_SPANS` | on | `false` stops recording `@Service` methods |

Delete everything Springy holds: `curl -X DELETE http://127.0.0.1:47318/api/data`

## Privacy and cost

- Listens on `127.0.0.1` only. Nothing is written to disk unless you set `SPRINGY_DATA_DIR`.
- SQL values, passwords, tokens, cookies, emails and card-like numbers are masked before anything is stored. The security view never records user names or credentials.
- If Springy is stopped or overloaded, your app keeps running. Telemetry is dropped, not queued without limit.
- Cost: the agent adds startup time and some per-request work. Springy has not yet measured this under sustained load, so do not use it for performance benchmarks. It is meant for development and test, not production.

## Supported

Tested: Spring Boot 3.5.7 and 4.2.0, Java 17 and 21 for the app (Java 26 also ran), Spring MVC, Spring Data JPA/Hibernate, H2 and Postgres, Spring Security 6 and 7 (servlet), `@Transactional`, Redis, Kafka, springdoc OpenAPI, macOS.

Not supported: Spring Boot 2.x, WebFlux/reactive apps, native images, method security and OAuth2 views, `TransactionTemplate`. Platforms: macOS is tested. The `springy` CLI is bash and should run on Linux or WSL2, but that is untested. Native Windows is untested and not supported.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `needs Java 21+` | Point `JAVA_HOME` at a JDK 21+. Your app can use another Java. |
| Port 47318 is taken | `SPRINGY_PORT=47400 springy start`, and use that port in the URL |
| Page says "No Spring app connected yet" | Wait for the app to finish starting, then send it a request |
| App shows as `unknown_service:java` | Set `spring.application.name` in your app |
| Nothing arrives | Check the app's startup log mentions `opentelemetry-javaagent`, then run `springy status` |
| Build fails | `springy doctor`, then `springy build` to see the error |
