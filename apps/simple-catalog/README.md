# App A: simple-catalog

A plain Spring Boot 3 / Java 21 CRUD app (Spring MVC, JPA, Postgres). It has no explorer code. It's the first test subject.

## Run

```sh
docker compose up -d --build
./scripts/gate0.sh
```

## Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/items` | `{"name":"Book","price":12.5}` returns 201 |
| GET | `/api/items` | list |
| GET | `/api/items/{id}` | 404 if missing |
| DELETE | `/api/items/{id}` | 204 / 404 |
| GET | `/api/items/slow-count?seconds=0.15` | seeded slow SQL (`pg_sleep`) for Gate 3 |
| GET | `/api/ping` | no database access (Gate 4) |

## Run without Docker for the app

Start only Postgres (`docker compose up -d postgres`), then run `mvn spring-boot:run` on JDK 17 or 21.

## Attaching the explorer (later)

The agent attaches through `JAVA_TOOL_OPTIONS=-javaagent:...`, with no code change. See `explorer/agent-notes`.

## With the explorer attached (Gates 1, 1.5, 2)

```sh
../../explorer/agent-notes/fetch-agent.sh                # pinned agent 2.34.0, sha1-checked
(cd ../../explorer/agent-extension && mvn -q package)    # Spring metadata extension
(cd ../../explorer/receiver && mvn -q package)           # local receiver
docker compose -f compose.yaml -f compose.otel.yaml up -d --build
./scripts/gate1.sh && ./scripts/gate1_5.sh && ./scripts/gate2.sh
```

The receiver listens on http://127.0.0.1:47318 (`/api/stats`, `/api/traces`, `/api/spring-metadata`).
