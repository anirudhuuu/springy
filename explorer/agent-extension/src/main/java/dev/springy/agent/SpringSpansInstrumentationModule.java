package dev.springy.agent;

import io.opentelemetry.javaagent.extension.instrumentation.InstrumentationModule;
import io.opentelemetry.javaagent.extension.instrumentation.TypeInstrumentation;
import io.opentelemetry.javaagent.extension.instrumentation.TypeTransformer;
import net.bytebuddy.asm.Advice;
import net.bytebuddy.description.type.TypeDescription;
import net.bytebuddy.matcher.ElementMatcher;

import java.util.List;

import static net.bytebuddy.matcher.ElementMatchers.*;

/**
 * Spring spans the stock agent does not produce: @Transactional boundaries, commit/rollback,
 * and @Service methods. Advice is inlined and only references JDK types.
 */
public class SpringSpansInstrumentationModule extends InstrumentationModule {
    static {
        SpringSpans.install();
    }

    public SpringSpansInstrumentationModule() {
        super("springy-spring-spans");
    }

    @Override
    public List<TypeInstrumentation> typeInstrumentations() {
        return List.of(new TransactionInterceptorInstrumentation(), new TxManagerInstrumentation(), new ServiceInstrumentation(),
                new SecurityFilterChainInstrumentation());
    }

    // ---------------------------------------------------------------- @Transactional boundary

    public static class TransactionInterceptorInstrumentation implements TypeInstrumentation {
        @Override
        public ElementMatcher<TypeDescription> typeMatcher() {
            return named("org.springframework.transaction.interceptor.TransactionInterceptor");
        }

        @Override
        public void transform(TypeTransformer t) {
            t.applyAdviceToMethod(named("invoke").and(takesArguments(1)).and(isPublic()),
                    SpringSpansInstrumentationModule.class.getName() + "$TransactionalAdvice");
        }
    }

    @SuppressWarnings({"unused", "unchecked"})
    public static class TransactionalAdvice {
        @Advice.OnMethodEnter(suppress = Throwable.class)
        public static Object enter(@Advice.This Object self, @Advice.Argument(0) Object invocation) {
            Object cb = System.getProperties().get("springy.spanStart");
            return cb instanceof java.util.function.Function
                    ? ((java.util.function.Function<Object[], Object>) cb).apply(new Object[] {"transactional", self, invocation})
                    : null;
        }

        @Advice.OnMethodExit(onThrowable = Throwable.class, suppress = Throwable.class)
        public static void exit(@Advice.Enter Object token, @Advice.Thrown Throwable thrown) {
            Object cb = System.getProperties().get("springy.spanEnd");
            if (token != null && cb instanceof java.util.function.BiConsumer) {
                ((java.util.function.BiConsumer<Object, Object>) cb).accept(token, thrown);
            }
        }
    }

    // ---------------------------------------------------------------- commit / rollback

    public static class TxManagerInstrumentation implements TypeInstrumentation {
        @Override
        public ElementMatcher<TypeDescription> typeMatcher() {
            return named("org.springframework.transaction.support.AbstractPlatformTransactionManager");
        }

        @Override
        public void transform(TypeTransformer t) {
            t.applyAdviceToMethod(named("processCommit").and(takesArguments(1)),
                    SpringSpansInstrumentationModule.class.getName() + "$CommitAdvice");
            t.applyAdviceToMethod(named("processRollback").and(takesArguments(2)),
                    SpringSpansInstrumentationModule.class.getName() + "$RollbackAdvice");
        }
    }

    @SuppressWarnings({"unused", "unchecked"})
    public static class CommitAdvice {
        @Advice.OnMethodEnter(suppress = Throwable.class)
        public static Object enter(@Advice.This Object self, @Advice.Argument(0) Object status) {
            Object cb = System.getProperties().get("springy.spanStart");
            return cb instanceof java.util.function.Function
                    ? ((java.util.function.Function<Object[], Object>) cb).apply(new Object[] {"commit", self, status})
                    : null;
        }

        @Advice.OnMethodExit(onThrowable = Throwable.class, suppress = Throwable.class)
        public static void exit(@Advice.Enter Object token, @Advice.Thrown Throwable thrown) {
            Object cb = System.getProperties().get("springy.spanEnd");
            if (token != null && cb instanceof java.util.function.BiConsumer) {
                ((java.util.function.BiConsumer<Object, Object>) cb).accept(token, thrown);
            }
        }
    }

    @SuppressWarnings({"unused", "unchecked"})
    public static class RollbackAdvice {
        @Advice.OnMethodEnter(suppress = Throwable.class)
        public static Object enter(@Advice.This Object self, @Advice.Argument(0) Object status) {
            Object cb = System.getProperties().get("springy.spanStart");
            return cb instanceof java.util.function.Function
                    ? ((java.util.function.Function<Object[], Object>) cb).apply(new Object[] {"rollback", self, status})
                    : null;
        }

        @Advice.OnMethodExit(onThrowable = Throwable.class, suppress = Throwable.class)
        public static void exit(@Advice.Enter Object token, @Advice.Thrown Throwable thrown) {
            Object cb = System.getProperties().get("springy.spanEnd");
            if (token != null && cb instanceof java.util.function.BiConsumer) {
                ((java.util.function.BiConsumer<Object, Object>) cb).accept(token, thrown);
            }
        }
    }

    // ---------------------------------------------------------------- @Service methods

    public static class ServiceInstrumentation implements TypeInstrumentation {
        @Override
        public ElementMatcher<TypeDescription> typeMatcher() {
            return isAnnotatedWith(named("org.springframework.stereotype.Service"))
                    .and(not(isInterface())).and(not(nameContains("$$")));
        }

        @Override
        public void transform(TypeTransformer t) {
            t.applyAdviceToMethod(
                    isPublic().and(not(isStatic())).and(not(isSynthetic())).and(not(isConstructor()))
                            .and(not(namedOneOf("equals", "hashCode", "toString"))),
                    SpringSpansInstrumentationModule.class.getName() + "$ServiceAdvice");
        }
    }

    @SuppressWarnings({"unused", "unchecked"})
    public static class ServiceAdvice {
        @Advice.OnMethodEnter(suppress = Throwable.class)
        public static Object enter(@Advice.Origin("#t\\##m") String origin) {
            Object cb = System.getProperties().get("springy.spanStart");
            return cb instanceof java.util.function.Function
                    ? ((java.util.function.Function<Object[], Object>) cb).apply(new Object[] {"service", null, origin})
                    : null;
        }

        @Advice.OnMethodExit(onThrowable = Throwable.class, suppress = Throwable.class)
        public static void exit(@Advice.Enter Object token, @Advice.Thrown Throwable thrown) {
            Object cb = System.getProperties().get("springy.spanEnd");
            if (token != null && cb instanceof java.util.function.BiConsumer) {
                ((java.util.function.BiConsumer<Object, Object>) cb).accept(token, thrown);
            }
        }
    }

    // ---------------------------------------------------------------- Spring Security filter chain

    public static class SecurityFilterChainInstrumentation implements TypeInstrumentation {
        @Override
        public ElementMatcher<TypeDescription> typeMatcher() {
            return named("org.springframework.security.web.FilterChainProxy$VirtualFilterChain");
        }

        @Override
        public void transform(TypeTransformer t) {
            t.applyAdviceToMethod(named("doFilter").and(takesArguments(2)),
                    SpringSpansInstrumentationModule.class.getName() + "$SecurityFilterAdvice");
        }
    }

    @SuppressWarnings({"unused", "unchecked"})
    public static class SecurityFilterAdvice {
        @Advice.OnMethodEnter(suppress = Throwable.class)
        public static Object enter(@Advice.This Object chain, @Advice.Argument(0) Object request, @Advice.Argument(1) Object response) {
            Object cb = System.getProperties().get("springy.spanStart");
            return cb instanceof java.util.function.Function
                    ? ((java.util.function.Function<Object[], Object>) cb).apply(new Object[] {"securityFilter", chain, response, request})
                    : null;
        }

        @Advice.OnMethodExit(onThrowable = Throwable.class, suppress = Throwable.class)
        public static void exit(@Advice.Enter Object token, @Advice.Thrown Throwable thrown) {
            Object cb = System.getProperties().get("springy.spanEnd");
            if (token != null && cb instanceof java.util.function.BiConsumer) {
                ((java.util.function.BiConsumer<Object, Object>) cb).accept(token, thrown);
            }
        }
    }
}
