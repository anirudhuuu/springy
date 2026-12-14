package dev.springy.receiver;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

class TraceViewSqlTest {
    static SpanRecord db(String id, String system, String sql) {
        return new SpanRecord("t", id, "root", "q", "CLIENT", 0, 2_000_000, "UNSET", null, "svc", "", "jdbc",
                Map.of("db.system", system, "db.statement", sql), List.of());
    }

    @Test void countsSqlAndFindsRepeatedSelectsButIgnoresRedis() {
        List<SpanRecord> spans = new ArrayList<>();
        spans.add(new SpanRecord("t", "root", null, "GET /orders", "SERVER", 0, 100_000_000, "UNSET", null, "svc", "", "tomcat", Map.of(), List.of()));
        spans.add(db("o", "postgresql", "select * from orders"));
        for (int i = 0; i < 7; i++) spans.add(db("i" + i, "postgresql", "SELECT * FROM  items WHERE order_id = ?"));
        spans.add(db("w", "postgresql", "insert into audit values (?)"));
        spans.add(db("r", "redis", "GET order:1"));
        Map<String, Object> m = TraceView.summary(spans);
        assertEquals(9, m.get("sqlCount"));
        assertEquals(7, m.get("maxRepeatedSelect"));
        assertEquals(18.0, (Double) m.get("dbMillis"), 0.001);
    }

    @Test void repeatedWritesAreNotCountedAsRepeatedSelects() {
        List<SpanRecord> spans = new ArrayList<>();
        spans.add(new SpanRecord("t", "root", null, "POST /x", "SERVER", 0, 100_000_000, "UNSET", null, "svc", "", "tomcat", Map.of(), List.of()));
        for (int i = 0; i < 6; i++) spans.add(db("w" + i, "postgresql", "insert into audit values (?)"));
        assertEquals(0, TraceView.summary(spans).get("maxRepeatedSelect"));
    }
}
