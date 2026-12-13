package dev.springy.agent;

import io.opentelemetry.javaagent.extension.instrumentation.InstrumentationModule;
import io.opentelemetry.javaagent.extension.instrumentation.TypeInstrumentation;

import java.util.List;

/**
 * Hooks the end of every Spring context refresh and hands the context to {@link MetadataCollector}.
 * The inlined advice only touches JDK (bootstrap) classes, so nothing is injected into the app's class loader.
 */
public class SpringContextInstrumentationModule extends InstrumentationModule {

    static {
        MetadataCollector.install();
    }

    public SpringContextInstrumentationModule() {
        super("springy-spring-context");
    }

    @Override
    public List<TypeInstrumentation> typeInstrumentations() {
        return List.of(new ContextRefreshInstrumentation());
    }
}
