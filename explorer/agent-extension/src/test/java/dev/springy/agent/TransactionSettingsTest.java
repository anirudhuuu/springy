package dev.springy.agent;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class TransactionSettingsTest {
    @Test void propagationNamesMatchSpringConstants() {
        assertEquals("REQUIRED", SpringSpans.PROPAGATION[0]);
        assertEquals("REQUIRES_NEW", SpringSpans.PROPAGATION[3]);
        assertEquals("NESTED", SpringSpans.PROPAGATION[6]);
    }

    @Test void isolationNamesMatchSpringConstants() {
        assertEquals("DEFAULT", SpringSpans.isolationName(-1));
        assertEquals("READ_COMMITTED", SpringSpans.isolationName(2));
        assertEquals("SERIALIZABLE", SpringSpans.isolationName(8));
    }
}
