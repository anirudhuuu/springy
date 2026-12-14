package dev.springy.agent;

import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.api.trace.Tracer;
import io.opentelemetry.context.Scope;

import java.lang.reflect.Method;
import java.util.function.BiConsumer;
import java.util.function.Function;

/**
 * Span callbacks for the inlined advice. Advice only sees JDK types: it calls
 * {@code springy.spanStart} (Function<Object[],Object>) on enter and {@code springy.spanEnd}
 * (BiConsumer<Object,Object>) on exit, both stored in System properties.
 * Everything here runs in the extension class loader, with the agent's own OpenTelemetry API,
 * so spans nest correctly under the agent's HTTP/JDBC spans.
 */
public final class SpringSpans {
    static final String START = "springy.spanStart";
    static final String END = "springy.spanEnd";

    static final AttributeKey<String> KIND = AttributeKey.stringKey("springy.kind");
    static final AttributeKey<String> TX_NAME = AttributeKey.stringKey("spring.transaction.name");
    static final AttributeKey<String> TX_OUTCOME = AttributeKey.stringKey("spring.transaction.outcome");
    static final AttributeKey<Boolean> TX_NEW = AttributeKey.booleanKey("spring.transaction.new");
    static final AttributeKey<String> CODE_NS = AttributeKey.stringKey("code.namespace");
    static final AttributeKey<String> CODE_FN = AttributeKey.stringKey("code.function");

    private static volatile Tracer tracer;
    private static final boolean SERVICE_SPANS =
            !"false".equalsIgnoreCase(System.getProperty("springy.service.spans", System.getenv("SPRINGY_SERVICE_SPANS")));

    private SpringSpans() {}

    static void install() {
        Function<Object[], Object> start = args -> {
            try {
                return begin(args);
            } catch (Throwable t) {
                return null; // never break the app
            }
        };
        BiConsumer<Object, Object> end = (token, thrown) -> {
            try {
                finish(token, (Throwable) thrown);
            } catch (Throwable ignored) { }
        };
        System.getProperties().put(START, start);
        System.getProperties().put(END, end);
    }

    private static Tracer tracer() {
        Tracer t = tracer;
        if (t == null) tracer = t = GlobalOpenTelemetry.getTracer("springy-spring", "0.1.0");
        return t;
    }

    /** args: [kind, target, detail] */
    private static Object begin(Object[] args) throws Exception {
        String kind = (String) args[0];
        if (kind.equals("securityFilter")) return SecuritySpans.begin(args[1], args[2], args[3]);
        Span span;
        switch (kind) {
            case "service" -> {
                if (!SERVICE_SPANS) return null;
                String origin = (String) args[2]; // "fully.qualified.Type#method"
                int hash = origin.indexOf('#');
                String type = origin.substring(0, hash), method = origin.substring(hash + 1);
                String simple = AppNames.simpleName(type);
                span = tracer().spanBuilder(simple + "." + method)
                        .setAttribute(KIND, "service").setAttribute(CODE_NS, type).setAttribute(CODE_FN, method)
                        .startSpan();
            }
            case "transactional" -> {
                String name = transactionName(args[2]);
                if (name.startsWith("org.springframework.")) return null; // framework-internal boundary (e.g. SimpleJpaRepository)
                boolean joins = actualTransactionActive(args[1]);
                span = tracer().spanBuilder("@Transactional " + shortName(name) + (joins ? " (joins outer)" : ""))
                        .setAttribute(KIND, "transaction").setAttribute(TX_NAME, name)
                        .setAttribute(TX_NEW, !joins).startSpan();
                addTransactionSettings(span, args[1], args[2]);
            }
            case "commit", "rollback" -> {
                Object status = args[2];
                boolean isNew = Boolean.TRUE.equals(invoke(status, "isNewTransaction"));
                if (!isNew && kind.equals("commit")) return null; // joined transaction: commit is a no-op
                String name = currentTransactionName(args[1]);
                String label = kind.equals("commit") ? "Transaction commit"
                        : isNew ? "Transaction rollback" : "Transaction marked rollback-only";
                span = tracer().spanBuilder(label)
                        .setAttribute(KIND, "transaction").setAttribute(TX_OUTCOME, kind)
                        .setAttribute(TX_NEW, isNew)
                        .setAttribute(TX_NAME, name == null ? "" : name).startSpan();
            }
            default -> { return null; }
        }
        Scope scope = span.makeCurrent();
        return new Object[] {span, scope};
    }

    private static void finish(Object token, Throwable thrown) {
        if (token instanceof SecuritySpans.Token st) {
            SecuritySpans.end(st, thrown);
            return;
        }
        if (!(token instanceof Object[] t) || t.length != 2) return;
        Span span = (Span) t[0];
        ((Scope) t[1]).close();
        if (thrown != null) {
            span.recordException(thrown);
            span.setStatus(StatusCode.ERROR, thrown.getClass().getSimpleName());
        }
        span.end();
    }

    /** MethodInvocation → "pkg.Type.method", the same name Spring gives the transaction. */
    private static String transactionName(Object invocation) {
        try {
            Method m = (Method) invoke(invocation, "getMethod");
            Object target = invoke(invocation, "getThis");
            Class<?> type = target != null ? target.getClass() : m.getDeclaringClass();
            return AppNames.userClass(type.getName()) + "." + m.getName();
        } catch (Throwable e) {
            return "unknown";
        }
    }

    static final String[] PROPAGATION = {"REQUIRED", "SUPPORTS", "MANDATORY", "REQUIRES_NEW", "NOT_SUPPORTED", "NEVER", "NESTED"};

    static String isolationName(int level) {
        return switch (level) {
            case 1 -> "READ_UNCOMMITTED";
            case 2 -> "READ_COMMITTED";
            case 4 -> "REPEATABLE_READ";
            case 8 -> "SERIALIZABLE";
            default -> "DEFAULT";
        };
    }

    /** propagation, isolation, read-only and timeout as configured on the method. Best effort: skipped on any mismatch. */
    private static void addTransactionSettings(Span span, Object interceptor, Object invocation) {
        try {
            Method m = (Method) invoke(invocation, "getMethod");
            Object target = invoke(invocation, "getThis");
            Class<?> type = target != null ? target.getClass() : m.getDeclaringClass();
            Object source = invoke(interceptor, "getTransactionAttributeSource");
            Object attr = source == null ? null : MetadataCollector.call(source, "getTransactionAttribute", m, type);
            if (attr == null) return;
            int prop = (Integer) invoke(attr, "getPropagationBehavior");
            span.setAttribute("spring.transaction.propagation", prop >= 0 && prop < PROPAGATION.length ? PROPAGATION[prop] : String.valueOf(prop));
            span.setAttribute("spring.transaction.isolation", isolationName((Integer) invoke(attr, "getIsolationLevel")));
            span.setAttribute("spring.transaction.read_only", Boolean.TRUE.equals(invoke(attr, "isReadOnly")));
            int timeout = (Integer) invoke(attr, "getTimeout");
            if (timeout >= 0) span.setAttribute("spring.transaction.timeout_seconds", (long) timeout);
        } catch (Throwable ignored) { }
    }

    private static boolean actualTransactionActive(Object anySpringObject) {
        try {
            Class<?> sync = Class.forName("org.springframework.transaction.support.TransactionSynchronizationManager",
                    false, anySpringObject.getClass().getClassLoader());
            return Boolean.TRUE.equals(sync.getMethod("isActualTransactionActive").invoke(null));
        } catch (Throwable e) {
            return false;
        }
    }

    private static String currentTransactionName(Object txManager) {
        try {
            Class<?> sync = Class.forName("org.springframework.transaction.support.TransactionSynchronizationManager",
                    false, txManager.getClass().getClassLoader());
            return (String) sync.getMethod("getCurrentTransactionName").invoke(null);
        } catch (Throwable e) {
            return null;
        }
    }

    private static String shortName(String qualified) {
        int lastDot = qualified.lastIndexOf('.');
        if (lastDot < 0) return qualified;
        int prevDot = qualified.lastIndexOf('.', lastDot - 1);
        return qualified.substring(prevDot + 1);
    }

    private static Object invoke(Object target, String name) throws Exception {
        return MetadataCollector.call(target, name);
    }
}
