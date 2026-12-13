package dev.springy.receiver;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Sanitizes attributes at ingest, before anything is stored. The agent already sanitizes SQL;
 * we repeat it here so a misconfigured agent cannot leak values into our store.
 */
public final class Redactor {
    public static final String REDACTED = "[redacted]";

    private static final Pattern SENSITIVE_KEY = Pattern.compile(
            "(authorization|cookie|set-cookie|password|passwd|secret|token|api[-_.]?key|credential|session)",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern SQL_STRING = Pattern.compile("'(?:[^']|'')*'");
    private static final Pattern SQL_NUMBER = Pattern.compile("(?<![\\w.$])-?\\d+(?:\\.\\d+)?(?![\\w.])");

    private Redactor() {}

    /** @return the value to store, or {@code null} to drop the attribute entirely. */
    public static String sanitize(String key, String value) {
        if (value == null) return null;
        String k = key.toLowerCase(Locale.ROOT);
        if (k.startsWith("http.request.header.") || k.startsWith("http.response.header.")) {
            return SENSITIVE_KEY.matcher(k).find() ? REDACTED : value;
        }
        if (k.equals("url.query")) return REDACTED;
        if (k.equals("url.full") || k.equals("http.url") || k.equals("http.target")) return stripQuery(value);
        if (k.equals("db.statement") || k.equals("db.query.text")) return sanitizeSql(value);
        if (SENSITIVE_KEY.matcher(k).find()) return REDACTED;
        return value;
    }

    static String stripQuery(String url) {
        int q = url.indexOf('?');
        return q < 0 ? url : url.substring(0, q) + "?" + REDACTED;
    }

    static String sanitizeSql(String sql) {
        String s = SQL_STRING.matcher(sql).replaceAll("?");
        return SQL_NUMBER.matcher(s).replaceAll("?");
    }
}
