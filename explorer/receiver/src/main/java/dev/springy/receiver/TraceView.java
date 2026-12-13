package dev.springy.receiver;

import java.util.*;

/** Shapes stored spans for the API. Tolerates missing parents and out-of-order arrival. */
public final class TraceView {
    private TraceView() {}

    /** The request-level span: a SERVER span whose parent is absent from this trace, else the earliest root. */
    static SpanRecord root(List<SpanRecord> spans) {
        Set<String> ids = new HashSet<>();
        for (SpanRecord s : spans) ids.add(s.spanId());
        return spans.stream()
                .filter(s -> s.parentSpanId() == null || !ids.contains(s.parentSpanId()))
                .min(Comparator.comparing((SpanRecord s) -> !"SERVER".equals(s.kind()))
                        .thenComparingLong(SpanRecord::startNanos))
                .orElse(spans.get(0));
    }

    static Map<String, Object> summary(List<SpanRecord> spans) {
        SpanRecord r = root(spans);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("traceId", r.traceId());
        m.put("service", r.serviceName());
        m.put("name", r.name());
        m.put("kind", r.kind());
        m.put("method", r.attributes().get("http.request.method"));
        m.put("route", r.attributes().get("http.route"));
        m.put("status", r.attributes().get("http.response.status_code"));
        m.put("error", "ERROR".equals(r.statusCode()) || spans.stream().anyMatch(s -> "ERROR".equals(s.statusCode())));
        m.put("startNanos", r.startNanos());
        m.put("durationMillis", r.durationMillis());
        m.put("spanCount", spans.size());
        return m;
    }

    static Map<String, Object> detail(List<SpanRecord> spans) { return detail(spans, null); }

    static Map<String, Object> detail(List<SpanRecord> spans, JvmEventStore jvm) {
        Map<String, Object> m = summary(spans);
        List<SpanRecord> sorted = new ArrayList<>(spans);
        sorted.sort(Comparator.comparingLong(SpanRecord::startNanos));
        m.put("spans", sorted);
        m.put("gcPauses", jvm == null ? List.of() : gcPauses(sorted, jvm));
        return m;
    }

    /**
     * GC pauses of each app in this trace that overlap the time that app spent on it. overlapMillis is
     * the part of the pause inside that window: the time this request could not run because of GC.
     */
    static List<Map<String, Object>> gcPauses(List<SpanRecord> spans, JvmEventStore jvm) {
        Map<String, long[]> windows = new LinkedHashMap<>();
        for (SpanRecord s : spans) {
            long[] w = windows.computeIfAbsent(s.serviceName(), k -> new long[]{Long.MAX_VALUE, Long.MIN_VALUE});
            w[0] = Math.min(w[0], s.startNanos());
            w[1] = Math.max(w[1], s.endNanos());
        }
        List<Map<String, Object>> out = new ArrayList<>();
        windows.forEach((service, w) -> {
            for (JvmEventStore.GcEvent g : jvm.pausesOverlapping(service, w[0], w[1])) {
                long from = Math.max(g.startEpochMs() * 1_000_000L, w[0]);
                long to = Math.min(g.endEpochMs() * 1_000_000L, w[1]);
                Map<String, Object> p = new LinkedHashMap<>();
                p.put("service", service);
                p.put("gc", g.gc());
                p.put("action", g.action());
                p.put("cause", g.cause());
                p.put("startNanos", g.startEpochMs() * 1_000_000L);
                p.put("durationMillis", g.durationMs());
                p.put("overlapMillis", Math.max(0, to - from) / 1_000_000.0);
                p.put("heapBeforeBytes", g.heapBeforeBytes());
                p.put("heapAfterBytes", g.heapAfterBytes());
                out.add(p);
            }
        });
        return out;
    }
}
