package dev.springy.agent;

import com.sun.management.GarbageCollectionNotificationInfo;

import javax.management.NotificationEmitter;
import javax.management.openmbean.CompositeData;
import java.lang.management.GarbageCollectorMXBean;
import java.lang.management.ManagementFactory;
import java.lang.management.MemoryUsage;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Records each GC with its wall-clock time so the explorer can say "the JVM was paused for GC
 * during this request". Metrics only give 2 s aggregates; a pause must be placed on the timeline.
 * Uses JDK GC notifications (no JFR, no safepoint cost of its own). Never throws into the app.
 */
final class GcEvents {
    private static final Logger log = Logger.getLogger("springy");
    private static final int MAX_BUFFER = 2000;
    private static final List<String> buffer = new ArrayList<>();
    private static volatile String appName;
    private static HttpClient client;

    private GcEvents() {}

    static void setAppName(String name) { appName = name; }

    static void install(ScheduledExecutorService worker) {
        if ("false".equalsIgnoreCase(setting("springy.gc.events", "SPRINGY_GC_EVENTS"))) return;
        long jvmStart = ManagementFactory.getRuntimeMXBean().getStartTime();
        for (GarbageCollectorMXBean gc : ManagementFactory.getGarbageCollectorMXBeans()) {
            if (!(gc instanceof NotificationEmitter emitter)) continue;
            emitter.addNotificationListener((n, hb) -> {
                try {
                    if (!GarbageCollectionNotificationInfo.GARBAGE_COLLECTION_NOTIFICATION.equals(n.getType())) return;
                    var info = GarbageCollectionNotificationInfo.from((CompositeData) n.getUserData());
                    record(info, jvmStart);
                } catch (Throwable ignored) { }
            }, null, null);
        }
        worker.scheduleWithFixedDelay(() -> {
            try { flush(); } catch (Throwable t) { log.log(Level.FINE, "springy: gc flush failed", t); }
        }, 2, 2, TimeUnit.SECONDS);
    }

    /** Concurrent cycles (G1 Concurrent GC, ZGC Cycles, Shenandoah Cycles) do not stop app threads. */
    static boolean isPause(String gcName, String action) {
        String g = gcName.toLowerCase(), a = action.toLowerCase();
        return !(g.contains("concurrent") || g.contains("cycles") || a.contains("concurrent"));
    }

    private static void record(GarbageCollectionNotificationInfo info, long jvmStart) {
        var gi = info.getGcInfo();
        long before = used(gi.getMemoryUsageBeforeGc()), after = used(gi.getMemoryUsageAfterGc());
        String json = "{\"startEpochMs\":" + (jvmStart + gi.getStartTime())
                + ",\"durationMs\":" + gi.getDuration()
                + ",\"gc\":" + str(info.getGcName())
                + ",\"action\":" + str(info.getGcAction())
                + ",\"cause\":" + str(info.getGcCause())
                + ",\"pause\":" + isPause(info.getGcName(), info.getGcAction())
                + ",\"heapBeforeBytes\":" + before + ",\"heapAfterBytes\":" + after + "}";
        synchronized (buffer) {
            if (buffer.size() >= MAX_BUFFER) buffer.remove(0); // receiver away: keep newest
            buffer.add(json);
        }
    }

    private static long used(Map<String, MemoryUsage> pools) {
        long sum = 0;
        for (MemoryUsage u : pools.values()) sum += u.getUsed();
        return sum;
    }

    private static void flush() {
        String url = setting("springy.receiver.url", "SPRINGY_RECEIVER_URL");
        if (url == null || url.isBlank()) return;
        List<String> batch;
        synchronized (buffer) {
            if (buffer.isEmpty()) return;
            batch = new ArrayList<>(buffer);
            buffer.clear();
        }
        String name = appName != null ? appName : AppNames.resolve(null);
        String doc = "{\"schema\":\"springy.jvm-events/v1\",\"app\":" + str(name)
                + ",\"pid\":" + ProcessHandle.current().pid()
                + ",\"gc\":[" + String.join(",", batch) + "]}";
        if (client == null) client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        client.sendAsync(HttpRequest.newBuilder(URI.create(url + "/v1/jvm-events"))
                                .timeout(Duration.ofSeconds(3))
                                .header("Content-Type", "application/json")
                                .POST(HttpRequest.BodyPublishers.ofString(doc)).build(),
                        HttpResponse.BodyHandlers.discarding())
                .exceptionally(t -> null); // receiver is optional; events in this batch are lost
    }

    private static String str(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }

    private static String setting(String prop, String env) {
        String v = System.getProperty(prop);
        return v != null ? v : System.getenv(env);
    }
}
