# App C: large-orders

A small distributed system for the PRD's failure scenarios. Three plain Spring Boot 3.5 / Java 21 apps with no explorer code:

- **api-gateway** (`:8100`): needs `X-API-Key: demo-key` (otherwise 401) and forwards `/api/orders/**`.
- **order-service** (`:8101`): Postgres with lazy order lines (N+1 on list), a Hikari pool of 10 with a 2 s timeout, `RestClient` calls to payment, and a Kafka `orders.placed` event.
- **payment-service** (`:8102`): `POST /admin/chaos {"delayMs":400,"fail":false}` injects faults at runtime. It consumes `orders.placed`, and a customer named `poison` makes the consumer fail.

```sh
docker compose -f ../../explorer/compose.yaml up -d --build      # explorer (once)
docker compose -f compose.yaml -f compose.otel.yaml up -d --build
./scripts/gate6.sh
```
