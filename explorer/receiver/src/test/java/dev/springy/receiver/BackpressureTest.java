package dev.springy.receiver;

import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class BackpressureTest {
    private static Config config(int queue, long delayMs, int maxBody) {
        return new Config("127.0.0.1", 0, queue, maxBody, 1000, Set.of("localhost", "127.0.0.1"), null, null, delayMs, 60, null, 512);
    }

    private static HttpResponse<String> post(HttpClient c, int port, String path, String type, byte[] body) throws Exception {
        return c.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .header("Content-Type", type).POST(HttpRequest.BodyPublishers.ofByteArray(body)).build(),
                HttpResponse.BodyHandlers.ofString());
    }

    @Test void fullQueueDropsAndCountsButStillAnswersFast() throws Exception {
        ReceiverMain r = new ReceiverMain(config(2, 2000, 1024));
        r.start();
        try {
            HttpClient c = HttpClient.newHttpClient();
            long t0 = System.nanoTime();
            for (int i = 0; i < 20; i++) {
                assertEquals(200, post(c, r.port(), "/v1/traces", "application/x-protobuf", new byte[0]).statusCode());
            }
            long ms = (System.nanoTime() - t0) / 1_000_000;
            var stats = r.statsJson();
            assertTrue((long) stats.get("requestsDroppedQueueFull") >= 17, stats.toString());
            assertTrue(ms < 2000, "ingest must not wait on processing, took " + ms + "ms");
        } finally { r.stop(); }
    }

    @Test void rejectsOversizeAndWrongType() throws Exception {
        ReceiverMain r = new ReceiverMain(config(8, 0, 16));
        r.start();
        try {
            HttpClient c = HttpClient.newHttpClient();
            assertEquals(413, post(c, r.port(), "/v1/traces", "application/x-protobuf", new byte[64]).statusCode());
            assertEquals(415, post(c, r.port(), "/v1/traces", "application/json", "{}".getBytes()).statusCode());
        } finally { r.stop(); }
    }

    @Test void apiRejectsForeignHostHeader() throws Exception {
        ReceiverMain r = new ReceiverMain(config(8, 0, 1024));
        r.start();
        try {
            // java.net.http forbids overriding Host, so use a raw socket.
            try (var s = new java.net.Socket("127.0.0.1", r.port())) {
                s.getOutputStream().write("GET /api/stats HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n".getBytes());
                String head = new String(s.getInputStream().readNBytes(12));
                assertEquals("HTTP/1.1 403", head);
            }
            HttpResponse<String> ok = HttpClient.newHttpClient().send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + r.port() + "/api/stats")).build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, ok.statusCode());
        } finally { r.stop(); }
    }
}
