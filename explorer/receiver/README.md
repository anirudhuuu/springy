# springy-receiver

A local OTLP/HTTP (protobuf) receiver. Java 21, no framework.

- **Ingest:** `POST /v1/traces`, `/v1/metrics`, `/v1/logs`, and `/v1/spring-metadata` (from our agent extension)
- **Bounded:** requests go into a fixed-size queue. When it's full, the request is answered 200 and counted as dropped, so the agent never retries or slows the app. The span store has a hard cap and removes the oldest whole traces first.
- **Redaction at ingest:** auth, cookie, token, secret and password attributes; query strings; SQL literals.
- **Local only:** binds to `127.0.0.1` by default. `/api/*` checks the `Host` header to block DNS rebinding.
- **Read API:** `GET /api/stats`, `/api/traces?limit=`, `/api/traces/{id}`, `/api/spring-metadata`; `DELETE /api/traces`

Settings (env): `SPRINGY_BIND`, `SPRINGY_PORT` (47318), `SPRINGY_QUEUE_CAPACITY` (256), `SPRINGY_MAX_SPANS` (50000), `SPRINGY_MAX_BODY_BYTES` (8 MiB), `SPRINGY_ALLOWED_HOSTS`, `SPRINGY_CAPTURE_DIR` (saves raw payloads as test fixtures).

```sh
mvn -q package && java -jar target/springy-receiver.jar
```
