package dev.springy.receiver;

import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.*;

import java.util.*;

/**
 * Latest metric points per (service, metric, attributes), with a short bounded history.
 * Enough for pool and JVM gauges in the UI; not a time-series database.
 */
public final class MetricStore {
    public static final int MAX_SERIES = 5000;
    public static final int MAX_POINTS = 150; // ~5 min at a 2 s export interval

    public record Point(long timeNanos, double value) {}

    public static final class Series {
        public final String service, name, unit, type;
        public final Map<String, String> attributes;
        public final ArrayDeque<Point> points = new ArrayDeque<>();

        Series(String service, String name, String unit, String type, Map<String, String> attributes) {
            this.service = service; this.name = name; this.unit = unit; this.type = type; this.attributes = attributes;
        }
    }

    private final LinkedHashMap<String, Series> series = new LinkedHashMap<>();
    private long droppedSeries;


    public synchronized void ingest(List<ResourceMetrics> resourceMetrics) {
        for (ResourceMetrics rm : resourceMetrics) {
            String found = "unknown_service";
            for (KeyValue kv : rm.getResource().getAttributesList()) {
                if (kv.getKey().equals("service.name")) found = kv.getValue().getStringValue();
            }
            final String service = found;
            for (ScopeMetrics sm : rm.getScopeMetricsList()) {
                for (Metric m : sm.getMetricsList()) {
                    switch (m.getDataCase()) {
                        case GAUGE -> m.getGauge().getDataPointsList().forEach(p -> number(service, m, "gauge", p));
                        case SUM -> m.getSum().getDataPointsList().forEach(p -> number(service, m, "sum", p));
                        case HISTOGRAM -> m.getHistogram().getDataPointsList().forEach(p -> {
                            Map<String, String> attrs = attrs(p.getAttributesList());
                            put(service, m.getName() + ".count", m.getUnit(), "histogram", attrs, p.getTimeUnixNano(), p.getCount());
                            put(service, m.getName() + ".sum", m.getUnit(), "histogram", attrs, p.getTimeUnixNano(), p.getSum());
                            if (p.hasMax()) put(service, m.getName() + ".max", m.getUnit(), "histogram", attrs, p.getTimeUnixNano(), p.getMax());
                        });
                        default -> { }
                    }
                }
            }
        }
    }

    private void number(String service, Metric m, String type, NumberDataPoint p) {
        double v = p.getValueCase() == NumberDataPoint.ValueCase.AS_INT ? p.getAsInt() : p.getAsDouble();
        put(service, m.getName(), m.getUnit(), type, attrs(p.getAttributesList()), p.getTimeUnixNano(), v);
    }

    private void put(String service, String name, String unit, String type, Map<String, String> attrs, long t, double v) {
        String key = service + "|" + name + "|" + attrs;
        Series s = series.get(key);
        if (s == null) {
            if (series.size() >= MAX_SERIES) { droppedSeries++; return; }
            s = new Series(service, name, unit, type, attrs);
            series.put(key, s);
        }
        s.points.addLast(new Point(t, v));
        while (s.points.size() > MAX_POINTS) s.points.removeFirst();
    }

    private static Map<String, String> attrs(List<KeyValue> kvs) {
        Map<String, String> m = new TreeMap<>();
        for (KeyValue kv : kvs) {
            var v = kv.getValue();
            m.put(kv.getKey(), switch (v.getValueCase()) {
                case STRING_VALUE -> v.getStringValue();
                case INT_VALUE -> String.valueOf(v.getIntValue());
                case DOUBLE_VALUE -> String.valueOf(v.getDoubleValue());
                case BOOL_VALUE -> String.valueOf(v.getBoolValue());
                default -> v.toString();
            });
        }
        return m;
    }

    /** Series for one service (or all), optionally only names starting with a prefix. */
    public synchronized List<Map<String, Object>> query(String service, String prefix, long sinceNanos) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Series s : series.values()) {
            if (service != null && !service.equals(s.service)) continue;
            if (prefix != null && !s.name.startsWith(prefix)) continue;
            List<double[]> pts = new ArrayList<>();
            double max = Double.NEGATIVE_INFINITY;
            for (Point p : s.points) {
                if (p.timeNanos() < sinceNanos) continue;
                pts.add(new double[] {p.timeNanos() / 1e6, p.value()});
                max = Math.max(max, p.value());
            }
            if (pts.isEmpty()) continue;
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("service", s.service);
            m.put("name", s.name);
            m.put("unit", s.unit);
            m.put("type", s.type);
            m.put("attributes", s.attributes);
            m.put("latest", pts.get(pts.size() - 1)[1]);
            m.put("max", max);
            m.put("points", pts);
            out.add(m);
        }
        return out;
    }

    public synchronized Set<String> names(String service) {
        Set<String> out = new TreeSet<>();
        for (Series s : series.values()) if (service == null || service.equals(s.service)) out.add(s.name);
        return out;
    }

    public synchronized int seriesCount() { return series.size(); }
    public synchronized long droppedSeries() { return droppedSeries; }
    public synchronized void clear() { series.clear(); }
}
