package dev.springy.shop;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "audit_log")
public class AuditEntry {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
    @Column(nullable = false) private String message;
    @Column(nullable = false) private Instant at = Instant.now();

    protected AuditEntry() {}
    public AuditEntry(String message) { this.message = message; }
}
