package dev.springy.agent;

import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.sdk.autoconfigure.spi.ConfigProperties;
import io.opentelemetry.sdk.autoconfigure.spi.internal.ConditionalResourceProvider;
import io.opentelemetry.sdk.resources.Resource;

/** Runs last; only replaces service.name when every other detector left it as unknown_service. */
public class AppNameResourceProvider implements ConditionalResourceProvider {
    private static final AttributeKey<String> SERVICE_NAME = AttributeKey.stringKey("service.name");

    @Override
    public Resource createResource(ConfigProperties config) {
        return Resource.create(io.opentelemetry.api.common.Attributes.of(SERVICE_NAME, AppNames.fallback()));
    }

    @Override
    public boolean shouldApply(ConfigProperties config, Resource existing) {
        String current = existing.getAttribute(SERVICE_NAME);
        return config.getString("otel.service.name") == null
                && (current == null || current.startsWith("unknown_service"));
    }

    @Override
    public int order() {
        return Integer.MAX_VALUE;
    }
}
