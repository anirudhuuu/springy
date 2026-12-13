package dev.springy.receiver;

import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;

/** All settings come from env vars (or -D system properties), with safe defaults. */
public record Config(
        String bindHost,
        int port,
        int queueCapacity,
        int maxBodyBytes,
        int maxSpans,
        Set<String> allowedHosts,
        String captureDir,
        String uiDir,
        long debugWorkerDelayMs,
        int retentionMinutes,
        String dataDir,
        long maxDiskMb) {

    public static final int DEFAULT_PORT = 47318;

    public static Config fromEnvironment() {
        return new Config(
                get("SPRINGY_BIND", "127.0.0.1"),
                Integer.parseInt(get("SPRINGY_PORT", String.valueOf(DEFAULT_PORT))),
                Integer.parseInt(get("SPRINGY_QUEUE_CAPACITY", "256")),
                Integer.parseInt(get("SPRINGY_MAX_BODY_BYTES", String.valueOf(8 * 1024 * 1024))),
                Integer.parseInt(get("SPRINGY_MAX_SPANS", "50000")),
                Arrays.stream(get("SPRINGY_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]").split(","))
                        .map(String::trim).filter(s -> !s.isEmpty()).map(String::toLowerCase)
                        .collect(Collectors.toUnmodifiableSet()),
                get("SPRINGY_CAPTURE_DIR", null),
                get("SPRINGY_UI_DIR", null),
                Long.parseLong(get("SPRINGY_DEBUG_WORKER_DELAY_MS", "0")),
                Integer.parseInt(get("SPRINGY_RETENTION_MINUTES", "60")),
                dataDir(get("SPRINGY_DATA_DIR", System.getProperty("user.home") + "/.springy/data")),
                Long.parseLong(get("SPRINGY_MAX_DISK_MB", "512")));
    }

    /** "none" / "off" turns persistence off (memory only, as before Gate 10). */
    private static String dataDir(String v) {
        return v == null || v.equalsIgnoreCase("none") || v.equalsIgnoreCase("off") ? null : v;
    }

    private static String get(String env, String def) {
        String prop = System.getProperty(env.toLowerCase().replace('_', '.'));
        if (prop != null) return prop;
        String v = System.getenv(env);
        return v == null || v.isEmpty() ? def : v;
    }
}
