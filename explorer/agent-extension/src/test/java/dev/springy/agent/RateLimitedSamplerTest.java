package dev.springy.agent;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class RateLimitedSamplerTest {
    @Test void keepsEverythingAtDevPace() {
        RateLimitedSampler s = new RateLimitedSampler(50);
        long t = System.nanoTime();
        for (int i = 0; i < 1000; i++) { t += 100_000_000L; assertTrue(s.tryAcquire(t)); } // 10 req/s
    }

    @Test void capsAFlood() {
        RateLimitedSampler s = new RateLimitedSampler(50);
        long t = System.nanoTime();
        int kept = 0;
        for (int i = 0; i < 20_000; i++) { t += 100_000L; if (s.tryAcquire(t)) kept++; } // 10k req/s for 2 s
        assertTrue(kept >= 140 && kept <= 160, "burst 50 + 2 s x 50/s, got " + kept);
    }

    @Test void ownUploadsAreNeverTraced() {
        assertTrue(RateLimitedSampler.isOwnUpload("http://receiver:47318/v1/jvm-events"));
        assertTrue(RateLimitedSampler.isOwnUpload("http://receiver:47318/v1/spring-metadata"));
        assertFalse(RateLimitedSampler.isOwnUpload("http://inventory:8080/api/stock"));
        assertFalse(RateLimitedSampler.isOwnUpload(null));
    }
}
