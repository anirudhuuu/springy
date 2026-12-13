package dev.springy.receiver;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.trace.v1.Span;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class SelfTrafficTest {
    private static Span client(String url) {
        return Span.newBuilder().setKind(Span.SpanKind.SPAN_KIND_CLIENT)
                .addAttributes(KeyValue.newBuilder().setKey("url.full")
                        .setValue(AnyValue.newBuilder().setStringValue(url))).build();
    }

    @Test void filtersOnlyOurMetadataUpload() {
        assertTrue(Processor.isOwnTraffic(client("http://receiver:47318/v1/spring-metadata")));
        assertFalse(Processor.isOwnTraffic(client("http://payments/api/charge")));
    }
}
