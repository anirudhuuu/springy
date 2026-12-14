package dev.springy.receiver;

import com.fasterxml.jackson.databind.JsonNode;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.*;

/**
 * The "Try it" request: sends one HTTP request from the explorer to an app on this machine, so the
 * browser UI avoids CORS and the agent in the app traces the call. Only loopback targets are allowed,
 * so the explorer can never be used as a general-purpose proxy.
 */
final class Sender {
    static final int MAX_BODY_BYTES = 1 << 20;
    private static final Set<String> METHODS = Set.of("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS");
    private static final Set<String> CONTROLLED_HEADERS =
            Set.of("host", "content-length", "connection", "expect", "upgrade", "transfer-encoding");
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final HttpClient CLIENT = HttpClient.newBuilder()
            .followRedirects(HttpClient.Redirect.NEVER)
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    private Sender() {}

    /** Thrown for a request we refuse to send; the message is shown to the user. */
    static final class Refused extends Exception {
        Refused(String message) { super(message); }
    }

    /** Only localhost, *.localhost and loopback IP literals; never a name that needs DNS. */
    static URI checkTarget(String url) throws Refused {
        URI uri;
        try { uri = URI.create(url == null ? "" : url.trim()); } catch (IllegalArgumentException e) { throw new Refused("not a valid URL"); }
        String scheme = uri.getScheme();
        if (scheme == null || !(scheme.equals("http") || scheme.equals("https"))) throw new Refused("URL must start with http:// or https://");
        String host = uri.getHost();
        if (host == null) throw new Refused("URL has no host");
        String h = host.toLowerCase(Locale.ROOT);
        boolean literal = h.matches("[0-9.]+") || h.startsWith("[");
        boolean ok;
        if (literal) {
            try { ok = InetAddress.getByName(h).isLoopbackAddress(); } catch (IOException e) { ok = false; }
        } else {
            ok = h.equals("localhost") || h.endsWith(".localhost");
        }
        if (!ok) throw new Refused("Springy only sends to apps on this machine (localhost, 127.0.0.1, [::1]); got " + host);
        return uri;
    }

    static String newTraceId() { return randomHex(16); }

    static String traceparent(String traceId) { return "00-" + traceId + "-" + randomHex(8) + "-01"; }

    private static String randomHex(int bytes) {
        byte[] b = new byte[bytes];
        do { RANDOM.nextBytes(b); } while (allZero(b));
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    private static boolean allZero(byte[] b) {
        for (byte x : b) if (x != 0) return false;
        return true;
    }

    static boolean isText(String contentType) {
        if (contentType == null || contentType.isBlank()) return true;
        String t = contentType.toLowerCase(Locale.ROOT);
        return t.startsWith("text/") || t.contains("json") || t.contains("xml") || t.contains("javascript")
                || t.contains("x-www-form-urlencoded") || t.contains("yaml") || t.contains("html");
    }

    /** Performs the request described by {@code req} ({method, url, headers, body}); blocks until it completes. */
    static Map<String, Object> send(JsonNode req) throws Refused {
        String method = req.path("method").asText("GET").toUpperCase(Locale.ROOT);
        if (!METHODS.contains(method)) throw new Refused("unsupported method " + method);
        URI uri = checkTarget(req.path("url").asText(null));

        HttpRequest.Builder b = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(30));
        boolean hasTraceparent = false;
        List<String> ignored = new ArrayList<>();
        JsonNode headers = req.path("headers");
        for (Iterator<Map.Entry<String, JsonNode>> it = headers.fields(); it.hasNext(); ) {
            Map.Entry<String, JsonNode> h = it.next();
            String name = h.getKey().trim();
            if (name.isEmpty()) continue;
            if (CONTROLLED_HEADERS.contains(name.toLowerCase(Locale.ROOT))) { ignored.add(name); continue; }
            try {
                b.header(name, h.getValue().asText());
                if (name.equalsIgnoreCase("traceparent")) hasTraceparent = true;
            } catch (IllegalArgumentException e) {
                ignored.add(name);
            }
        }
        String traceId = null;
        if (!hasTraceparent) {
            traceId = newTraceId();
            b.header("traceparent", traceparent(traceId));
        }
        String body = req.path("body").isNull() ? null : req.path("body").asText(null);
        boolean sendsBody = body != null && !body.isEmpty() && !method.equals("GET") && !method.equals("HEAD");
        b.method(method, sendsBody ? HttpRequest.BodyPublishers.ofString(body) : HttpRequest.BodyPublishers.noBody());

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("traceId", traceId);
        if (!ignored.isEmpty()) out.put("ignoredHeaders", ignored);
        long t0 = System.nanoTime();
        try {
            HttpResponse<InputStream> resp = CLIENT.send(b.build(), HttpResponse.BodyHandlers.ofInputStream());
            byte[] raw;
            try (InputStream in = resp.body()) { raw = in.readNBytes(MAX_BODY_BYTES + 1); }
            out.put("durationMs", (System.nanoTime() - t0) / 1_000_000.0);
            out.put("status", resp.statusCode());
            Map<String, String> hs = new LinkedHashMap<>();
            resp.headers().map().forEach((k, v) -> hs.put(k, String.join(", ", v)));
            out.put("headers", hs);
            String type = resp.headers().firstValue("content-type").orElse(null);
            boolean truncated = raw.length > MAX_BODY_BYTES;
            int len = Math.min(raw.length, MAX_BODY_BYTES);
            out.put("bodyBytes", len);
            out.put("truncated", truncated);
            if (isText(type)) out.put("body", new String(raw, 0, len, StandardCharsets.UTF_8));
            else { out.put("body", null); out.put("binary", true); }
        } catch (java.net.http.HttpTimeoutException e) {
            out.put("error", "The app did not answer within 30 seconds.");
        } catch (IOException e) {
            String m = e.getMessage();
            boolean refused = e instanceof java.net.ConnectException;
            out.put("error", refused ? "Connection refused: nothing is listening at " + uri.getHost() + ":" + (uri.getPort() > 0 ? uri.getPort() : (uri.getScheme().equals("https") ? 443 : 80))
                    : "Request failed: " + (m == null ? e.getClass().getSimpleName() : m));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            out.put("error", "Interrupted");
        }
        return out;
    }
}
