package dev.springy.agent;

import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.context.Context;
import io.opentelemetry.sdk.trace.data.LinkData;
import io.opentelemetry.sdk.trace.samplers.Sampler;
import io.opentelemetry.sdk.trace.samplers.SamplingResult;

import java.util.List;

/**
 * Keeps every trace at dev-loop pace, caps new traces when load spikes (load tests, floods).
 * A developer reads a handful of requests; recording 2,000/s only costs the app CPU.
 * Token bucket: {@code perSecond} tokens/s, burst of the same size. Used as the root sampler under
 * parentbased, so a downstream service follows the caller's decision and traces stay whole.
 */
public final class RateLimitedSampler implements Sampler {
    private final double perSecond;
    private final long nanosPerToken;
    private double tokens;
    private long last;

    public RateLimitedSampler(double perSecond) {
        this.perSecond = perSecond;
        this.nanosPerToken = (long) (1e9 / perSecond);
        this.tokens = perSecond;
        this.last = System.nanoTime();
    }

    @Override
    public SamplingResult shouldSample(Context parent, String traceId, String name, SpanKind kind,
                                       Attributes attributes, List<LinkData> links) {
        if (kind == SpanKind.CLIENT && isOwnUpload(attributes.get(URL_FULL))) return SamplingResult.drop();
        return tryAcquire(System.nanoTime()) ? SamplingResult.recordAndSample() : SamplingResult.drop();
    }

    private static final io.opentelemetry.api.common.AttributeKey<String> URL_FULL =
            io.opentelemetry.api.common.AttributeKey.stringKey("url.full");

    /** Our own metadata / GC uploads to the receiver: never trace them (they would cost the app and the budget). */
    static boolean isOwnUpload(String url) {
        return url != null && (url.endsWith("/v1/spring-metadata") || url.endsWith("/v1/jvm-events"));
    }

    synchronized boolean tryAcquire(long now) {
        tokens = Math.min(perSecond, tokens + (now - last) / (double) nanosPerToken);
        last = now;
        if (tokens < 1) return false;
        tokens -= 1;
        return true;
    }

    @Override
    public String getDescription() { return "SpringyRateLimited{" + perSecond + "/s}"; }
}
