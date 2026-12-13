package dev.springy.agent;

import io.opentelemetry.javaagent.extension.ignore.IgnoredTypesBuilder;
import io.opentelemetry.javaagent.extension.ignore.IgnoredTypesConfigurer;
import io.opentelemetry.sdk.autoconfigure.spi.ConfigProperties;

/** The agent skips most org.springframework.* types for speed; allow exactly the ones we instrument. */
public class SpringyIgnoredTypes implements IgnoredTypesConfigurer {
    @Override
    public void configure(IgnoredTypesBuilder builder, ConfigProperties config) {
        builder.allowClass("org.springframework.transaction.interceptor.TransactionInterceptor")
               .allowClass("org.springframework.transaction.support.AbstractPlatformTransactionManager");
    }
}
