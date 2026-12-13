package dev.springy.receiver;

import java.util.concurrent.atomic.AtomicLong;

/** Counters exposed on /api/stats. Drops are always counted, never silent. */
public final class Stats {
    public final AtomicLong requestsAccepted = new AtomicLong();
    public final AtomicLong requestsDroppedQueueFull = new AtomicLong();
    public final AtomicLong requestsRejectedTooLarge = new AtomicLong();
    public final AtomicLong requestsRejectedBadType = new AtomicLong();
    public final AtomicLong requestsFailedParse = new AtomicLong();
    public final AtomicLong spansReceived = new AtomicLong();
    public final AtomicLong spansSelfFiltered = new AtomicLong();
    public final AtomicLong spansEvicted = new AtomicLong();
    public final AtomicLong spansExpired = new AtomicLong();
    public final AtomicLong attributesRedacted = new AtomicLong();
    public final AtomicLong metricBatches = new AtomicLong();
    public final AtomicLong logBatches = new AtomicLong();
    public final AtomicLong springMetadataDocs = new AtomicLong();
    public final AtomicLong gcEvents = new AtomicLong();
    public final AtomicLong journalLinesRestored = new AtomicLong();
}
