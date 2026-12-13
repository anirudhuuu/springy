package dev.springy.receiver;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.io.BufferedWriter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.stream.Stream;

/**
 * Restart-safe recordings: an append-only journal of what the receiver already stored, so it
 * holds only redacted data (raw payloads are never written here). One JSON object per line:
 * {"t":"span",...} {"t":"meta","app":..,"doc":..} {"t":"gc","doc":..}.
 * Segments rotate at {@link #segmentBytes}; whole segments are deleted when they age out of
 * retention or the directory exceeds its disk cap. Only the processor thread writes.
 */
public final class Journal implements AutoCloseable {
    private static final Logger log = Logger.getLogger("springy.journal");
    private static final String PREFIX = "journal-", SUFFIX = ".jsonl";

    // SpanRecord serializes a derived durationMillis; ignore it (and future fields) when reading back.
    private static final com.fasterxml.jackson.databind.ObjectReader SPAN_READER = ReceiverMain.JSON
            .readerFor(SpanRecord.class).without(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);

    private final Path dir;
    private final long segmentBytes;
    private final long maxDiskBytes;
    private final Map<String, String> lastMeta = new HashMap<>();
    private BufferedWriter out;
    private Path current;
    private long currentBytes;
    private long seq;

    public Journal(Path dir, long segmentBytes, long maxDiskBytes) throws IOException {
        this.dir = dir;
        this.segmentBytes = segmentBytes;
        this.maxDiskBytes = maxDiskBytes;
        Files.createDirectories(dir);
        for (Path p : segments()) seq = Math.max(seq, seqOf(p));
    }

    /** Feed every stored record back, oldest first. Unreadable lines (e.g. a torn last write) are skipped. */
    public synchronized int replay(Processor target, Stats stats) throws IOException {
        int lines = 0, bad = 0;
        for (Path p : segments()) {
            try (Stream<String> s = Files.lines(p, StandardCharsets.UTF_8)) {
                for (Iterator<String> it = s.iterator(); it.hasNext(); ) {
                    String line = it.next();
                    if (line.isBlank()) continue;
                    try {
                        JsonNode n = ReceiverMain.JSON.readTree(line);
                        switch (n.path("t").asText()) {
                            case "span" -> target.restoreSpan(SPAN_READER.readValue(n.get("span")));
                            case "meta" -> {
                                lastMeta.put(n.path("app").asText(), n.get("doc").toString());
                                target.ingestSpringMetadata(n.get("doc"));
                            }
                            case "gc" -> target.jvmEvents.ingest(n.get("doc"));
                            default -> bad++;
                        }
                        lines++;
                    } catch (Exception e) {
                        bad++;
                    }
                }
            } catch (java.io.UncheckedIOException e) {
                log.warning("skipping unreadable segment " + p + ": " + e.getMessage());
            }
        }
        if (bad > 0) log.warning("journal replay skipped " + bad + " unreadable line(s)");
        stats.journalLinesRestored.addAndGet(lines);
        return lines;
    }

    public synchronized void span(SpanRecord s) { write(wrap("span").set("span", ReceiverMain.JSON.valueToTree(s))); }

    /** Metadata is re-sent every 30 s; write it only when it changed. */
    public synchronized void meta(String app, JsonNode doc) {
        String text = doc.toString();
        if (text.equals(lastMeta.put(app, text))) return;
        ObjectNode n = wrap("meta");
        n.put("app", app);
        n.set("doc", doc);
        write(n);
    }

    public synchronized void gc(JsonNode doc) { write(wrap("gc").set("doc", doc)); }

    private static ObjectNode wrap(String type) { return ReceiverMain.JSON.createObjectNode().put("t", type); }

    private void write(JsonNode n) {
        try {
            if (out == null || currentBytes >= segmentBytes) rotate();
            String line = n.toString();
            out.write(line);
            out.write('\n');
            currentBytes += line.length() + 1;
        } catch (IOException e) {
            log.log(Level.WARNING, "journal write failed; data stays in memory only", e);
        }
    }

    /** Called about once a second so a crash loses at most ~1 s; cheaper than flushing per span. */
    public synchronized void flush() {
        try { if (out != null) out.flush(); } catch (IOException e) { log.fine("flush failed: " + e); }
    }

    private void rotate() throws IOException {
        if (out != null) out.close();
        current = dir.resolve(String.format("%s%012d%s", PREFIX, ++seq, SUFFIX));
        out = Files.newBufferedWriter(current, StandardCharsets.UTF_8, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
        currentBytes = 0;
        enforceDiskCap();
    }

    /** Deletes closed segments last written before the cutoff. @return segments deleted. */
    public synchronized int expireOlderThan(long epochMs) throws IOException {
        int n = 0;
        for (Path p : segments()) {
            if (p.equals(current)) continue;
            if (Files.getLastModifiedTime(p).toMillis() < epochMs) { Files.deleteIfExists(p); n++; }
        }
        return n;
    }

    private void enforceDiskCap() throws IOException {
        List<Path> segs = segments();
        long total = 0;
        for (Path p : segs) total += Files.size(p);
        for (Path p : segs) {
            if (total <= maxDiskBytes) break;
            if (p.equals(current)) continue;
            total -= Files.size(p);
            Files.deleteIfExists(p);
        }
    }

    /** Wipes every segment ("delete all data"). */
    public synchronized void clear() throws IOException {
        if (out != null) { out.close(); out = null; }
        current = null;
        for (Path p : segments()) Files.deleteIfExists(p);
        lastMeta.clear();
    }

    public synchronized long diskBytes() throws IOException {
        long t = 0;
        for (Path p : segments()) t += Files.size(p);
        return t;
    }

    List<Path> segments() throws IOException {
        try (Stream<Path> s = Files.list(dir)) {
            return s.filter(p -> { String f = p.getFileName().toString(); return f.startsWith(PREFIX) && f.endsWith(SUFFIX); })
                    .sorted(Comparator.comparingLong(Journal::seqOf)).toList();
        }
    }

    private static long seqOf(Path p) {
        String f = p.getFileName().toString();
        try { return Long.parseLong(f.substring(PREFIX.length(), f.length() - SUFFIX.length())); }
        catch (NumberFormatException e) { return 0; }
    }

    @Override public synchronized void close() throws IOException { if (out != null) out.close(); }
}
