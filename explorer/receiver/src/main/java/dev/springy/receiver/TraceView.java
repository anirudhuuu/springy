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

    static Map<String, Object> detail(List<SpanRecord> spans) {
        Map<String, Object> m = summary(spans);
        List<SpanRecord> sorted = new ArrayList<>(spans);
        sorted.sort(Comparator.comparingLong(SpanRecord::startNanos));
        m.put("spans", sorted);
        return m;
    }
}
