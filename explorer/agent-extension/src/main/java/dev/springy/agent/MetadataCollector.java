package dev.springy.agent;

import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Reads Spring metadata from a refreshed ApplicationContext, by reflection, off the startup thread.
 * Never throws into the app. Output: JSON to SPRINGY_METADATA_FILE and/or POST to SPRINGY_RECEIVER_URL.
 */
public final class MetadataCollector {
    private static final Logger log = Logger.getLogger("springy");
    private static final java.util.concurrent.ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "springy-metadata");
        t.setDaemon(true);
        return t;
    });
    private static final Map<String, String> byContextId = new LinkedHashMap<>();

    private MetadataCollector() {}

    static void install() {
        Consumer<Object> callback = ctx -> worker.execute(() -> {
            try {
                collect(ctx);
            } catch (Throwable t) {
                log.log(Level.WARNING, "springy: metadata collection failed (app unaffected)", t);
            }
        });
        System.getProperties().put("springy.contextCallback", callback);
        GcEvents.install(worker);
        // Receiver may start after the app, or restart: re-send the (small) document periodically.
        worker.scheduleWithFixedDelay(() -> {
            try { sendToReceiver(); } catch (Throwable ignored) { }
        }, RESEND_SECONDS, RESEND_SECONDS, java.util.concurrent.TimeUnit.SECONDS);
    }

    private static final long RESEND_SECONDS = 30;

    private static void collect(Object ctx) throws Exception {
        long t0 = System.nanoTime();
        ClassLoader cl = ctx.getClass().getClassLoader();
        Json j = new Json();
        j.obj();
        j.field("schema", "springy.metadata/v1");
        j.field("capturedAt", Instant.now().toString());
        j.field("pid", ProcessHandle.current().pid());

        // --- runtime / versions
        Object env = call(ctx, "getEnvironment");
        j.key("app").obj();
        String springName = (String) call(env, "getProperty", "spring.application.name");
        j.field("name", AppNames.resolve(springName));
        GcEvents.setAppName(AppNames.resolve(springName));
        j.field("nameSource", springName != null && !springName.isBlank() ? "spring.application.name" : "derived");
        j.field("javaVersion", System.getProperty("java.version"));
        j.field("javaVendor", System.getProperty("java.vendor"));
        j.field("springBootVersion", staticString(cl, "org.springframework.boot.SpringBootVersion", "getVersion"));
        j.field("springFrameworkVersion", staticString(cl, "org.springframework.core.SpringVersion", "getVersion"));
        j.end();

        // --- profiles
        j.key("profiles").obj();
        j.key("active").array((String[]) call(env, "getActiveProfiles"));
        j.key("default").array((String[]) call(env, "getDefaultProfiles"));
        j.end();

        // --- context hierarchy
        String contextId = (String) call(ctx, "getId");
        j.key("context").obj();
        j.field("id", contextId);
        j.field("displayName", (String) call(ctx, "getDisplayName"));
        j.field("type", ctx.getClass().getName());
        Object parent = call(ctx, "getParent");
        j.field("parentId", parent == null ? null : (String) call(parent, "getId"));
        j.end();

        // --- beans
        Object factory = call(ctx, "getBeanFactory");
        String[] names = (String[]) call(ctx, "getBeanDefinitionNames");
        Arrays.sort(names);
        int appBeans = 0;
        j.key("beans").arr();
        for (String name : names) {
            String type = null, scope = null, proxy = null;
            String[] deps = new String[0];
            int role = -1;
            try {
                Class<?> c = (Class<?>) call(ctx, "getType", name, false);
                type = c == null ? null : userClassName(c.getName());
                if (c != null) proxy = c.getName().contains("$$") ? "cglib" : java.lang.reflect.Proxy.isProxyClass(c) ? "jdk" : null;
            } catch (Throwable ignored) { }
            try {
                String[] d = (String[]) call(factory, "getDependenciesForBean", name);
                if (d != null) deps = d;
            } catch (Throwable ignored) { }
            try {
                Object def = call(factory, "getBeanDefinition", name);
                scope = (String) call(def, "getScope");
                role = (Integer) call(def, "getRole");
            } catch (Throwable ignored) { }
            boolean infra = role == 2; // BeanDefinition.ROLE_INFRASTRUCTURE
            boolean framework = type != null && (type.startsWith("org.springframework.")
                    || type.startsWith("com.zaxxer.") || type.startsWith("org.hibernate.")
                    || type.startsWith("jakarta.") || type.startsWith("com.fasterxml.")
                    || type.startsWith("jdk.proxy") || type.startsWith("com.sun.proxy."));
            String kind = infra ? "infrastructure" : framework ? "framework" : "application";
            if ("application".equals(kind)) appBeans++;
            j.obj();
            j.field("name", name);
            j.field("type", type);
            j.field("scope", scope == null || scope.isEmpty() ? "singleton" : scope);
            j.field("kind", kind);
            j.field("proxy", proxy);
            j.key("dependsOn").array(deps);
            j.end();
        }
        j.end();

        // --- MVC mappings
        j.key("mappings").arr();
        int mappingCount = 0;
        try {
            Class<?> rmhm = Class.forName(
                    "org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping", false, cl);
            Map<?, ?> handlerMappings = (Map<?, ?>) call(ctx, "getBeansOfType", rmhm);
            for (Object hm : handlerMappings.values()) {
                Map<?, ?> methods = (Map<?, ?>) call(hm, "getHandlerMethods");
                for (Map.Entry<?, ?> e : methods.entrySet()) {
                    Object info = e.getKey(), handler = e.getValue();
                    Set<?> verbs = (Set<?>) call(call(info, "getMethodsCondition"), "getMethods");
                    Set<?> patterns = (Set<?>) call(info, "getPatternValues");
                    Method m = (Method) call(handler, "getMethod");
                    Class<?> beanType = (Class<?>) call(handler, "getBeanType");
                    j.obj();
                    j.key("methods").array(verbs.stream().map(Object::toString).sorted().toArray(String[]::new));
                    j.key("patterns").array(patterns.stream().map(Object::toString).sorted().toArray(String[]::new));
                    j.field("handler", beanType.getName() + "#" + m.getName());
                    j.end();
                    mappingCount++;
                }
            }
        } catch (ClassNotFoundException notMvc) {
            // Not a Spring MVC app (e.g. WebFlux or no web): mappings empty, not an error.
        }
        j.end();

        long ms = (System.nanoTime() - t0) / 1_000_000;
        j.field("collectionMillis", ms);
        j.end();

        String json = j.toString();
        synchronized (byContextId) {
            byContextId.put(contextId, json);
        }
        log.info(String.format("springy: context '%s' -> %d beans (%d application), %d mappings, profiles=%s in %dms",
                contextId, names.length, appBeans, mappingCount,
                Arrays.toString((String[]) call(env, "getActiveProfiles")), ms));
        publish();
    }

    private static void publish() {
        String doc;
        synchronized (byContextId) {
            doc = "[" + String.join(",", byContextId.values()) + "]";
        }
        String file = setting("springy.metadata.file", "SPRINGY_METADATA_FILE");
        if (file != null) {
            try {
                Path target = Path.of(file);
                Path tmp = target.resolveSibling(target.getFileName() + ".tmp");
                Files.writeString(tmp, doc, StandardCharsets.UTF_8);
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (Exception e) {
                log.log(Level.WARNING, "springy: could not write " + file, e);
            }
        }
        sendToReceiver();
    }

    private static HttpClient client;

    private static void sendToReceiver() {
        String doc;
        synchronized (byContextId) {
            if (byContextId.isEmpty()) return;
            doc = "[" + String.join(",", byContextId.values()) + "]";
        }
        String url = setting("springy.receiver.url", "SPRINGY_RECEIVER_URL");
        if (url != null) {
            if (client == null) client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
            try {
                client.sendAsync(HttpRequest.newBuilder(URI.create(url + "/v1/spring-metadata"))
                                        .timeout(Duration.ofSeconds(3))
                                        .header("Content-Type", "application/json")
                                        .POST(HttpRequest.BodyPublishers.ofString(doc)).build(),
                                HttpResponse.BodyHandlers.discarding())
                        .exceptionally(t -> null); // receiver is optional
            } catch (Exception ignored) { }
        }
    }

    /** Strip Spring CGLIB proxy suffixes so the UI shows the user's class. */
    static String userClassName(String name) {
        int i = name.indexOf("$$");
        return i > 0 ? name.substring(0, i) : name;
    }

    private static String setting(String prop, String env) {
        String v = System.getProperty(prop);
        return v != null ? v : System.getenv(env);
    }

    private static String staticString(ClassLoader cl, String cls, String method) {
        try {
            return (String) Class.forName(cls, false, cl).getMethod(method).invoke(null);
        } catch (Throwable t) {
            return null;
        }
    }

    /** Reflective call that works on non-public implementation classes by finding a public declaring type. */
    static Object call(Object target, String name, Object... args) throws Exception {
        if (target == null) return null;
        for (Class<?> c = target.getClass(); c != null; c = c.getSuperclass()) {
            Object r = tryOn(c, target, name, args);
            if (r != NOT_FOUND) return r;
            for (Class<?> i : allInterfaces(c)) {
                r = tryOn(i, target, name, args);
                if (r != NOT_FOUND) return r;
            }
        }
        throw new NoSuchMethodException(target.getClass().getName() + "#" + name);
    }

    private static final Object NOT_FOUND = new Object();

    private static Object tryOn(Class<?> c, Object target, String name, Object[] args) throws Exception {
        if (!Modifier.isPublic(c.getModifiers())) return NOT_FOUND;
        for (Method m : c.getMethods()) {
            if (!m.getName().equals(name) || m.getParameterCount() != args.length) continue;
            Class<?>[] p = m.getParameterTypes();
            boolean ok = true;
            for (int i = 0; i < p.length && ok; i++) ok = args[i] == null || box(p[i]).isInstance(args[i]);
            if (ok && Modifier.isPublic(m.getDeclaringClass().getModifiers())) return m.invoke(target, args);
        }
        return NOT_FOUND;
    }

    private static Set<Class<?>> allInterfaces(Class<?> c) {
        Set<Class<?>> out = new LinkedHashSet<>();
        Deque<Class<?>> q = new ArrayDeque<>(Arrays.asList(c.getInterfaces()));
        while (!q.isEmpty()) {
            Class<?> i = q.poll();
            if (out.add(i)) q.addAll(Arrays.asList(i.getInterfaces()));
        }
        return out;
    }

    private static Class<?> box(Class<?> p) {
        if (!p.isPrimitive()) return p;
        if (p == boolean.class) return Boolean.class;
        if (p == int.class) return Integer.class;
        if (p == long.class) return Long.class;
        return p;
    }

    /** Tiny JSON writer, to keep the extension dependency-free. */
    static final class Json {
        private final StringBuilder sb = new StringBuilder();
        private final Deque<Character> closers = new ArrayDeque<>();
        private final Deque<Boolean> hasItems = new ArrayDeque<>();
        private boolean afterKey;

        private void beforeValue() {
            if (afterKey) { afterKey = false; return; }
            comma();
        }
        private void comma() {
            if (hasItems.isEmpty()) return;
            if (hasItems.pop()) sb.append(',');
            hasItems.push(true);
        }
        Json obj() { beforeValue(); sb.append('{'); closers.push('}'); hasItems.push(false); return this; }
        Json arr() { beforeValue(); sb.append('['); closers.push(']'); hasItems.push(false); return this; }
        Json end() { hasItems.pop(); sb.append(closers.pop()); return this; }
        Json key(String k) { comma(); str(k); sb.append(':'); afterKey = true; return this; }
        void field(String k, String v) { key(k); beforeValue(); if (v == null) sb.append("null"); else str(v); }
        void field(String k, long v) { key(k); beforeValue(); sb.append(v); }
        void array(String[] vs) {
            beforeValue(); sb.append('[');
            for (int i = 0; i < vs.length; i++) { if (i > 0) sb.append(','); str(vs[i]); }
            sb.append(']');
        }
        private void str(String s) {
            sb.append('"');
            for (char ch : s.toCharArray()) {
                switch (ch) {
                    case '"' -> sb.append("\\\"");
                    case '\\' -> sb.append("\\\\");
                    case '\n' -> sb.append("\\n");
                    case '\r' -> sb.append("\\r");
                    case '\t' -> sb.append("\\t");
                    default -> { if (ch < 0x20) sb.append(String.format("\\u%04x", (int) ch)); else sb.append(ch); }
                }
            }
            sb.append('"');
        }
        @Override public String toString() { return sb.toString(); }
    }
}
