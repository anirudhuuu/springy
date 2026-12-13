package dev.springy.receiver;

import java.util.Map;

/** A stored span: flattened, redacted, ready to serve to the UI. */
public record SpanRecord(
        String traceId,
        String spanId,
        String parentSpanId,
        String name,
        String kind,
        long startNanos,
        long endNanos,
        String statusCode,
        String statusMessage,
        String serviceName,
        String serviceInstanceId,
        String scope,
        Map<String, Object> attributes,
        java.util.List<Map<String, Object>> events) {

    public double durationMillis() { return (endNanos - startNanos) / 1_000_000.0; }
}
