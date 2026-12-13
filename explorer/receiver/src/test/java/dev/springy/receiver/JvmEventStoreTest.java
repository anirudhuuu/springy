package dev.springy.receiver;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class JvmEventStoreTest {
    static final long MS = 1_000_000L;

    static JvmEventStore store(String json) throws Exception {
        JvmEventStore s = new JvmEventStore();
        s.ingest(new ObjectMapper().readTree(json));
        return s;
    }

    static SpanRecord span(String svc, long startMs, long endMs) {
        return new SpanRecord("t", svc + startMs, null, "GET /x", "SERVER", startMs * MS, endMs * MS,
                "UNSET", null, svc, "", "s", Map.of(), List.of());
    }

    @Test void pauseInsideRequestIsReportedWithOverlap() throws Exception {
        JvmEventStore s = store("""
            {"app":"orders","pid":1,"gc":[
              {"startEpochMs":1050,"durationMs":120,"gc":"G1 Young Generation","action":"end of minor GC","cause":"G1 Evacuation Pause","pause":true},
              {"startEpochMs":1060,"durationMs":400,"gc":"G1 Concurrent GC","action":"end of concurrent GC","cause":"x","pause":false},
              {"startEpochMs":5000,"durationMs":10,"gc":"G1 Young Generation","action":"end of minor GC","cause":"x","pause":true}]}""");
        var pauses = TraceView.gcPauses(List.of(span("orders", 1000, 1100)), s);
        assertEquals(1, pauses.size(), "concurrent cycle and later pause excluded");
        assertEquals(50.0, (double) pauses.get(0).get("overlapMillis"), 0.001, "only the part inside the request");
        assertEquals(120L, pauses.get(0).get("durationMillis"));
    }

    @Test void otherAppsPausesDoNotCount() throws Exception {
        JvmEventStore s = store("""
            {"app":"payments","pid":2,"gc":[{"startEpochMs":1010,"durationMs":50,"gc":"G1 Young Generation","action":"a","cause":"c","pause":true}]}""");
        assertTrue(TraceView.gcPauses(List.of(span("orders", 1000, 1100)), s).isEmpty());
        assertEquals(1, TraceView.gcPauses(List.of(span("orders", 1000, 1100), span("payments", 1005, 1090)), s).size());
    }

    @Test void boundedPerApp() throws Exception {
        StringBuilder b = new StringBuilder("{\"app\":\"a\",\"gc\":[");
        for (int i = 0; i < JvmEventStore.MAX_PER_APP + 50; i++) b.append(i == 0 ? "" : ",").append("{\"startEpochMs\":").append(i).append(",\"durationMs\":1,\"pause\":true}");
        JvmEventStore s = store(b.append("]}").toString());
        assertEquals(JvmEventStore.MAX_PER_APP, s.query("a", 0).size());
        s.expireOlderThan(JvmEventStore.MAX_PER_APP);
        assertTrue(s.query("a", 0).size() < 60);
    }
}
