package dev.springy.agent;

import io.opentelemetry.javaagent.extension.instrumentation.TypeInstrumentation;
import io.opentelemetry.javaagent.extension.instrumentation.TypeTransformer;
import net.bytebuddy.asm.Advice;
import net.bytebuddy.description.type.TypeDescription;
import net.bytebuddy.matcher.ElementMatcher;

import static net.bytebuddy.matcher.ElementMatchers.isProtected;
import static net.bytebuddy.matcher.ElementMatchers.named;
import static net.bytebuddy.matcher.ElementMatchers.takesArguments;

public class ContextRefreshInstrumentation implements TypeInstrumentation {

    @Override
    public ElementMatcher<TypeDescription> typeMatcher() {
        return named("org.springframework.context.support.AbstractApplicationContext");
    }

    @Override
    public void transform(TypeTransformer transformer) {
        transformer.applyAdviceToMethod(
                named("finishRefresh").and(takesArguments(0)).and(isProtected()),
                ContextRefreshInstrumentation.class.getName() + "$FinishRefreshAdvice");
    }

    @SuppressWarnings({"unused", "unchecked"})
    public static class FinishRefreshAdvice {
        // Inlined into Spring's class: only bootstrap types allowed here.
        @Advice.OnMethodExit(suppress = Throwable.class)
        public static void onExit(@Advice.This Object context) {
            Object callback = System.getProperties().get("springy.contextCallback");
            if (callback instanceof java.util.function.Consumer) {
                ((java.util.function.Consumer<Object>) callback).accept(context);
            }
        }
    }
}
