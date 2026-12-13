package dev.springy.receiver;

import java.util.*;

/**
 * Builds the architecture graph purely from observed spans (never from config).
 * Something that was never called is simply absent: unobserved is not broken.
 */
public final class GraphBuilder {

    public record Node(String id, String type, String label, String system, Map<String, Object> stats) {}

    public record Edge(String from, String to, String type, long count, long errors, long fromRequests,
                       long background, double p50Ms, double p95Ms, double ratePerMin, List<Map<String, Object>> top,
                       Map<String, Object> pool) {}

    private static final class Acc {
        final List<Double> durations = new ArrayList<>();
        long errors, fromRequests, background;
        final Map<String, List<Double>> byOperation = new HashMap<>();
    }

    /**
     * @param traces     stored traces (any order)
     * @param knownApps  apps that sent Spring metadata (connected even if idle)
     * @param sinceNanos ignore spans that started before this (0 = all)
     * @param onlyApp    restrict to edges touching this app (null = all)
     */
    public static Map<String, Object> build(Collection<List<SpanRecord>> traces, Set<String> knownApps,
                                            long sinceNanos, String onlyApp) {
        return build(traces, knownApps, sinceNanos, onlyApp, null);
    }

    /** @param metrics optional: annotates database edges with connection-pool usage */
    public static Map<String, Object> build(Collection<List<SpanRecord>> traces, Set<String> knownApps,
                                            long sinceNanos, String onlyApp, MetricStore metrics) {
        Map<String, Node> nodes = new LinkedHashMap<>();
        Map<String, Acc> edges = new LinkedHashMap<>();
        Map<String, Acc> serviceIn = new HashMap<>();
        Map<String, Map<String, Integer>> routeCounts = new HashMap<>();
        long minStart = Long.MAX_VALUE, maxEnd = Long.MIN_VALUE;

        for (String app : knownApps) nodes.put("service:" + app, service(app));

        // Learn host:port -> traced app from calls that did reach a traced server, so calls to the
        // same host that failed before reaching it (app down, starting) are still drawn to that app.
        Map<String, String> hostToService = new HashMap<>();
        for (List<SpanRecord> trace : traces) {
            Map<String, SpanRecord> serverChild = new HashMap<>();
            for (SpanRecord s : trace) if ("SERVER".equals(s.kind()) && s.parentSpanId() != null) serverChild.put(s.parentSpanId(), s);
            for (SpanRecord s : trace) {
                SpanRecord srv = serverChild.get(s.spanId());
                if ("CLIENT".equals(s.kind()) && srv != null) hostToService.put(hostPort(s.attributes()), srv.serviceName());
            }
        }

        for (List<SpanRecord> trace : traces) {
            Map<String, SpanRecord> byId = new HashMap<>();
            for (SpanRecord s : trace) byId.put(s.spanId(), s);
            Map<String, SpanRecord> serverChildOf = new HashMap<>();
            for (SpanRecord s : trace) {
                if ("SERVER".equals(s.kind()) && s.parentSpanId() != null) serverChildOf.put(s.parentSpanId(), s);
            }
            boolean inRequest = trace.stream().anyMatch(s -> "SERVER".equals(s.kind()));

            for (SpanRecord s : trace) {
                if (s.startNanos() < sinceNanos) continue;
                minStart = Math.min(minStart, s.startNanos());
                maxEnd = Math.max(maxEnd, s.endNanos());
                String svc = "service:" + s.serviceName();
                Map<String, Object> a = s.attributes();
                boolean error = "ERROR".equals(s.statusCode());

                if ("SERVER".equals(s.kind())) {
                    nodes.putIfAbsent(svc, service(s.serviceName()));
                    Acc in = serviceIn.computeIfAbsent(svc, k -> new Acc());
                    routeCounts.computeIfAbsent(svc, k -> new TreeMap<>()).merge(route(s), 1, Integer::sum);
                    in.durations.add(s.durationMillis());
                    Object status = a.get("http.response.status_code");
                    if (error || (status instanceof Number n && n.intValue() >= 500)) in.errors++;
                    SpanRecord parent = s.parentSpanId() == null ? null : byId.get(s.parentSpanId());
                    if (parent == null) { // no traced caller: an external client
                        nodes.putIfAbsent("clients", new Node("clients", "clients", "Clients", null, new LinkedHashMap<>()));
                        add(edges, "clients", svc, "http", s, error, true, route(s));
                    }
                    continue;
                }
                if ("CONSUMER".equals(s.kind()) && s.attributes().get("messaging.system") != null) {
                    String dest = String.valueOf(first(a, "messaging.destination.name", "messaging.destination"));
                    String id = "messaging:" + a.get("messaging.system") + ":" + dest;
                    nodes.putIfAbsent(svc, service(s.serviceName()));
                    nodes.putIfAbsent(id, new Node(id, "messaging", a.get("messaging.system") + " · " + dest, String.valueOf(a.get("messaging.system")), new LinkedHashMap<>()));
                    add(edges, id, svc, "messaging", s, error, true, s.name());
                    continue;
                }
                if (!"CLIENT".equals(s.kind()) && !"PRODUCER".equals(s.kind())) continue;

                Object dbSystem = first(a, "db.system", "db.system.name");
                Object msgSystem = a.get("messaging.system");
                if (dbSystem != null) {
                    String db = String.valueOf(first(a, "db.name", "db.namespace", "server.address"));
                    String host = String.valueOf(first(a, "server.address", "net.peer.name"));
                    String id = "db:" + dbSystem + ":" + db + "@" + host;
                    nodes.putIfAbsent(svc, service(s.serviceName()));
                    nodes.putIfAbsent(id, new Node(id, "database", dbLabel(dbSystem.toString(), db), dbSystem.toString(), new LinkedHashMap<>()));
                    Object sql = first(a, "db.query.text", "db.statement");
                    String op = sql == null || sql.toString().isBlank() ? "(connection)" : sql.toString();
                    add(edges, svc, id, "database", s, error, inRequest, op);
                } else if (msgSystem != null) {
                    String dest = String.valueOf(first(a, "messaging.destination.name", "messaging.destination"));
                    String id = "messaging:" + msgSystem + ":" + dest;
                    nodes.putIfAbsent(svc, service(s.serviceName()));
                    nodes.putIfAbsent(id, new Node(id, "messaging", msgSystem + " · " + dest, msgSystem.toString(), new LinkedHashMap<>()));
                    add(edges, svc, id, "messaging", s, error, inRequest, s.name());
                } else if (first(a, "http.request.method", "http.method") != null) {
                    SpanRecord server = serverChildOf.get(s.spanId());
                    String known = hostToService.get(hostPort(a));
                    String to;
                    if (server != null || known != null) { // the callee is a traced app
                        String callee = server != null ? server.serviceName() : known;
                        to = "service:" + callee;
                        nodes.putIfAbsent(to, service(callee));
                    } else {
                        String host = String.valueOf(first(a, "server.address", "net.peer.name"));
                        Object port = first(a, "server.port", "net.peer.port");
                        to = "http:" + host + (port == null ? "" : ":" + port);
                        nodes.putIfAbsent(to, new Node(to, "external-http", host + (port == null ? "" : ":" + port), "http", new LinkedHashMap<>()));
                    }
                    nodes.putIfAbsent(svc, service(s.serviceName()));
                    Object m = first(a, "http.request.method", "http.method");
                    Object path = first(a, "url.template", "http.route", "url.path");
                    add(edges, svc, to, "http", s, error, inRequest, m + (path == null ? "" : " " + path));
                }
            }
        }

        double windowMin = minStart == Long.MAX_VALUE ? 0 : Math.max((maxEnd - minStart) / 60e9, 1.0 / 60);
        List<Edge> edgeList = new ArrayList<>();
        for (Map.Entry<String, Acc> e : edges.entrySet()) {
            String[] k = e.getKey().split("\u0000");
            Acc acc = e.getValue();
            List<Map<String, Object>> top = new ArrayList<>();
            acc.byOperation.entrySet().stream()
                    .sorted((x, y) -> Double.compare(sum(y.getValue()), sum(x.getValue())))
                    .limit(10)
                    .forEach(op -> {
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("operation", op.getKey());
                        m.put("count", op.getValue().size());
                        m.put("p95Ms", pct(op.getValue(), 95));
                        m.put("totalMs", sum(op.getValue()));
                        top.add(m);
                    });
            edgeList.add(new Edge(k[0], k[1], k[2], acc.durations.size(), acc.errors, acc.fromRequests, acc.background,
                    pct(acc.durations, 50), pct(acc.durations, 95),
                    windowMin == 0 ? 0 : acc.durations.size() / windowMin, top,
                    "database".equals(k[2]) && metrics != null ? pool(metrics, k[0], k[1], sinceNanos) : null));
        }
        for (Map.Entry<String, Acc> e : serviceIn.entrySet()) {
            Node n = nodes.get(e.getKey());
            n.stats().put("requests", e.getValue().durations.size());
            n.stats().put("errors", e.getValue().errors);
            n.stats().put("p95Ms", pct(e.getValue().durations, 95));
            n.stats().put("ratePerMin", windowMin == 0 ? 0 : e.getValue().durations.size() / windowMin);
            n.stats().put("routes", routeCounts.getOrDefault(e.getKey(), Map.of()));
        }

        if (onlyApp != null && !onlyApp.isBlank()) {
            String keep = "service:" + onlyApp;
            edgeList.removeIf(ed -> !ed.from().equals(keep) && !ed.to().equals(keep));
            Set<String> used = new HashSet<>(Set.of(keep));
            edgeList.forEach(ed -> { used.add(ed.from()); used.add(ed.to()); });
            nodes.keySet().retainAll(used);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("nodes", new ArrayList<>(nodes.values()));
        out.put("edges", edgeList);
        out.put("windowMinutes", windowMin);
        return out;
    }

    private static void add(Map<String, Acc> edges, String from, String to, String type, SpanRecord s,
                            boolean error, boolean fromRequest, String op) {
        Acc acc = edges.computeIfAbsent(from + "\u0000" + to + "\u0000" + type, k -> new Acc());
        acc.durations.add(s.durationMillis());
        if (error) acc.errors++;
        if (fromRequest) acc.fromRequests++; else acc.background++;
        acc.byOperation.computeIfAbsent(op, k -> new ArrayList<>()).add(s.durationMillis());
    }

    /**
     * Hikari reports pool.name like "postgres:5432/orders": match it to the edge's db host and name.
     * Returns latest and peak used / max / pending over the window, or null if no pool metrics.
     */
    static Map<String, Object> pool(MetricStore metrics, String fromId, String dbId, long sinceNanos) {
        String service = fromId.substring("service:".length());
        String rest = dbId.substring(dbId.indexOf(':', 3) + 1);           // "<db>@<host>"
        String db = rest.substring(0, rest.lastIndexOf('@')), host = rest.substring(rest.lastIndexOf('@') + 1);
        Map<String, Object> out = null;
        for (Map<String, Object> m : metrics.query(service, "db.client.connection", sinceNanos)) {
            @SuppressWarnings("unchecked") Map<String, String> a = (Map<String, String>) m.get("attributes");
            String pool = a.getOrDefault("pool.name", a.getOrDefault("db.client.connection.pool.name", ""));
            if (!(pool.startsWith(host + ":") || pool.startsWith(host + "/")) || !pool.endsWith("/" + db)) continue;
            if (out == null) { out = new LinkedHashMap<>(); out.put("name", pool); }
            String name = (String) m.get("name"), state = a.getOrDefault("state", a.get("db.client.connection.state"));
            String key = switch (name) {
                case "db.client.connections.max", "db.client.connection.max" -> "max";
                case "db.client.connections.pending_requests", "db.client.connection.pending_requests" -> "pending";
                case "db.client.connections.usage", "db.client.connection.count" -> "used".equals(state) ? "used" : null;
                case "db.client.connections.timeouts", "db.client.connection.timeouts" -> "timeouts";
                default -> null;
            };
            if (key == null) continue;
            out.put(key, m.get("latest"));
            out.put(key + "Peak", m.get("max"));
        }
        return out;
    }

    private static String hostPort(Map<String, Object> a) {
        return first(a, "server.address", "net.peer.name") + ":" + first(a, "server.port", "net.peer.port");
    }

    private static Node service(String name) {
        return new Node("service:" + name, "service", name, null, new LinkedHashMap<>());
    }

    private static String dbLabel(String system, String db) {
        String pretty = switch (system) {
            case "postgresql" -> "PostgreSQL";
            case "mysql" -> "MySQL";
            case "redis" -> "Redis";
            case "h2" -> "H2";
            case "mongodb" -> "MongoDB";
            default -> system;
        };
        if ("redis".equals(system) || "null".equals(db) || db.matches("\\d+")) return pretty; // Redis db index is noise
        return pretty + " · " + db;
    }

    private static String route(SpanRecord s) {
        Object m = s.attributes().get("http.request.method");
        Object r = first(s.attributes(), "http.route", "url.path");
        return (m == null ? "" : m + " ") + (r == null ? s.name() : r);
    }

    private static Object first(Map<String, Object> a, String... keys) {
        for (String k : keys) {
            Object v = a.get(k);
            if (v != null) return v;
        }
        return null;
    }

    private static double sum(List<Double> v) {
        double t = 0;
        for (double d : v) t += d;
        return t;
    }

    static double pct(List<Double> v, int p) {
        if (v.isEmpty()) return 0;
        List<Double> s = new ArrayList<>(v);
        Collections.sort(s);
        int i = (int) Math.ceil(p / 100.0 * s.size()) - 1;
        return s.get(Math.max(0, Math.min(i, s.size() - 1)));
    }
}
