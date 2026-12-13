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

    // Free-text scrubbing for exception messages, stack traces and status messages. Apps put
    // user input in these (e.g. "invalid card 4111..."), and no attribute key tells us so.
    private static final Pattern JWT = Pattern.compile("\\beyJ[\\w-]+\\.[\\w-]+\\.[\\w-]+");
    private static final Pattern AUTH_SCHEME = Pattern.compile("(?i)\\b(bearer|basic)\\s+[\\w\\-.~+/=]{6,}");
    private static final Pattern KEY_VALUE = Pattern.compile(
            "(?i)\\b([\\w.-]*(?:password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|authorization|cookie))(\"?\\s*[=:]\\s*\"?)[^\\s,;&\"'})]+");
    private static final Pattern EMAIL = Pattern.compile("[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+");
    private static final Pattern LONG_NUMBER = Pattern.compile("(?<![\\w.])\\d(?:[ -]?\\d){12,18}(?![\\w.])");

    private Redactor() {}

    /** True for keys whose values are free text that may contain user input. */
    public static boolean isFreeText(String key) {
        String k = key.toLowerCase(Locale.ROOT);
        return k.startsWith("exception.") || k.endsWith(".message") || k.equals("message") || k.equals("log.body");
    }

    /** Masks secrets, emails and card-like numbers inside free text. */
    public static String scrubText(String text) {
        if (text == null) return null;
        String s = JWT.matcher(text).replaceAll(REDACTED);
        s = AUTH_SCHEME.matcher(s).replaceAll("$1 " + REDACTED);
        s = KEY_VALUE.matcher(s).replaceAll("$1$2" + REDACTED);
        s = EMAIL.matcher(s).replaceAll("[email]");
        return LONG_NUMBER.matcher(s).replaceAll("[number]");
    }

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
        if (isFreeText(k)) return scrubText(value);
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
