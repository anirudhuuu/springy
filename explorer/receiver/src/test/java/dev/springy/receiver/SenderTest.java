package dev.springy.receiver;

import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class SenderTest {
    private HttpServer app;
    private final AtomicReference<com.sun.net.httpserver.Headers> seenHeaders = new AtomicReference<>();
    private final AtomicReference<String> seenBody = new AtomicReference<>();
    private final AtomicReference<String> seenMethod = new AtomicReference<>();

    @BeforeEach void startApp() throws IOException {
        app = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        app.createContext("/echo", ex -> {
            seenHeaders.set(ex.getRequestHeaders());
            seenMethod.set(ex.getRequestMethod());
            seenBody.set(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] b = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.getResponseHeaders().set("X-Thing", "42");
            ex.sendResponseHeaders(201, b.length);
            ex.getResponseBody().write(b);
            ex.close();
        });
        app.createContext("/bin", ex -> {
            ex.getResponseHeaders().set("Content-Type", "image/png");
            ex.sendResponseHeaders(200, 3);
            ex.getResponseBody().write(new byte[] {1, 2, 3});
            ex.close();
        });
        app.start();
    }

    @AfterEach void stopApp() { app.stop(0); }

    private String url(String path) { return "http://127.0.0.1:" + app.getAddress().getPort() + path; }

    private static JsonNode req(String json) throws IOException { return ReceiverMain.JSON.readTree(json); }

    @Test void onlyLoopbackTargetsAreAllowed() throws Exception {
        for (String ok : List.of("http://localhost:8080/x", "http://127.0.0.1:1/x", "http://[::1]:8080/x", "https://api.localhost/x", "http://127.5.5.5/x"))
            assertDoesNotThrow(() -> Sender.checkTarget(ok), ok);
        for (String bad : List.of("http://example.com/x", "http://10.0.0.5/x", "http://192.168.1.2/x", "http://169.254.169.254/latest",
                "http://localhost.evil.com/x", "ftp://localhost/x", "file:///etc/passwd", "localhost:8080", "", "http:///x", "http://0.0.0.0/x"))
            assertThrows(Sender.Refused.class, () -> Sender.checkTarget(bad), bad);
    }

    @Test void sendsMethodHeadersAndBodyAndReturnsTheResponse() throws Exception {
        Map<String, Object> r = Sender.send(req("{\"method\":\"post\",\"url\":\"" + url("/echo") + "\","
                + "\"headers\":{\"X-Custom\":\"abc\",\"Content-Type\":\"application/json\"},\"body\":\"{\\\"a\\\":1}\"}"));
        assertEquals(201, r.get("status"));
        assertEquals("{\"ok\":true}", r.get("body"));
        assertEquals("POST", seenMethod.get());
        assertEquals("{\"a\":1}", seenBody.get());
        assertEquals("abc", seenHeaders.get().getFirst("X-custom"));
        @SuppressWarnings("unchecked") Map<String, String> hs = (Map<String, String>) r.get("headers");
        assertEquals("42", hs.get("x-thing"));
        assertTrue((Double) r.get("durationMs") >= 0);
    }

    @Test void addsATraceparentAndReportsItsTraceId() throws Exception {
        Map<String, Object> r = Sender.send(req("{\"method\":\"GET\",\"url\":\"" + url("/echo") + "\"}"));
        String traceId = (String) r.get("traceId");
        assertTrue(traceId.matches("[0-9a-f]{32}"), traceId);
        assertTrue(seenHeaders.get().getFirst("traceparent").matches("00-" + traceId + "-[0-9a-f]{16}-01"));
    }

    @Test void respectsAnExplicitTraceparent() throws Exception {
        String tp = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
        Map<String, Object> r = Sender.send(req("{\"method\":\"GET\",\"url\":\"" + url("/echo") + "\",\"headers\":{\"traceparent\":\"" + tp + "\"}}"));
        assertNull(r.get("traceId"));
        assertEquals(tp, seenHeaders.get().getFirst("traceparent"));
    }

    @Test void getNeverSendsABodyAndRestrictedHeadersAreIgnored() throws Exception {
        Map<String, Object> r = Sender.send(req("{\"method\":\"GET\",\"url\":\"" + url("/echo") + "\",\"headers\":{\"Host\":\"evil\",\"Content-Length\":\"9\"},\"body\":\"nope\"}"));
        assertEquals("", seenBody.get());
        assertEquals(List.of("Host", "Content-Length"), r.get("ignoredHeaders"));
    }

    @Test void binaryResponsesAreNotInlined() throws Exception {
        Map<String, Object> r = Sender.send(req("{\"method\":\"GET\",\"url\":\"" + url("/bin") + "\"}"));
        assertEquals(true, r.get("binary"));
        assertNull(r.get("body"));
        assertEquals(3, r.get("bodyBytes"));
    }

    @Test void aClosedPortIsReportedNotThrown() throws Exception {
        int port = app.getAddress().getPort();
        app.stop(0);
        Map<String, Object> r = Sender.send(req("{\"method\":\"GET\",\"url\":\"http://127.0.0.1:" + port + "/x\"}"));
        assertTrue(((String) r.get("error")).startsWith("Connection refused"), String.valueOf(r.get("error")));
        app = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0); // so @AfterEach has something to stop
    }

    @Test void unsupportedMethodsAreRefused() {
        assertThrows(Sender.Refused.class, () -> Sender.send(req("{\"method\":\"TRACE\",\"url\":\"" + url("/echo") + "\"}")));
    }
}
