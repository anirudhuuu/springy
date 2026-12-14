package dev.springy.receiver;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/** The read-only demo: it serves what it was given and accepts nothing that would change it. */
class DemoModeTest {
    @TempDir Path recording;
    private ReceiverMain receiver;
    private final HttpClient client = HttpClient.newHttpClient();

    @BeforeEach void start() throws IOException {
        receiver = new ReceiverMain(new Config("127.0.0.1", 0, 8, 1024, 1000, Set.of("localhost", "127.0.0.1"),
                null, null, 0, 0, recording.toString(), 512, true));
        receiver.start();
    }

    @AfterEach void stop() { receiver.stop(); }

    private HttpResponse<String> call(String method, String path) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + receiver.port() + path));
        b = switch (method) {
            case "POST" -> b.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString("{}"));
            case "DELETE" -> b.DELETE();
            default -> b.GET();
        };
        return client.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test void refusesIngest() throws Exception {
        assertEquals(403, call("POST", "/v1/traces").statusCode());
        assertEquals(403, call("POST", "/v1/spring-metadata").statusCode());
    }

    @Test void refusesTheTryItProxy() throws Exception {
        assertEquals(404, call("POST", "/api/send").statusCode());
    }

    @Test void refusesDeletes() throws Exception {
        assertEquals(403, call("DELETE", "/api/data").statusCode());
        assertEquals(403, call("DELETE", "/api/traces").statusCode());
    }

    @Test void statsSayItIsADemo() throws Exception {
        HttpResponse<String> r = call("GET", "/api/stats");
        assertEquals(200, r.statusCode());
        assertTrue(r.body().contains("\"demo\":true"), r.body());
    }

    @Test void answersAnyHostName() throws Exception {
        // A public host name (for example a hosting provider's domain) must not be refused.
        // The HTTP client won't send a Host header, so this one goes over a raw socket.
        try (java.net.Socket s = new java.net.Socket("127.0.0.1", receiver.port())) {
            s.getOutputStream().write(("GET /api/stats HTTP/1.1\r\nHost: springy-demo.example.app\r\nConnection: close\r\n\r\n")
                    .getBytes(java.nio.charset.StandardCharsets.US_ASCII));
            String status = new String(s.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8).split("\r\n")[0];
            assertTrue(status.contains(" 200 "), status);
        }
    }
}
