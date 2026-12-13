package dev.springy.inventory;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@SpringBootApplication
public class InventoryApplication {
    public static void main(String[] args) {
        SpringApplication.run(InventoryApplication.class, args);
    }
}

@RestController
@RequestMapping("/api")
class StockController {
    private final Map<String, Integer> stock = new ConcurrentHashMap<>(Map.of("BOOK-1", 100, "MUG-1", 5, "RARE-1", 0));
    private final long delayMs;

    StockController(@Value("${inventory.delay-ms:${INVENTORY_DELAY_MS:0}}") long delayMs) {
        this.delayMs = delayMs;
    }

    record Reservation(String sku, int quantity) {}

    @GetMapping("/stock/{sku}")
    ResponseEntity<Map<String, Object>> stock(@PathVariable String sku) {
        Integer n = stock.get(sku);
        return n == null ? ResponseEntity.notFound().build() : ResponseEntity.ok(Map.of("sku", sku, "available", n));
    }

    @PostMapping("/reserve")
    ResponseEntity<Map<String, Object>> reserve(@RequestBody Reservation r) throws InterruptedException {
        if (delayMs > 0) Thread.sleep(delayMs);
        int[] result = {0};
        stock.computeIfPresent(r.sku(), (k, have) -> {
            if (have >= r.quantity()) { result[0] = 1; return have - r.quantity(); }
            return have;
        });
        if (result[0] == 0) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("sku", r.sku(), "error", "insufficient stock"));
        }
        return ResponseEntity.ok(Map.of("sku", r.sku(), "reserved", r.quantity()));
    }
}
