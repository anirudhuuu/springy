# App B: medium-shop

Two plain Spring Boot 3.5 / Java 21 apps with no explorer code:

- **shop-api** (`:8090`): Spring Security (HTTP Basic, user `alice` / `wonderland`), JPA on Postgres, a Redis cache (`@Cacheable`), `RestClient` calls to inventory, a `@Transactional` order that rolls back when inventory refuses, and an `@Async` audit write.
- **inventory** (`:8091`): the downstream stock service. `POST /api/reserve` returns 409 when stock is short. `INVENTORY_DELAY_MS` adds latency.

| Call | Shows |
| --- | --- |
| `GET /api/products` (public) | plain SQL |
| `GET /api/products/{id}` without login | 401 |
| `GET /api/products/{id}` twice, logged in | cache miss (Redis GET, SQL, SET), then hit (GET only) |
| `POST /api/orders {"sku":"BOOK-1","quantity":1}` | downstream call to inventory, commit, async audit |
| `POST /api/orders {"sku":"MUG-1","quantity":999}` | 409, transaction rolled back |

```sh
docker compose -f ../../explorer/compose.yaml up -d --build      # explorer (once)
docker compose -f compose.yaml -f compose.otel.yaml up -d --build
./scripts/gate5.sh
```
