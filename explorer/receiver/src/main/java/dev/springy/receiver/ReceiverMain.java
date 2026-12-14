package dev.springy.receiver;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.logging.Logger;

/**
 * Local telemetry receiver.
 * <ul>
 *   <li>OTLP/HTTP protobuf: POST /v1/traces, /v1/metrics, /v1/logs</li>
 *   <li>Spring metadata from our agent extension: POST /v1/spring-metadata</li>
 *   <li>Read API for the UI: GET /api/stats, /api/traces, /api/traces/{id}, /api/spring-metadata; DELETE /api/traces</li>
 *   <li>DELETE /api/data wipes everything held: traces, metrics, Spring metadata</li>
 *   <li>POST /api/send: the UI's "Try it" request, sent to an app on this machine (see {@link Sender})</li>
 * </ul>
 * Ingest never blocks: requests go into a bounded queue; when it is full the request is dropped and counted.
 */
public final class ReceiverMain {
    private static final Logger log = Logger.getLogger("springy.receiver");
    static final ObjectMapper JSON = new ObjectMapper().disable(SerializationFeature.FAIL_ON_EMPTY_BEANS);

    private final Config config;
    private final Stats stats = new Stats();
    private final BlockingQueue<Envelope> queue;
    private final SpanStore store;
    private final Processor processor;
    private final AtomicLong captureSeq = new AtomicLong();
    private HttpServer server;
    private Journal journal;
    // Traces Springy itself caused (spec fetches from the API client), so the request list can hide them.
    private final Set<String> internalTraces = Collections.synchronizedSet(Collections.newSetFromMap(
            new LinkedHashMap<String, Boolean>() {
                @Override protected boolean removeEldestEntry(Map.Entry<String, Boolean> e) { return size() > 1000; }
            }));
    // Separate from the HTTP server's threads so a slow app can never hold up telemetry ingest.
    private final java.util.concurrent.ThreadPoolExecutor sendPool = new java.util.concurrent.ThreadPoolExecutor(
            0, 4, 30, java.util.concurrent.TimeUnit.SECONDS, new java.util.concurrent.SynchronousQueue<>(), r -> {
                Thread t = new Thread(r, "springy-send");
                t.setDaemon(true);
                return t;
            });

    public ReceiverMain(Config config) {
        this.config = config;
        this.queue = new ArrayBlockingQueue<>(config.queueCapacity());
        this.store = new SpanStore(config.maxSpans(), stats);
        this.processor = new Processor(queue, store, stats, config.debugWorkerDelayMs());
    }

    public static void main(String[] args) throws IOException {
        new ReceiverMain(Config.fromEnvironment()).start();
    }

    public void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(config.bindHost(), config.port()), 128);
        server.setExecutor(Executors.newFixedThreadPool(4, r -> {
            Thread t = new Thread(r, "springy-http");
            t.setDaemon(true);
            return t;
        }));
        server.createContext("/v1/", this::ingest);
        server.createContext("/api/send", this::send);
        server.createContext("/api/", this::api);
        server.createContext("/", this::ui);
        if (config.dataDir() != null) {
            long t0 = System.nanoTime();
            journal = new Journal(Path.of(config.dataDir()), 16L << 20, config.maxDiskMb() << 20);
            if (!config.demo()) journal.expireOlderThan(System.currentTimeMillis() - config.retentionMinutes() * 60_000L);
            int lines = journal.replay(processor, stats);
            if (config.retentionMinutes() > 0) expireOld();
            log.info(String.format("restored %d records (%d traces) from %s in %d ms", lines, store.traceCount(),
                    config.dataDir(), (System.nanoTime() - t0) / 1_000_000));
            // A demo only reads its recording: nothing is written back to it.
            if (!config.demo()) processor.journal = journal;
        }
        Thread worker = new Thread(processor, "springy-processor");
        worker.setDaemon(true);
        worker.start();
        if (config.retentionMinutes() > 0) {
            Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "springy-retention");
                t.setDaemon(true);
                return t;
            }).scheduleAtFixedRate(this::expireOld, 30, 30, java.util.concurrent.TimeUnit.SECONDS);
        }
        if (journal != null && !config.demo()) {
            Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "springy-journal-flush");
                t.setDaemon(true);
                return t;
            }).scheduleAtFixedRate(journal::flush, 1, 1, java.util.concurrent.TimeUnit.SECONDS);
        }
        if (config.captureDir() != null) {
            log.warning("SPRINGY_CAPTURE_DIR is set: raw, UNREDACTED telemetry is being written to " + config.captureDir());
        }
        server.start();
        log.info("springy receiver listening on " + config.bindHost() + ":" + config.port()
                + " (queue " + config.queueCapacity() + ", max spans " + config.maxSpans() + ")");
    }

    void expireOld() {
        long cutoff = (System.currentTimeMillis() - config.retentionMinutes() * 60_000L) * 1_000_000L;
        stats.spansExpired.addAndGet(store.expireOlderThan(cutoff));
        processor.jvmEvents.expireOlderThan(cutoff / 1_000_000L);
        if (journal != null) {
            try { journal.expireOlderThan(cutoff / 1_000_000L); } catch (IOException e) { log.fine("journal expiry: " + e); }
        }
    }

    public void stop() {
        if (server != null) server.stop(0);
        if (journal != null) { try { journal.close(); } catch (IOException ignored) { } }
    }

    public int port() { return server.getAddress().getPort(); }

    // ---------------------------------------------------------------- ingest

    private void ingest(HttpExchange ex) throws IOException {
        try (ex) {
            if (config.demo()) { send(ex, 403, "text/plain", "read-only demo: nothing is recorded here"); return; }
            if (!"POST".equals(ex.getRequestMethod())) { send(ex, 405, "text/plain", "POST only"); return; }
            Envelope.Signal signal = switch (ex.getRequestURI().getPath()) {
                case "/v1/traces" -> Envelope.Signal.TRACES;
                case "/v1/metrics" -> Envelope.Signal.METRICS;
                case "/v1/logs" -> Envelope.Signal.LOGS;
                case "/v1/spring-metadata" -> Envelope.Signal.SPRING_METADATA;
                case "/v1/jvm-events" -> Envelope.Signal.JVM_EVENTS;
                default -> null;
            };
            if (signal == null) { send(ex, 404, "text/plain", "unknown signal"); return; }

            String type = Optional.ofNullable(ex.getRequestHeaders().getFirst("Content-Type")).orElse("");
            boolean wantJson = signal == Envelope.Signal.SPRING_METADATA || signal == Envelope.Signal.JVM_EVENTS;
            if (wantJson ? !type.startsWith("application/json") : !type.startsWith("application/x-protobuf")) {
                stats.requestsRejectedBadType.incrementAndGet();
                send(ex, 415, "text/plain", wantJson ? "application/json required" : "application/x-protobuf required");
                return;
            }

            byte[] body = readBounded(ex.getRequestBody(), config.maxBodyBytes());
            if (body == null) {
                stats.requestsRejectedTooLarge.incrementAndGet();
                send(ex, 413, "text/plain", "body too large");
                return;
            }
            capture(signal, body);

            // Drop-and-count when full. We answer 200 so the agent does not retry and amplify load:
            // losing some telemetry is acceptable, slowing the app is not.
            if (queue.offer(new Envelope(signal, body, System.nanoTime()))) {
                stats.requestsAccepted.incrementAndGet();
            } else {
                stats.requestsDroppedQueueFull.incrementAndGet();
            }
            byte[] empty = new byte[0]; // empty Export*ServiceResponse = full success
            ex.getResponseHeaders().set("Content-Type", wantJson ? "application/json" : "application/x-protobuf");
            ex.sendResponseHeaders(200, wantJson ? 2 : -1);
            if (wantJson) ex.getResponseBody().write("{}".getBytes(StandardCharsets.UTF_8));
        }
    }

    private static byte[] readBounded(InputStream in, int max) throws IOException {
        byte[] data = in.readNBytes(max + 1);
        return data.length > max ? null : data;
    }

    private void capture(Envelope.Signal signal, byte[] body) {
        if (config.captureDir() == null) return;
        try {
            Path dir = Path.of(config.captureDir());
            Files.createDirectories(dir);
            String ext = signal == Envelope.Signal.SPRING_METADATA || signal == Envelope.Signal.JVM_EVENTS ? "json" : "pb";
            Files.write(dir.resolve(String.format("%05d-%s.%s", captureSeq.incrementAndGet(),
                    signal.name().toLowerCase(), ext)), body);
        } catch (IOException e) {
            log.fine("capture failed: " + e);
        }
    }

    // ---------------------------------------------------------------- read API

    private void api(HttpExchange ex) throws IOException {
        try (ex) {
            if (!hostAllowed(ex)) { send(ex, 403, "text/plain", "host not allowed"); return; }
            String path = ex.getRequestURI().getPath();
            String method = ex.getRequestMethod();
            Map<String, String> q = query(ex.getRequestURI().getRawQuery());

            if (path.equals("/api/stats") && method.equals("GET")) {
                sendJson(ex, 200, statsJson());
            } else if (path.equals("/api/traces") && method.equals("GET")) {
                int limit = Math.min(Integer.parseInt(q.getOrDefault("limit", "100")), 1000);
                List<Map<String, Object>> out = new ArrayList<>();
                for (List<SpanRecord> t : store.recent(limit)) {
                    Map<String, Object> m = TraceView.summary(t);
                    if (internalTraces.contains(m.get("traceId"))) m.put("internal", true);
                    out.add(m);
                }
                sendJson(ex, 200, out);
            } else if ((path.equals("/api/traces") || path.equals("/api/data")) && method.equals("DELETE") && config.demo()) {
                send(ex, 403, "text/plain", "read-only demo: the recording is kept as it was published");
            } else if (path.equals("/api/traces") && method.equals("DELETE")) {
                store.clear();
                if (journal != null) { // traces must not come back after a restart; keep metadata
                    journal.clear();
                    processor.springMetadata.forEach((app, doc) -> journal.meta(app, doc));
                }
                sendJson(ex, 200, Map.of("cleared", true));
            } else if (path.equals("/api/data") && method.equals("DELETE")) {
                store.clear();
                processor.metrics.clear();
                processor.springMetadata.clear();
                processor.jvmEvents.clear();
                if (journal != null) journal.clear();
                sendJson(ex, 200, Map.of("cleared", List.of("traces", "metrics", "springMetadata", "jvmEvents", "journal")));
            } else if (path.startsWith("/api/traces/") && method.equals("GET")) {
                List<SpanRecord> t = store.trace(path.substring("/api/traces/".length()));
                if (t == null) send(ex, 404, "text/plain", "no such trace");
                else sendJson(ex, 200, TraceView.detail(t, processor.jvmEvents));
            } else if (path.equals("/api/graph") && method.equals("GET")) {
                long sinceMin = Long.parseLong(q.getOrDefault("sinceMinutes", "0"));
                long since = sinceMin <= 0 ? 0 : System.currentTimeMillis() * 1_000_000L - sinceMin * 60_000_000_000L;
                sendJson(ex, 200, GraphBuilder.build(store.all(), processor.springMetadata.keySet(), since, q.get("app"), processor.metrics));
            } else if (path.equals("/api/metrics/names") && method.equals("GET")) {
                sendJson(ex, 200, processor.metrics.names(q.get("service")));
            } else if (path.equals("/api/metrics") && method.equals("GET")) {
                long sinceMin = Long.parseLong(q.getOrDefault("sinceMinutes", "5"));
                long since = sinceMin <= 0 ? 0 : System.currentTimeMillis() * 1_000_000L - sinceMin * 60_000_000_000L;
                sendJson(ex, 200, processor.metrics.query(q.get("service"), q.get("prefix"), since));
            } else if (path.equals("/api/jvm-events") && method.equals("GET")) {
                long sinceMin = Long.parseLong(q.getOrDefault("sinceMinutes", "5"));
                long since = sinceMin <= 0 ? 0 : System.currentTimeMillis() - sinceMin * 60_000L;
                sendJson(ex, 200, processor.jvmEvents.query(q.get("service"), since));
            } else if (path.equals("/api/spring-metadata") && method.equals("GET")) {
                sendJson(ex, 200, processor.springMetadata);
            } else {
                send(ex, 404, "text/plain", "not found");
            }
        }
    }

    // ---------------------------------------------------------------- try-it proxy

    private void send(HttpExchange ex) throws IOException {
        try {
            if (config.demo()) { send(ex, 404, "text/plain", "not available in the read-only demo"); ex.close(); return; }
            if (!hostAllowed(ex)) { send(ex, 403, "text/plain", "host not allowed"); ex.close(); return; }
            if (!"POST".equals(ex.getRequestMethod())) { send(ex, 405, "text/plain", "POST only"); ex.close(); return; }
            // A JSON body forces a CORS preflight, and a browser page on another origin never passes it.
            String type = Optional.ofNullable(ex.getRequestHeaders().getFirst("Content-Type")).orElse("");
            if (!type.startsWith("application/json") || !originAllowed(ex)) {
                send(ex, 403, "text/plain", "forbidden"); ex.close(); return;
            }
            byte[] body = readBounded(ex.getRequestBody(), 2 << 20);
            if (body == null) { send(ex, 413, "text/plain", "request too large"); ex.close(); return; }
            com.fasterxml.jackson.databind.JsonNode req;
            try { req = JSON.readTree(body); } catch (IOException e) { send(ex, 400, "text/plain", "invalid JSON"); ex.close(); return; }
            try {
                sendPool.execute(() -> {
                    try {
                        try {
                            Map<String, Object> result = Sender.send(req);
                            if (req.path("internal").asBoolean(false) && result.get("traceId") != null) internalTraces.add((String) result.get("traceId"));
                            sendJson(ex, 200, result);
                        }
                        catch (Sender.Refused r) { sendJson(ex, 400, Map.of("error", r.getMessage())); }
                    } catch (Exception e) {
                        log.fine("send failed: " + e);
                    } finally {
                        ex.close();
                    }
                });
            } catch (java.util.concurrent.RejectedExecutionException e) {
                send(ex, 429, "text/plain", "too many requests in flight"); ex.close();
            }
        } catch (IOException | RuntimeException e) {
            ex.close();
            throw e;
        }
    }

    // ---------------------------------------------------------------- static UI

    private static final Map<String, String> TYPES = Map.of(
            "html", "text/html; charset=utf-8", "js", "text/javascript", "css", "text/css",
            "svg", "image/svg+xml", "json", "application/json", "png", "image/png", "ico", "image/x-icon",
            "woff2", "font/woff2", "woff", "font/woff", "wav", "audio/wav");

    private void ui(HttpExchange ex) throws IOException {
        try (ex) {
            if (!hostAllowed(ex)) { send(ex, 403, "text/plain", "host not allowed"); return; }
            if (config.uiDir() == null) {
                send(ex, 200, "text/plain", "springy receiver is running. UI not configured (set SPRINGY_UI_DIR).");
                return;
            }
            if (!"GET".equals(ex.getRequestMethod())) { send(ex, 405, "text/plain", "GET only"); return; }
            Path root = Path.of(config.uiDir()).toAbsolutePath().normalize();
            String rel = ex.getRequestURI().getPath().replaceFirst("^/+", "");
            Path file = root.resolve(rel.isEmpty() ? "index.html" : rel).normalize();
            if (!file.startsWith(root)) { send(ex, 404, "text/plain", "not found"); return; }
            if (!Files.isRegularFile(file)) file = root.resolve("index.html"); // SPA fallback
            if (!Files.isRegularFile(file)) { send(ex, 404, "text/plain", "UI not built"); return; }
            String name = file.getFileName().toString();
            String type = TYPES.getOrDefault(name.substring(name.lastIndexOf('.') + 1), "application/octet-stream");
            byte[] b = Files.readAllBytes(file);
            ex.getResponseHeaders().set("Content-Type", type);
            ex.getResponseHeaders().set("Cache-Control", name.equals("index.html") ? "no-cache" : "max-age=31536000, immutable");
            ex.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(b); }
        }
    }

    /** DNS-rebinding guard: a web page in the user's browser must not be able to read local telemetry. */
    private boolean hostAllowed(HttpExchange ex) {
        if (config.demo()) return true; // a public read-only demo: there is no local telemetry to protect
        String host = Optional.ofNullable(ex.getRequestHeaders().getFirst("Host")).orElse("").toLowerCase();
        int colon = host.lastIndexOf(':');
        if (colon > 0 && !host.endsWith("]")) host = host.substring(0, colon);
        return config.allowedHosts().contains(host);
    }

    /** A browser sends Origin on cross-site POSTs; only our own UI (a loopback host) may call the proxy. */
    private boolean originAllowed(HttpExchange ex) {
        String origin = ex.getRequestHeaders().getFirst("Origin");
        if (origin == null) return true; // curl and scripts send none; a cross-site page always does
        try { return config.allowedHosts().contains(String.valueOf(URI.create(origin).getHost()).toLowerCase()); }
        catch (IllegalArgumentException e) { return false; }
    }

    Map<String, Object> statsJson() {
        Runtime rt = Runtime.getRuntime();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("retentionMinutes", config.retentionMinutes());
        m.put("captureEnabled", config.captureDir() != null);
        m.put("spansExpired", stats.spansExpired.get());
        m.put("gcEvents", stats.gcEvents.get());
        m.put("persistence", config.dataDir() == null ? "off" : config.dataDir());
        m.put("demo", config.demo());
        m.put("journalLinesRestored", stats.journalLinesRestored.get());
        try { m.put("journalDiskBytes", journal == null ? 0 : journal.diskBytes()); } catch (IOException e) { m.put("journalDiskBytes", -1); }
        m.put("requestsAccepted", stats.requestsAccepted.get());
        m.put("requestsDroppedQueueFull", stats.requestsDroppedQueueFull.get());
        m.put("requestsRejectedTooLarge", stats.requestsRejectedTooLarge.get());
        m.put("requestsRejectedBadType", stats.requestsRejectedBadType.get());
        m.put("requestsFailedParse", stats.requestsFailedParse.get());
        m.put("queueDepth", queue.size());
        m.put("queueCapacity", config.queueCapacity());
        m.put("spansReceived", stats.spansReceived.get());
        m.put("spansSelfFiltered", stats.spansSelfFiltered.get());
        m.put("spansStored", store.spanCount());
        m.put("spansEvicted", stats.spansEvicted.get());
        m.put("maxSpans", config.maxSpans());
        m.put("tracesStored", store.traceCount());
        m.put("attributesRedacted", stats.attributesRedacted.get());
        m.put("metricBatches", stats.metricBatches.get());
        m.put("metricSeries", processor.metrics.seriesCount());
        m.put("metricSeriesDropped", processor.metrics.droppedSeries());
        m.put("logBatches", stats.logBatches.get());
        m.put("springMetadataDocs", stats.springMetadataDocs.get());
        m.put("heapUsedBytes", rt.totalMemory() - rt.freeMemory());
        m.put("heapMaxBytes", rt.maxMemory());
        return m;
    }

    private static Map<String, String> query(String raw) {
        Map<String, String> m = new HashMap<>();
        if (raw == null) return m;
        for (String p : raw.split("&")) {
            int i = p.indexOf('=');
            if (i > 0) m.put(p.substring(0, i), java.net.URLDecoder.decode(p.substring(i + 1), StandardCharsets.UTF_8));
        }
        return m;
    }

    private static void sendJson(HttpExchange ex, int code, Object body) throws IOException {
        send(ex, code, "application/json", JSON.writeValueAsString(body));
    }

    private static void send(HttpExchange ex, int code, String type, String body) throws IOException {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", type);
        ex.sendResponseHeaders(code, b.length);
        try (OutputStream os = ex.getResponseBody()) { os.write(b); }
    }
}
