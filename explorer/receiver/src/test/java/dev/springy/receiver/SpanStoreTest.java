package dev.springy.receiver;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class SpanStoreTest {
    static SpanRecord span(String trace, String id) {
        return new SpanRecord(trace, id, null, "n", "SERVER", 0, 1, "UNSET", null, "svc", "", "s", Map.of(), List.of());
    }

    @Test void evictsOldestWholeTracesAtCap() {
        Stats stats = new Stats();
        SpanStore store = new SpanStore(4, stats);
        store.add(span("t1", "a")); store.add(span("t1", "b"));
        store.add(span("t2", "c")); store.add(span("t2", "d"));
        store.add(span("t3", "e"));
        assertNull(store.trace("t1"));
        assertNotNull(store.trace("t3"));
        assertEquals(3, store.spanCount());
        assertEquals(2, stats.spansEvicted.get());
    }

    @Test void neverExceedsCapUnderLoad() {
        SpanStore store = new SpanStore(1000, new Stats());
        for (int i = 0; i < 100_000; i++) store.add(span("t" + (i / 7), "s" + i));
        assertTrue(store.spanCount() <= 1000);
    }

    @Test void rootPrefersServerSpanAndToleratesOrphans() {
        SpanRecord child = new SpanRecord("t", "c", "p", "SELECT", "CLIENT", 5, 6, "UNSET", null, "svc", "", "jdbc", Map.of(), List.of());
        SpanRecord server = new SpanRecord("t", "p", "missing-upstream", "GET /x", "SERVER", 1, 9, "UNSET", null, "svc", "", "tomcat", Map.of(), List.of());
        assertEquals("p", TraceView.root(List.of(child, server)).spanId());
    }

    @Test void expiresTracesPastRetention() {
        SpanStore store = new SpanStore(100, new Stats());
        store.add(new SpanRecord("old", "a", null, "n", "SERVER", 10, 20, "UNSET", null, "svc", "", "s", Map.of(), List.of()));
        store.add(new SpanRecord("new", "b", null, "n", "SERVER", 1000, 2000, "UNSET", null, "svc", "", "s", Map.of(), List.of()));
        assertEquals(1, store.expireOlderThan(500));
        assertNull(store.trace("old"));
        assertNotNull(store.trace("new"));
        assertEquals(1, store.spanCount());
    }
}
