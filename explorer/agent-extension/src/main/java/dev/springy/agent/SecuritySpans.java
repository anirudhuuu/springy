package dev.springy.agent;

import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.Tracer;
import io.opentelemetry.context.Scope;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * One span per request for the whole Spring Security filter chain. Each filter's name, time, exception and
 * response status are kept on that span (not as 15 nested spans), so the request waterfall stays readable.
 * Never records the principal's name, credentials or exception messages.
 */
final class SecuritySpans {
    static final boolean ENABLED =
            !"false".equalsIgnoreCase(System.getProperty("springy.security.spans", System.getenv("SPRINGY_SECURITY_SPANS")));

    private static final AttributeKey<String> KIND = AttributeKey.stringKey("springy.kind");
    private static final ThreadLocal<State> CURRENT = new ThreadLocal<>();
    private static final Set<String> SECURITY_EXCEPTIONS = Set.of(
            "org.springframework.security.access.AccessDeniedException",
            "org.springframework.security.core.AuthenticationException");
    private static final Set<String> DECISION_FILTERS = Set.of("AuthorizationFilter", "FilterSecurityInterceptor");

    private static volatile Tracer tracer;
    private static volatile Field fFilters, fSize, fPos;
    private static volatile Method getStatus;

    private SecuritySpans() {}

    static final class Frame {
        final String name;
        final int pos;
        final long startNanos;
        final int statusBefore;
        Object filter;
        Object request;
        long nanos;
        int statusAfter;
        Throwable threw;

        Frame(String name, int pos, long startNanos, int statusBefore) {
            this.name = name; this.pos = pos; this.startNanos = startNanos; this.statusBefore = statusBefore;
        }
    }

    static final class State {
        final Span span;
        final Scope scope;
        final List<Frame> done = new ArrayList<>(); // in exit order: innermost filters first
        String rule;
        /** The request got through every filter and reached the servlet: any 4xx/5xx after that is the app's, not security's. */
        boolean reachedApp;
        String authType;
        Boolean authenticated;
        Boolean anonymous;
        List<String> authorities;

        State(Span span, Scope scope) { this.span = span; this.scope = scope; }
    }

    static final class Token {
        final State state;
        final Frame frame;
        final boolean root;
        final Object response;

        Token(State state, Frame frame, boolean root, Object response) {
            this.state = state; this.frame = frame; this.root = root; this.response = response;
        }
    }

    static Object begin(Object chain, Object response, Object request) throws Exception {
        if (!ENABLED) return null;
        if (fFilters == null) {
            Class<?> c = chain.getClass();
            Field a = c.getDeclaredField("additionalFilters"), b = c.getDeclaredField("size"), p = c.getDeclaredField("currentPosition");
            a.setAccessible(true); b.setAccessible(true); p.setAccessible(true);
            fSize = b; fPos = p; fFilters = a;
        }
        List<?> filters = (List<?>) fFilters.get(chain);
        int size = fSize.getInt(chain), pos = fPos.getInt(chain);
        if (filters == null || pos >= size || pos >= filters.size()) { // end of the security chain: servlet next
            State cur = CURRENT.get();
            if (cur != null && pos >= size) cur.reachedApp = true;
            return null;
        }
        Object filter = filters.get(pos);
        String name = AppNames.simpleName(filter.getClass().getName());

        State st = CURRENT.get();
        boolean root = st == null;
        if (root) {
            String dispatch = dispatcherType(request);
            boolean error = "ERROR".equals(dispatch);
            Span span = tracer().spanBuilder(error ? "Spring Security filter chain (error dispatch)" : "Spring Security filter chain")
                    .setAttribute(KIND, "security").setAttribute("spring.security.dispatch", dispatch == null ? "REQUEST" : dispatch)
                    .startSpan();
            st = new State(span, span.makeCurrent());
            CURRENT.set(st);
        }
        if (DECISION_FILTERS.contains(name) && st.authenticated == null) snapshotAuthentication(st, filter);
        Frame frame = new Frame(name, pos, System.nanoTime(), status(response));
        frame.filter = filter;
        frame.request = request;
        return new Token(st, frame, root, response);
    }

    static void end(Token t, Throwable thrown) {
        Frame f = t.frame;
        f.nanos = System.nanoTime() - f.startNanos;
        f.statusAfter = status(t.response);
        f.threw = thrown;
        if (thrown != null && DECISION_FILTERS.contains(f.name) && isSecurityException(thrown)) {
            t.state.rule = describeRule(f.filter, f.request);
        }
        f.filter = null;
        f.request = null;
        t.state.done.add(f);
        if (!t.root) return;
        CURRENT.remove();
        State st = t.state;
        try {
            st.span.setAttribute("spring.security.filter_count", st.done.size());
            st.span.setAttribute("spring.security.filters", filtersJson(st.done));
            st.span.setAttribute("spring.security.status", (long) f.statusAfter);
            st.span.setAttribute("spring.security.passed", st.reachedApp);
            String[] why = st.reachedApp ? null : rejection(st.done);
            if (why != null) {
                st.span.setAttribute("spring.security.rejected_by", why[0]);
                st.span.setAttribute("spring.security.rejected_reason", why[1]);
            }
            if (st.rule != null) st.span.setAttribute("spring.security.rule", st.rule);
            if (st.authenticated != null) {
                st.span.setAttribute("spring.security.authenticated", st.authenticated);
                st.span.setAttribute("spring.security.anonymous", Boolean.TRUE.equals(st.anonymous));
                if (st.authType != null) st.span.setAttribute("spring.security.auth_type", st.authType);
                if (st.authorities != null) st.span.setAttribute("spring.security.authorities", String.join(",", st.authorities));
            }
        } finally {
            st.scope.close();
            st.span.end();
        }
    }

    /** [filter, reason] for the innermost filter that refused the request, or null if none did. */
    static String[] rejection(List<Frame> doneInnermostFirst) {
        for (Frame f : doneInnermostFirst) {
            if (f.threw != null && isSecurityException(f.threw)) return new String[] {f.name, f.threw.getClass().getSimpleName()};
        }
        for (Frame f : doneInnermostFirst) {
            if (f.statusBefore < 400 && f.statusAfter >= 400) return new String[] {f.name, "responded " + f.statusAfter};
        }
        return null;
    }

    static boolean isSecurityException(Throwable t) {
        for (Class<?> c = t.getClass(); c != null; c = c.getSuperclass()) {
            if (SECURITY_EXCEPTIONS.contains(c.getName())) return true;
        }
        return false;
    }

    /** Chain order (outermost first): [{"n":name,"ms":time,"t":exception|null,"b":statusBefore,"s":statusAfter}]. */
    static String filtersJson(List<Frame> done) {
        List<Frame> ordered = new ArrayList<>(done);
        ordered.sort(Comparator.comparingInt(f -> f.pos));
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < ordered.size(); i++) {
            Frame f = ordered.get(i);
            if (i > 0) sb.append(',');
            sb.append("{\"n\":\"").append(f.name.replace("\\", "").replace("\"", ""))
                    .append("\",\"ms\":").append(String.format(Locale.ROOT, "%.3f", f.nanos / 1e6))
                    .append(",\"t\":").append(f.threw == null ? "null" : "\"" + f.threw.getClass().getSimpleName() + "\"")
                    .append(",\"b\":").append(f.statusBefore).append(",\"s\":").append(f.statusAfter).append('}');
        }
        return sb.append(']').toString();
    }

    private static void snapshotAuthentication(State st, Object filter) {
        try {
            Class<?> holder = Class.forName("org.springframework.security.core.context.SecurityContextHolder", false,
                    filter.getClass().getClassLoader());
            Object ctx = holder.getMethod("getContext").invoke(null);
            Object auth = MetadataCollector.call(ctx, "getAuthentication");
            if (auth == null) {
                st.authenticated = false;
                st.anonymous = false;
                return;
            }
            String type = AppNames.simpleName(auth.getClass().getName());
            st.authType = type;
            st.anonymous = type.contains("Anonymous");
            st.authenticated = Boolean.TRUE.equals(MetadataCollector.call(auth, "isAuthenticated")) && !st.anonymous;
            Collection<?> granted = (Collection<?>) MetadataCollector.call(auth, "getAuthorities");
            List<String> names = new ArrayList<>();
            if (granted != null) {
                for (Object g : granted) {
                    if (names.size() >= 20) break;
                    names.add(String.valueOf(MetadataCollector.call(g, "getAuthority")));
                }
            }
            st.authorities = names;
        } catch (Throwable ignored) { }
    }

    /** The URL rule that denied the request, e.g. "Mvc [pattern='/api/admin/**'] -> AuthorityAuthorizationManager[...]". Best effort. */
    private static String describeRule(Object filter, Object request) {
        try {
            Object mgr = MetadataCollector.call(filter, "getAuthorizationManager");
            if (mgr == null) return null;
            if (!mgr.getClass().getName().endsWith("RequestMatcherDelegatingAuthorizationManager")) return clip(String.valueOf(mgr));
            Field mappings = mgr.getClass().getDeclaredField("mappings");
            mappings.setAccessible(true);
            for (Object entry : (List<?>) mappings.get(mgr)) {
                Object matcher = MetadataCollector.call(entry, "getRequestMatcher");
                if (Boolean.TRUE.equals(MetadataCollector.call(matcher, "matches", request))) {
                    return clip(matcher + " -> " + MetadataCollector.call(entry, "getEntry"));
                }
            }
        } catch (Throwable ignored) { }
        return null;
    }

    private static String clip(String s) { return s.length() > 300 ? s.substring(0, 300) : s; }

    private static volatile Method getDispatcherType;

    private static String dispatcherType(Object request) {
        try {
            Method m = getDispatcherType;
            if (m == null) {
                m = Class.forName("jakarta.servlet.ServletRequest", false, request.getClass().getClassLoader())
                        .getMethod("getDispatcherType");
                getDispatcherType = m;
            }
            return String.valueOf(m.invoke(request));
        } catch (Throwable e) {
            return null;
        }
    }

    private static int status(Object response) {
        try {
            Method m = getStatus;
            if (m == null) {
                m = Class.forName("jakarta.servlet.http.HttpServletResponse", false, response.getClass().getClassLoader())
                        .getMethod("getStatus");
                getStatus = m;
            }
            return (Integer) m.invoke(response);
        } catch (Throwable e) {
            return 0;
        }
    }

    private static Tracer tracer() {
        Tracer t = tracer;
        if (t == null) tracer = t = GlobalOpenTelemetry.getTracer("springy-spring", "0.1.0");
        return t;
    }
}
