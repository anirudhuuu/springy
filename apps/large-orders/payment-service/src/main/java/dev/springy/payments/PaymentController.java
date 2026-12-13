package dev.springy.payments;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.util.Map;
import java.util.UUID;

@RestController
public class PaymentController {
    private final Chaos chaos;

    public PaymentController(Chaos chaos) { this.chaos = chaos; }

    record PaymentRequest(long orderId, BigDecimal amount) {}

    @PostMapping("/api/payments")
    public ResponseEntity<Map<String, Object>> authorize(@RequestBody PaymentRequest req) throws InterruptedException {
        if (chaos.delayMs > 0) Thread.sleep(chaos.delayMs);
        if (chaos.fail) return ResponseEntity.status(HttpStatus.BAD_GATEWAY).body(Map.of("error", "card network unavailable"));
        return ResponseEntity.ok(Map.of("orderId", req.orderId(), "authorization", UUID.randomUUID().toString()));
    }

    record ChaosSettings(Long delayMs, Boolean fail) {}

    @PostMapping("/admin/chaos")
    public Map<String, Object> chaos(@RequestBody ChaosSettings s) {
        if (s.delayMs() != null) chaos.delayMs = s.delayMs();
        if (s.fail() != null) chaos.fail = s.fail();
        return Map.of("delayMs", chaos.delayMs, "fail", chaos.fail);
    }
}
