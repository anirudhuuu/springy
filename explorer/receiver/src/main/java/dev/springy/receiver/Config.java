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
        long maxDiskMb,
        boolean demo) {

    public static final int DEFAULT_PORT = 47318;

    /** The original shape, for tests and embedding: not a demo. */
    public Config(String bindHost, int port, int queueCapacity, int maxBodyBytes, int maxSpans,
                  Set<String> allowedHosts, String captureDir, String uiDir, long debugWorkerDelayMs,
                  int retentionMinutes, String dataDir, long maxDiskMb) {
        this(bindHost, port, queueCapacity, maxBodyBytes, maxSpans, allowedHosts, captureDir, uiDir,
                debugWorkerDelayMs, retentionMinutes, dataDir, maxDiskMb, false);
    }

    public static Config fromEnvironment() {
        boolean demo = Boolean.parseBoolean(get("SPRINGY_DEMO", "false"));
        // A demo serves a recording that is baked into its image: nothing may expire it.
        // On a host such as Vercel the port comes from PORT; locally it stays SPRINGY_PORT.
        String port = demo ? get("PORT", get("SPRINGY_PORT", String.valueOf(DEFAULT_PORT)))
                           : get("SPRINGY_PORT", String.valueOf(DEFAULT_PORT));
        return new Config(
                get("SPRINGY_BIND", "127.0.0.1"),
                Integer.parseInt(port),
                Integer.parseInt(get("SPRINGY_QUEUE_CAPACITY", "256")),
                Integer.parseInt(get("SPRINGY_MAX_BODY_BYTES", String.valueOf(8 * 1024 * 1024))),
                Integer.parseInt(get("SPRINGY_MAX_SPANS", "50000")),
                Arrays.stream(get("SPRINGY_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]").split(","))
                        .map(String::trim).filter(s -> !s.isEmpty()).map(String::toLowerCase)
                        .collect(Collectors.toUnmodifiableSet()),
                get("SPRINGY_CAPTURE_DIR", null),
                get("SPRINGY_UI_DIR", null),
                Long.parseLong(get("SPRINGY_DEBUG_WORKER_DELAY_MS", "0")),
                demo ? 0 : Integer.parseInt(get("SPRINGY_RETENTION_MINUTES", "60")),
                dataDir(get("SPRINGY_DATA_DIR", null)),
                Long.parseLong(get("SPRINGY_MAX_DISK_MB", "512")),
                demo);
    }

    /** Saving recordings to disk is opt-in: unset, "none" or "off" keeps everything in memory. */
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
