package dev.springy.receiver;

import java.util.*;

/**
 * In-memory trace store with a hard span cap. When full, whole traces are evicted oldest-first
 * (by first arrival), so memory stays bounded no matter how much the app sends.
 */
public final class SpanStore {
    private final int maxSpans;
    private final Stats stats;
    private final LinkedHashMap<String, List<SpanRecord>> traces = new LinkedHashMap<>();
    private int spanCount;

    public SpanStore(int maxSpans, Stats stats) {
        this.maxSpans = maxSpans;
        this.stats = stats;
    }

    public synchronized void add(SpanRecord span) {
        traces.computeIfAbsent(span.traceId(), k -> new ArrayList<>()).add(span);
        spanCount++;
        Iterator<Map.Entry<String, List<SpanRecord>>> it = traces.entrySet().iterator();
        while (spanCount > maxSpans && it.hasNext()) {
            Map.Entry<String, List<SpanRecord>> oldest = it.next();
            if (oldest.getKey().equals(span.traceId()) && traces.size() == 1) break;
            spanCount -= oldest.getValue().size();
            stats.spansEvicted.addAndGet(oldest.getValue().size());
            it.remove();
        }
    }

    public synchronized int spanCount() { return spanCount; }

    public synchronized int traceCount() { return traces.size(); }

    public synchronized List<SpanRecord> trace(String traceId) {
        List<SpanRecord> spans = traces.get(traceId);
        return spans == null ? null : List.copyOf(spans);
    }

    /** Newest traces first. */
    public synchronized List<List<SpanRecord>> recent(int limit) {
        List<List<SpanRecord>> all = new ArrayList<>(traces.values());
        Collections.reverse(all);
        return all.subList(0, Math.min(limit, all.size())).stream().map(List::copyOf).toList();
    }

    /** Copy of every stored trace, for aggregate views like the graph. */
    public synchronized List<List<SpanRecord>> all() {
        return traces.values().stream().map(List::copyOf).toList();
    }

    public synchronized void clear() {
        traces.clear();
        spanCount = 0;
    }
}
