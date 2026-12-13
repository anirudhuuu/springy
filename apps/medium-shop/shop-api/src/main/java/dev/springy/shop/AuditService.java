package dev.springy.shop;

import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Runs on another thread: tests whether the trace context follows the work. */
@Service
public class AuditService {
    private final AuditRepository audit;

    public AuditService(AuditRepository audit) { this.audit = audit; }

    @Async
    @Transactional
    public void record(String message) { audit.save(new AuditEntry(message)); }
}
