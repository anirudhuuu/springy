package dev.springy.receiver;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class RedactorTest {
    @Test void sensitiveKeysAreRedacted() {
        assertEquals(Redactor.REDACTED, Redactor.sanitize("http.request.header.authorization", "Bearer abc"));
        assertEquals(Redactor.REDACTED, Redactor.sanitize("http.request.header.cookie", "JSESSIONID=1"));
        assertEquals(Redactor.REDACTED, Redactor.sanitize("app.api_key", "k"));
        assertEquals(Redactor.REDACTED, Redactor.sanitize("db.password", "p"));
        assertEquals("application/json", Redactor.sanitize("http.request.header.content-type", "application/json"));
    }

    @Test void queryStringsAreStripped() {
        assertEquals("http://x/api?" + Redactor.REDACTED, Redactor.sanitize("url.full", "http://x/api?token=secret"));
        assertEquals("http://x/api", Redactor.sanitize("url.full", "http://x/api"));
        assertEquals(Redactor.REDACTED, Redactor.sanitize("url.query", "token=secret"));
    }

    @Test void sqlLiteralsAreMasked() {
        assertEquals("select * from users where email=? and age>? and t1.id=?",
                Redactor.sanitize("db.query.text", "select * from users where email='a@b.com' and age>42 and t1.id=7"));
        assertEquals("insert into items (name) values (?)",
                Redactor.sanitize("db.statement", "insert into items (name) values ('it''s')"));
        assertEquals("select col1 from t2", Redactor.sanitize("db.statement", "select col1 from t2"));
    }

    @Test void ordinaryValuesPass() {
        assertEquals("/api/items", Redactor.sanitize("http.route", "/api/items"));
    }

    @Test void freeTextIsScrubbed() {
        String msg = "Card 4111 1111 1111 1111 declined for bob@example.com, token=sk_live_abc123 Bearer eyJhbGciOi.eyJzdWIi.sig_x9";
        String out = Redactor.sanitize("exception.message", msg);
        assertFalse(out.contains("4111"), out);
        assertFalse(out.contains("bob@example.com"), out);
        assertFalse(out.contains("sk_live_abc123"), out);
        assertFalse(out.contains("eyJ"), out);
        assertTrue(out.startsWith("Card [number] declined"), out);
    }

    @Test void stackTracesKeepTheirShape() {
        String st = "java.lang.IllegalStateException: boom password=hunter2\n\tat com.x.Foo.bar(Foo.java:42)\nCaused by: java.sql.SQLException: timeout";
        String out = Redactor.sanitize("exception.stacktrace", st);
        assertFalse(out.contains("hunter2"));
        assertTrue(out.contains("com.x.Foo.bar(Foo.java:42)"));
        assertTrue(out.contains("Caused by: java.sql.SQLException: timeout"));
        assertEquals("GET /api/items/{id}", Redactor.sanitize("http.route", "GET /api/items/{id}"));
    }

    @Test void compoundSecretNamesAreScrubbed() {
        String out = Redactor.scrubText("failed (gatewayToken=LEAK1) dbPassword: LEAK2 x_api_key=LEAK3 refresh-token=\"LEAK4\"");
        for (String leak : new String[]{"LEAK1", "LEAK2", "LEAK3", "LEAK4"}) assertFalse(out.contains(leak), out);
        assertTrue(out.contains("gatewayToken=[redacted])"), out);
    }

    @Test void moreHeaderAndKeyVariantsAreRedacted() {
        for (String h : new String[]{"x-api-key", "proxy-authorization", "set-cookie", "x-auth-token", "x-session-id"})
            assertEquals(Redactor.REDACTED, Redactor.sanitize("http.response.header." + h, "v"), h);
        assertEquals(Redactor.REDACTED, Redactor.sanitize("spring.datasource.password", "p"));
        assertEquals(Redactor.REDACTED, Redactor.sanitize("client.secret", "p"));
    }

    @Test void jsonAndFormSecretsAreScrubbed() {
        String out = Redactor.scrubText("body {\"password\":\"LEAK1\",\"apiKey\": \"LEAK2\"} form access_key=LEAK3&x=1");
        for (String l : new String[]{"LEAK1", "LEAK2", "LEAK3"}) assertFalse(out.contains(l), out);
    }

    @Test void sqlCommentsAndNumbersInStringsAreMasked() {
        String out = Redactor.sanitize("db.query.text", "select * from t where ssn = '123-45-6789' and card = 4111111111111111");
        assertFalse(out.contains("6789"), out);
        assertFalse(out.contains("4111"), out);
    }

    @Test void nullAndEmptyAreSafe() {
        assertNull(Redactor.sanitize("anything", null));
        assertEquals("", Redactor.sanitize("exception.message", ""));
        assertNull(Redactor.scrubText(null));
    }
}
