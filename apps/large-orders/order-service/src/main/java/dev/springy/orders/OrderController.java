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

    @GetMapping("/report")
    public Map<String, Long> report(@RequestParam(defaultValue = "1.5") double seconds) {
        return Map.of("orders", service.report(Math.min(seconds, 10)));
    }
}
