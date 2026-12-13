package dev.springy.receiver;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.*;

/**
 * GC events per app, from our agent extension. Kept as a timeline (not aggregates) so a pause can
 * be matched to the requests it overlapped. Bounded: newest {@link #MAX_PER_APP} per app.
 */
public final class JvmEventStore {
    public static final int MAX_PER_APP = 2000;
    public static final int MAX_APPS = 200;

    public record GcEvent(String app, long pid, long startEpochMs, long durationMs, String gc, String action,
                          String cause, boolean pause, long heapBeforeBytes, long heapAfterBytes) {
        long endEpochMs() { return startEpochMs + durationMs; }
    }

    private final Map<String, ArrayDeque<GcEvent>> byApp = new LinkedHashMap<>();

    public synchronized int ingest(JsonNode doc) {
        String app = doc.path("app").asText("unknown");
        long pid = doc.path("pid").asLong();
        if (!byApp.containsKey(app) && byApp.size() >= MAX_APPS) return 0;
        ArrayDeque<GcEvent> q = byApp.computeIfAbsent(app, k -> new ArrayDeque<>());
        int n = 0;
        for (JsonNode e : doc.path("gc")) {
            q.addLast(new GcEvent(app, pid, e.path("startEpochMs").asLong(), e.path("durationMs").asLong(),
                    e.path("gc").asText(), e.path("action").asText(), e.path("cause").asText(),
                    e.path("pause").asBoolean(true), e.path("heapBeforeBytes").asLong(), e.path("heapAfterBytes").asLong()));
            while (q.size() > MAX_PER_APP) q.removeFirst();
            n++;
        }
        return n;
    }

    /** Events for one app (or all when null) that end after {@code sinceEpochMs}. */
    public synchronized List<GcEvent> query(String app, long sinceEpochMs) {
        List<GcEvent> out = new ArrayList<>();
        for (var e : byApp.entrySet()) {
            if (app != null && !app.equals(e.getKey())) continue;
            for (GcEvent g : e.getValue()) if (g.endEpochMs() >= sinceEpochMs) out.add(g);
        }
        out.sort(Comparator.comparingLong(GcEvent::startEpochMs));
        return out;
    }

    /** Stop-the-world pauses of {@code app} that overlap [fromNanos, toNanos] (epoch nanos). */
    public synchronized List<GcEvent> pausesOverlapping(String app, long fromNanos, long toNanos) {
        ArrayDeque<GcEvent> q = byApp.get(app);
        if (q == null) return List.of();
        long from = fromNanos / 1_000_000L, to = (toNanos + 999_999L) / 1_000_000L;
        List<GcEvent> out = new ArrayList<>();
        for (GcEvent g : q) if (g.pause() && g.startEpochMs() <= to && g.endEpochMs() >= from) out.add(g);
        return out;
    }

    public synchronized void expireOlderThan(long epochMs) {
        for (ArrayDeque<GcEvent> q : byApp.values()) while (!q.isEmpty() && q.peekFirst().endEpochMs() < epochMs) q.removeFirst();
    }

    public synchronized void clear() { byApp.clear(); }
}
