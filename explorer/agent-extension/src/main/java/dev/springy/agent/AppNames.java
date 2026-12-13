package dev.springy.agent;

import java.util.Locale;

/**
 * One naming rule for traces and metadata, so an app without spring.application.name
 * still gets a stable, readable name instead of "unknown_service:java".
 */
public final class AppNames {
    private AppNames() {}

    /** Name from the launch command: main class (spring-boot:run, IDE) or jar file (java -jar). */
    public static String fromLaunchCommand(String command) {
        if (command == null || command.isBlank()) return null;
        String first = command.trim().split("\\s+")[0];
        String base;
        if (first.endsWith(".jar")) {
            base = first.substring(first.lastIndexOf('/') + 1, first.length() - 4)
                    .replaceAll("-\\d+(\\.\\d+)*(-SNAPSHOT)?$", "");
        } else {
            base = first.substring(first.lastIndexOf('.') + 1).replaceAll("Application$", "");
        }
        if (base.isEmpty() || base.equals("app")) return null;
        String kebab = base.replaceAll("([a-z0-9])([A-Z])", "$1-$2").replace('_', '-').toLowerCase(Locale.ROOT);
        return kebab.isEmpty() ? null : kebab;
    }

    /** Strip CGLIB suffixes: "a.b.OrderService$$SpringCGLIB$$0" → "a.b.OrderService". */
    public static String userClass(String name) {
        int i = name.indexOf("$$");
        return i > 0 ? name.substring(0, i) : name;
    }

    public static String simpleName(String qualified) {
        String u = userClass(qualified);
        return u.substring(u.lastIndexOf('.') + 1);
    }

    public static String fallback() {
        String n = fromLaunchCommand(System.getProperty("sun.java.command"));
        return n != null ? n : "spring-app";
    }

    /** spring.application.name → OTEL_SERVICE_NAME → launch command. */
    public static String resolve(String springApplicationName) {
        if (springApplicationName != null && !springApplicationName.isBlank()) return springApplicationName;
        String otel = System.getProperty("otel.service.name", System.getenv("OTEL_SERVICE_NAME"));
        if (otel != null && !otel.isBlank()) return otel;
        return fallback();
    }
}
