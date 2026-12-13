package dev.springy.receiver;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;

import java.util.*;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.logging.Level;
import java.util.logging.Logger;

/** Single worker thread: parse, redact, store. Never blocks the HTTP threads. */
public final class Processor implements Runnable {
    private static final Logger log = Logger.getLogger(Processor.class.getName());
    private static final ObjectMapper JSON = new ObjectMapper();

    private final BlockingQueue<Envelope> queue;
    private final SpanStore store;
    private final Stats stats;
    private final long debugDelayMs;
    final MetricStore metrics = new MetricStore();
    /** Latest Spring metadata per app name (bounded by number of apps). */
    final Map<String, JsonNode> springMetadata = new ConcurrentHashMap<>();
    final JvmEventStore jvmEvents = new JvmEventStore();
    /** Set after startup replay; null when persistence is off. */
    volatile Journal journal;

    public Processor(BlockingQueue<Envelope> queue, SpanStore store, Stats stats, long debugDelayMs) {
        this.queue = queue;
        this.store = store;
        this.stats = stats;
        this.debugDelayMs = debugDelayMs;
    }

    @Override
    public void run() {
        while (!Thread.currentThread().isInterrupted()) {
            Envelope e;
            try {
                e = queue.take();
            } catch (InterruptedException ie) {
                return;
            }
            try {
                if (debugDelayMs > 0) Thread.sleep(debugDelayMs);
                handle(e);
            } catch (InterruptedException ie) {
                return;
            } catch (Exception ex) {
                stats.requestsFailedParse.incrementAndGet();
                log.log(Level.FINE, "could not process " + e.signal(), ex);
            }
        }
    }

    void handle(Envelope e) throws Exception {
        switch (e.signal()) {
            case TRACES -> ingestTraces(ExportTraceServiceRequest.parseFrom(e.body()));
            case METRICS -> {
                metrics.ingest(ExportMetricsServiceRequest.parseFrom(e.body()).getResourceMetricsList());
                stats.metricBatches.incrementAndGet();
            }
            case LOGS -> { ExportLogsServiceRequest.parseFrom(e.body()); stats.logBatches.incrementAndGet(); }
            case SPRING_METADATA -> ingestSpringMetadata(JSON.readTree(e.body()));
            case JVM_EVENTS -> {
                JsonNode doc = JSON.readTree(e.body());
                stats.gcEvents.addAndGet(jvmEvents.ingest(doc));
                Journal j = journal;
                if (j != null) j.gc(doc);
            }
        }
    }

    void ingestTraces(ExportTraceServiceRequest req) {
        for (ResourceSpans rs : req.getResourceSpansList()) {
            Map<String, Object> resource = attributes(rs.getResource().getAttributesList());
            String service = String.valueOf(resource.getOrDefault("service.name", "unknown_service"));
            String instance = String.valueOf(resource.getOrDefault("service.instance.id", ""));
            for (ScopeSpans ss : rs.getScopeSpansList()) {
                String scope = ss.getScope().getName();
                for (Span s : ss.getSpansList()) {
                    stats.spansReceived.incrementAndGet();
                    if (isOwnTraffic(s)) { stats.spansSelfFiltered.incrementAndGet(); continue; }
                    List<Map<String, Object>> events = new ArrayList<>();
                    for (Span.Event ev : s.getEventsList()) {
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("name", ev.getName());
                        m.put("timeNanos", ev.getTimeUnixNano());
                        m.put("attributes", attributes(ev.getAttributesList()));
                        events.add(m);
                    }
                    SpanRecord rec = new SpanRecord(
                            hex(s.getTraceId()), hex(s.getSpanId()),
                            s.getParentSpanId().isEmpty() ? null : hex(s.getParentSpanId()),
                            s.getName(), kind(s.getKind()),
                            s.getStartTimeUnixNano(), s.getEndTimeUnixNano(),
                            s.getStatus().getCode().name().replace("STATUS_CODE_", ""),
                            s.getStatus().getMessage().isEmpty() ? null : Redactor.scrubText(s.getStatus().getMessage()),
                            service, instance, scope, attributes(s.getAttributesList()), events);
                    store.add(rec);
                    Journal j = journal;
                    if (j != null) j.span(rec);
                }
            }
        }
    }

    /** Our extension's own uploads (/v1/spring-metadata, /v1/jvm-events) get traced by the agent; never show them. */
    static boolean isOwnTraffic(Span s) {
        if (s.getKind() != Span.SpanKind.SPAN_KIND_CLIENT) return false;
        for (KeyValue kv : s.getAttributesList()) {
            String k = kv.getKey();
            if ((k.equals("url.full") || k.equals("http.url")) && isOwnPath(kv.getValue().getStringValue())) {
                return true;
            }
        }
        return false;
    }

    void restoreSpan(SpanRecord s) { store.add(s); }

    static boolean isOwnPath(String url) {
        return url.endsWith("/v1/spring-metadata") || url.endsWith("/v1/jvm-events");
    }

    void ingestSpringMetadata(JsonNode doc) {
        stats.springMetadataDocs.incrementAndGet();
        if (!doc.isArray()) return;
        for (JsonNode ctx : doc) {
            String app = ctx.path("app").path("name").asText("unknown");
            if (ctx.path("context").path("parentId").isNull()) {
                springMetadata.put(app, doc);
                Journal j = journal;
                if (j != null) j.meta(app, doc);
            }
        }
    }

    private Map<String, Object> attributes(List<KeyValue> kvs) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (KeyValue kv : kvs) {
            Object v = value(kv.getValue());
            if (v instanceof String str) {
                String clean = Redactor.sanitize(kv.getKey(), str);
                if (!Objects.equals(clean, str)) stats.attributesRedacted.incrementAndGet();
                if (clean == null) continue;
                v = clean;
            } else if (v instanceof List<?> list && kv.getKey().toLowerCase().startsWith("http.request.header.")) {
                String clean = Redactor.sanitize(kv.getKey(), "x");
                if (Redactor.REDACTED.equals(clean)) { stats.attributesRedacted.incrementAndGet(); v = Redactor.REDACTED; }
            }
            out.put(kv.getKey(), v);
        }
        return out;
    }

    private static Object value(AnyValue v) {
        return switch (v.getValueCase()) {
            case STRING_VALUE -> v.getStringValue();
            case BOOL_VALUE -> v.getBoolValue();
            case INT_VALUE -> v.getIntValue();
            case DOUBLE_VALUE -> v.getDoubleValue();
            case ARRAY_VALUE -> v.getArrayValue().getValuesList().stream().map(Processor::value).toList();
            case BYTES_VALUE -> "[bytes]";
            case KVLIST_VALUE -> "[kvlist]";
            default -> null;
        };
    }

    private static String kind(Span.SpanKind k) {
        return switch (k) {
            case SPAN_KIND_SERVER -> "SERVER";
            case SPAN_KIND_CLIENT -> "CLIENT";
            case SPAN_KIND_PRODUCER -> "PRODUCER";
            case SPAN_KIND_CONSUMER -> "CONSUMER";
            default -> "INTERNAL";
        };
    }

    private static final char[] HEX = "0123456789abcdef".toCharArray();

    static String hex(ByteString b) {
        char[] out = new char[b.size() * 2];
        for (int i = 0; i < b.size(); i++) {
            int x = b.byteAt(i) & 0xff;
            out[i * 2] = HEX[x >>> 4];
            out[i * 2 + 1] = HEX[x & 0xf];
        }
        return new String(out);
    }
}
