package dev.springy.receiver;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;

import static org.junit.jupiter.api.Assertions.*;

class JournalTest {
    @TempDir Path dir;

    static SpanRecord span(String trace, String id) {
        return new SpanRecord(trace, id, null, "GET /x", "SERVER", 1_000, 2_000, "UNSET", null, "svc", "i", "s",
                Map.of("http.route", "/x", "http.response.status_code", 200L),
                List.of(Map.of("name", "exception", "timeNanos", 1500L, "attributes", Map.of("exception.message", "[number]"))));
    }

    static Processor processor(SpanStore store, Stats stats) {
        return new Processor(new ArrayBlockingQueue<>(1), store, stats, 0);
    }

    @Test void survivesRestart() throws Exception {
        try (Journal j = new Journal(dir, 1 << 20, 1 << 30)) {
            j.span(span("t1", "a"));
            j.span(span("t1", "b"));
            j.meta("svc", ReceiverMain.JSON.readTree("[{\"app\":{\"name\":\"svc\"},\"context\":{\"parentId\":null}}]"));
            j.gc(ReceiverMain.JSON.readTree("{\"app\":\"svc\",\"gc\":[{\"startEpochMs\":5,\"durationMs\":3,\"pause\":true}]}"));
        }
        Stats stats = new Stats();
        SpanStore store = new SpanStore(100, stats);
        Processor p = processor(store, stats);
        try (Journal j = new Journal(dir, 1 << 20, 1 << 30)) { assertEquals(4, j.replay(p, stats)); }
        List<SpanRecord> t = store.trace("t1");
        assertEquals(2, t.size());
        assertEquals("/x", t.get(0).attributes().get("http.route"));
        assertEquals(1, t.get(0).events().size());
        assertTrue(p.springMetadata.containsKey("svc"));
        assertEquals(1, p.jvmEvents.query("svc", 0).size());
    }

    @Test void tornLastLineIsSkipped() throws Exception {
        try (Journal j = new Journal(dir, 1 << 20, 1 << 30)) { j.span(span("t1", "a")); }
        Path seg = Files.list(dir).findFirst().orElseThrow();
        Files.writeString(seg, "{\"t\":\"span\",\"span\":{\"trace", java.nio.file.StandardOpenOption.APPEND);
        Stats stats = new Stats();
        SpanStore store = new SpanStore(100, stats);
        try (Journal j = new Journal(dir, 1 << 20, 1 << 30)) { assertEquals(1, j.replay(processor(store, stats), stats)); }
        assertEquals(1, store.spanCount());
    }

    @Test void rotatesAndCapsDisk() throws Exception {
        try (Journal j = new Journal(dir, 2_000, 10_000)) {
            for (int i = 0; i < 500; i++) j.span(span("t" + i, "s" + i));
            j.flush();
            assertTrue(j.segments().size() > 1, "rotated");
            assertTrue(j.diskBytes() <= 10_000 + 2_500, "capped: " + j.diskBytes());
        }
    }

    @Test void clearRemovesEverything() throws Exception {
        try (Journal j = new Journal(dir, 1 << 20, 1 << 30)) {
            j.span(span("t1", "a"));
            j.clear();
            j.span(span("t2", "b")); // keeps working after a wipe
        }
        Stats stats = new Stats();
        SpanStore store = new SpanStore(100, stats);
        try (Journal j = new Journal(dir, 1 << 20, 1 << 30)) { j.replay(processor(store, stats), stats); }
        assertNull(store.trace("t1"));
        assertNotNull(store.trace("t2"));
    }
}
