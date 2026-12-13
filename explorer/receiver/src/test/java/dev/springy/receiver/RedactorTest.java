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
}
