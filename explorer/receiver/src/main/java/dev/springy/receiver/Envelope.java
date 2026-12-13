package dev.springy.receiver;

/** One raw request waiting to be processed. Parsing happens off the HTTP thread. */
public record Envelope(Signal signal, byte[] body, long receivedAtNanos) {
    public enum Signal { TRACES, METRICS, LOGS, SPRING_METADATA, JVM_EVENTS }
}
