package dev.springy.agent;

import io.opentelemetry.sdk.autoconfigure.spi.ConfigProperties;
import io.opentelemetry.sdk.autoconfigure.spi.traces.ConfigurableSamplerProvider;
import io.opentelemetry.sdk.trace.samplers.Sampler;

/** OTEL_TRACES_SAMPLER=springy → parentbased(rate limit). Rate: SPRINGY_MAX_TRACES_PER_SECOND (default 50). */
public final class SpringySamplerProvider implements ConfigurableSamplerProvider {
    @Override
    public Sampler createSampler(ConfigProperties config) {
        double rate = config.getDouble("springy.max.traces.per.second", 50.0);
        return Sampler.parentBased(new RateLimitedSampler(rate));
    }

    @Override
    public String getName() { return "springy"; }
}
