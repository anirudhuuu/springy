package dev.springy.receiver;

import org.junit.jupiter.api.Test;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class GraphBuilderTest {
    static SpanRecord s(String trace, String id, String parent, String kind, String svc, Map<String, Object> attrs) {
        return new SpanRecord(trace, id, parent, "n", kind, 1_000, 2_000_000, "UNSET", null, svc, "", "x", attrs, List.of());
    }

    static final Map<String, Object> PING = Map.of("http.request.method", "GET", "http.route", "/api/ping", "http.response.status_code", 200);
    static final Map<String, Object> SQL = Map.of("db.system", "postgresql", "db.name", "catalog", "server.address", "postgres", "db.statement", "select 1");

    @SuppressWarnings("unchecked")
    static Set<String> ids(Map<String, Object> g, String key, java.util.function.Function<Object, String> f) {
        Set<String> out = new TreeSet<>();
        for (Object o : (List<Object>) g.get(key)) out.add(f.apply(o));
        return out;
    }

    static Set<String> nodeIds(Map<String, Object> g) { return ids(g, "nodes", o -> ((GraphBuilder.Node) o).id()); }
    static Set<String> edgeIds(Map<String, Object> g) { return ids(g, "edges", o -> ((GraphBuilder.Edge) o).from() + "->" + ((GraphBuilder.Edge) o).to()); }

    @Test void noDatabaseNodeUntilAQueryIsObserved() {
        List<List<SpanRecord>> traces = new ArrayList<>(List.of(List.of(s("t1", "a", null, "SERVER", "catalog", PING))));
        Map<String, Object> g = GraphBuilder.build(traces, Set.of("catalog"), 0, null);
        assertEquals(Set.of("clients", "service:catalog"), nodeIds(g));
        assertEquals(Set.of("clients->service:catalog"), edgeIds(g));

        traces.add(List.of(s("t2", "b", null, "SERVER", "catalog", PING), s("t2", "c", "b", "CLIENT", "catalog", SQL)));
        g = GraphBuilder.build(traces, Set.of("catalog"), 0, null);
        assertTrue(nodeIds(g).contains("db:postgresql:catalog@postgres"));
        assertTrue(edgeIds(g).contains("service:catalog->db:postgresql:catalog@postgres"));
    }

    @Test void connectedButIdleAppStillAppears() {
        Map<String, Object> g = GraphBuilder.build(List.of(), Set.of("idle-app"), 0, null);
        assertEquals(Set.of("service:idle-app"), nodeIds(g));
        assertTrue(edgeIds(g).isEmpty());
    }

    @Test void downstreamCallResolvesToTracedServiceOtherwiseExternal() {
        Map<String, Object> call = Map.of("http.request.method", "POST", "server.address", "payments", "server.port", 8080);
        Map<String, Object> ext = Map.of("http.request.method", "GET", "server.address", "api.stripe.example", "server.port", 443);
        List<List<SpanRecord>> traces = List.of(List.of(
                s("t", "1", null, "SERVER", "orders", PING),
                s("t", "2", "1", "CLIENT", "orders", call),
                s("t", "3", "2", "SERVER", "payments", PING),
                s("t", "4", "3", "CLIENT", "payments", ext)));
        Set<String> e = edgeIds(GraphBuilder.build(traces, Set.of(), 0, null));
        assertEquals(Set.of("clients->service:orders", "service:orders->service:payments",
                "service:payments->http:api.stripe.example:443"), e);
    }

    @Test void backgroundQueriesAreMarkedSeparately() {
        List<List<SpanRecord>> traces = List.of(List.of(s("t", "x", null, "CLIENT", "catalog", SQL)));
        GraphBuilder.Edge edge = (GraphBuilder.Edge) ((List<?>) GraphBuilder.build(traces, Set.of(), 0, null).get("edges")).get(0);
        assertEquals(1, edge.background());
        assertEquals(0, edge.fromRequests());
    }

    @Test void percentiles() {
        assertEquals(95.0, GraphBuilder.pct(new ArrayList<>(java.util.stream.DoubleStream.iterate(1, d -> d + 1).limit(100).boxed().toList()), 95));
    }

    @Test void failedCallsToAKnownHostGoToThatApp() {
        Map<String, Object> call = Map.of("http.request.method", "POST", "server.address", "orders", "server.port", 8080);
        List<List<SpanRecord>> traces = List.of(
                List.of(s("t1", "1", null, "SERVER", "gw", PING), s("t1", "2", "1", "CLIENT", "gw", call), s("t1", "3", "2", "SERVER", "orders", PING)),
                List.of(s("t2", "4", null, "SERVER", "gw", PING), s("t2", "5", "4", "CLIENT", "gw", call))); // orders was down
        Set<String> e = edgeIds(GraphBuilder.build(traces, Set.of(), 0, null));
        assertFalse(e.stream().anyMatch(x -> x.contains("http:orders")), e.toString());
        assertTrue(e.contains("service:gw->service:orders"));
    }

    @Test void kafkaConsumerSideIsDrawn() {
        Map<String, Object> msg = Map.of("messaging.system", "kafka", "messaging.destination.name", "orders.placed");
        List<List<SpanRecord>> traces = List.of(List.of(
                s("t", "1", null, "SERVER", "orders", PING), s("t", "2", "1", "PRODUCER", "orders", msg), s("t", "3", "2", "CONSUMER", "payments", msg)));
        Set<String> e = edgeIds(GraphBuilder.build(traces, Set.of(), 0, null));
        assertTrue(e.contains("service:orders->messaging:kafka:orders.placed"));
        assertTrue(e.contains("messaging:kafka:orders.placed->service:payments"));
    }

    @Test void databaseEdgeCarriesPoolUsage() {
        MetricStore ms = new MetricStore();
        var gauge = io.opentelemetry.proto.metrics.v1.Metric.newBuilder().setName("db.client.connections.usage")
                .setGauge(io.opentelemetry.proto.metrics.v1.Gauge.newBuilder().addDataPoints(
                        io.opentelemetry.proto.metrics.v1.NumberDataPoint.newBuilder().setTimeUnixNano(5).setAsInt(10)
                                .addAttributes(kv("pool.name", "postgres:5432/catalog")).addAttributes(kv("state", "used"))));
        var max = io.opentelemetry.proto.metrics.v1.Metric.newBuilder().setName("db.client.connections.max")
                .setGauge(io.opentelemetry.proto.metrics.v1.Gauge.newBuilder().addDataPoints(
                        io.opentelemetry.proto.metrics.v1.NumberDataPoint.newBuilder().setTimeUnixNano(5).setAsInt(10)
                                .addAttributes(kv("pool.name", "postgres:5432/catalog"))));
        ms.ingest(List.of(io.opentelemetry.proto.metrics.v1.ResourceMetrics.newBuilder()
                .setResource(io.opentelemetry.proto.resource.v1.Resource.newBuilder().addAttributes(kv("service.name", "catalog")))
                .addScopeMetrics(io.opentelemetry.proto.metrics.v1.ScopeMetrics.newBuilder().addMetrics(gauge).addMetrics(max)).build()));
        List<List<SpanRecord>> traces = List.of(List.of(s("t", "1", null, "SERVER", "catalog", PING), s("t", "2", "1", "CLIENT", "catalog", SQL)));
        GraphBuilder.Edge db = ((List<?>) GraphBuilder.build(traces, Set.of(), 0, null, ms).get("edges")).stream()
                .map(o -> (GraphBuilder.Edge) o).filter(e -> e.to().startsWith("db:")).findFirst().orElseThrow();
        assertNotNull(db.pool());
        assertEquals(10.0, db.pool().get("used"));
        assertEquals(10.0, db.pool().get("max"));
    }

    static io.opentelemetry.proto.common.v1.KeyValue kv(String k, String v) {
        return io.opentelemetry.proto.common.v1.KeyValue.newBuilder().setKey(k)
                .setValue(io.opentelemetry.proto.common.v1.AnyValue.newBuilder().setStringValue(v)).build();
    }
}
