package dev.springy.agent;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class SecuritySpansTest {
    static class BadCredentials extends org.springframework.security.core.AuthenticationException {}

    static SecuritySpans.Frame frame(String name, int pos, int before, int after, Throwable threw) {
        SecuritySpans.Frame f = new SecuritySpans.Frame(name, pos, 0, before);
        f.nanos = 1_500_000;
        f.statusAfter = after;
        f.threw = threw;
        return f;
    }

    @Test void accessDeniedFromAuthorizationFilterIsTheRejection() {
        // exit order: innermost first. AuthorizationFilter threw; ExceptionTranslationFilter answered 403.
        List<SecuritySpans.Frame> done = new ArrayList<>(List.of(
                frame("AuthorizationFilter", 3, 200, 200, new org.springframework.security.access.AccessDeniedException()),
                frame("ExceptionTranslationFilter", 2, 200, 403, null),
                frame("SecurityContextHolderFilter", 0, 200, 403, null)));
        assertArrayEquals(new String[] {"AuthorizationFilter", "AccessDeniedException"}, SecuritySpans.rejection(done));
    }

    @Test void authenticationFilterThatWritesTheResponseIsTheRejection() {
        List<SecuritySpans.Frame> done = new ArrayList<>(List.of(
                frame("BasicAuthenticationFilter", 1, 200, 401, null),
                frame("SecurityContextHolderFilter", 0, 200, 401, null)));
        assertArrayEquals(new String[] {"BasicAuthenticationFilter", "responded 401"}, SecuritySpans.rejection(done));
    }

    @Test void subclassesOfSecurityExceptionsCount() {
        assertTrue(SecuritySpans.isSecurityException(new BadCredentials()));
        assertFalse(SecuritySpans.isSecurityException(new IllegalStateException()));
    }

    @Test void aPassingRequestHasNoRejection() {
        assertNull(SecuritySpans.rejection(List.of(frame("AuthorizationFilter", 3, 200, 200, null))));
    }

    @Test void filtersAreListedOutermostFirstWithTimesAndStatuses() {
        List<SecuritySpans.Frame> done = new ArrayList<>(List.of(
                frame("AuthorizationFilter", 3, 200, 200, null), frame("CsrfFilter", 1, 200, 200, null)));
        assertEquals("[{\"n\":\"CsrfFilter\",\"ms\":1.500,\"t\":null,\"b\":200,\"s\":200},"
                + "{\"n\":\"AuthorizationFilter\",\"ms\":1.500,\"t\":null,\"b\":200,\"s\":200}]", SecuritySpans.filtersJson(done));
    }
}
