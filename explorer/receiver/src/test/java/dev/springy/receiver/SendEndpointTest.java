package dev.springy.receiver;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;

import static org.junit.jupiter.api.Assertions.*;

/** The /api/send endpoint over real HTTP: what it relays, what it refuses, and how it says so. */
class SendEndpointTest {
    private ReceiverMain receiver;
    private HttpServer app;
    private final HttpClient client = HttpClient.newHttpClient();

    @BeforeEach void start() throws IOException {
        receiver = new ReceiverMain(new Config("127.0.0.1", 0, 8, 1024, 1000, Set.of("localhost", "127.0.0.1"), null, null, 0, 60, null, 512));
        receiver.start();
        app = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        app.setExecutor(Executors.newCachedThreadPool());
        app.createContext("/hello", ex -> {
            byte[] b = "hi".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "text/plain");
            ex.sendResponseHeaders(418, b.length);
            ex.getResponseBody().write(b);
            ex.close();
        });
        app.createContext("/slow", ex -> {
            try { Thread.sleep(1500); } catch (InterruptedException ignored) { }
            ex.sendResponseHeaders(204, -1);
            ex.close();
        });
        app.start();
    }

    @AfterEach void stop() { receiver.stop(); app.stop(0); }

    private HttpResponse<String> send(String contentType, String origin, String body) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + receiver.port() + "/api/send"))
                .header("Content-Type", contentType).POST(HttpRequest.BodyPublishers.ofString(body));
        if (origin != null) b.header("Origin", origin);
        return client.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    private String target(String path) { return "http://127.0.0.1:" + app.getAddress().getPort() + path; }

    @Test void relaysTheAppsResponse() throws Exception {
        HttpResponse<String> r = send("application/json", null, "{\"method\":\"GET\",\"url\":\"" + target("/hello") + "\"}");
        assertEquals(200, r.statusCode());
        var json = ReceiverMain.JSON.readTree(r.body());
        assertEquals(418, json.get("status").asInt());
        assertEquals("hi", json.get("body").asText());
        assertEquals(32, json.get("traceId").asText().length());
    }

    @Test void refusesNonLocalTargetsWithAReadableReason() throws Exception {
        for (String url : List.of("http://example.com/", "http://169.254.169.254/latest/meta-data", "http://10.0.0.1/", "file:///etc/passwd")) {
            HttpResponse<String> r = send("application/json", null, "{\"method\":\"GET\",\"url\":\"" + url + "\"}");
            assertEquals(400, r.statusCode(), url);
            assertTrue(ReceiverMain.JSON.readTree(r.body()).get("error").asText().length() > 10, r.body());
        }
    }

    @Test void aBrowserPageOnAnotherSiteCannotUseIt() throws Exception {
        String ok = "{\"method\":\"GET\",\"url\":\"" + target("/hello") + "\"}";
        assertEquals(403, send("text/plain", null, ok).statusCode(), "a simple cross-site POST is text/plain");
        assertEquals(403, send("application/json", "http://evil.example", ok).statusCode());
        assertEquals(403, send("application/json", "null", ok).statusCode());
        assertEquals(200, send("application/json", "http://127.0.0.1:" + receiver.port(), ok).statusCode());
        assertEquals(200, send("application/json", "http://localhost:5173", ok).statusCode(), "the Vite dev server");
    }

    @Test void badInputIsAnswered() throws Exception {
        assertEquals(400, send("application/json", null, "not json").statusCode());
        HttpResponse<String> get = client.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + receiver.port() + "/api/send")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(405, get.statusCode());
    }

    @Test void slowAppsCannotUseUpAllThePoolOrTheIngestThreads() throws Exception {
        String slow = "{\"method\":\"GET\",\"url\":\"" + target("/slow") + "\"}";
        List<Thread> threads = new ArrayList<>();
        List<Integer> codes = java.util.Collections.synchronizedList(new ArrayList<>());
        for (int i = 0; i < 6; i++) {
            Thread t = new Thread(() -> { try { codes.add(send("application/json", null, slow).statusCode()); } catch (Exception e) { codes.add(-1); } });
            threads.add(t);
            t.start();
        }
        Thread.sleep(300);
        long t0 = System.nanoTime();
        assertEquals(200, client.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + receiver.port() + "/api/stats")).build(), HttpResponse.BodyHandlers.ofString()).statusCode());
        assertTrue((System.nanoTime() - t0) / 1_000_000 < 500, "the receiver must keep answering while sends are in flight");
        for (Thread t : threads) t.join();
        assertEquals(4, codes.stream().filter(c -> c == 200).count(), codes.toString());
        assertEquals(2, codes.stream().filter(c -> c == 429).count(), codes.toString());
    }
}
