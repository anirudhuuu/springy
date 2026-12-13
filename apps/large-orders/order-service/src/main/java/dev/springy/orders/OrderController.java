package dev.springy.orders;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/orders")
public class OrderController {
    private final OrderService service;

    OrderController(OrderService service) { this.service = service; }

    record PlaceOrder(String customer, List<OrderService.LineRequest> lines) {}

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> place(@RequestBody PlaceOrder req) { return service.place(req.customer(), req.lines()); }

    @GetMapping
    public List<Map<String, Object>> list() { return service.list(); }

    /**
     * Gate 9 fixture: an in-memory CSV export that builds every row before writing (a common
     * pattern). Under a small heap the live set forces long stop-the-world GCs.
     */
    @GetMapping("/export")
    public Map<String, Object> export(@RequestParam(defaultValue = "300000") int rows) {
        int n = Math.min(rows, 2_000_000);
        List<String[]> table = new java.util.ArrayList<>(n);
        for (int i = 0; i < n; i++) {
            table.add(new String[]{"order-" + i, "customer-" + (i % 997), String.valueOf(i * 31L % 10_000) + ".00"});
        }
        StringBuilder csv = new StringBuilder();
        for (String[] r : table) csv.append(String.join(",", r)).append('\n');
        return Map.of("rows", n, "bytes", csv.length());
    }

    @GetMapping("/report")
    public Map<String, Long> report(@RequestParam(defaultValue = "1.5") double seconds) {
        return Map.of("orders", service.report(Math.min(seconds, 10)));
    }
}
