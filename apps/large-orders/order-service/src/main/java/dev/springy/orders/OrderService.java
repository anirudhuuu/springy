package dev.springy.orders;

import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

@Service
public class OrderService {
    private final OrderRepository orders;
    private final PaymentClient payments;
    private final KafkaTemplate<String, String> kafka;

    OrderService(OrderRepository orders, PaymentClient payments, KafkaTemplate<String, String> kafka) {
        this.orders = orders;
        this.payments = payments;
        this.kafka = kafka;
    }

    public record LineRequest(String sku, int quantity, BigDecimal price) {}

    @Transactional
    public Map<String, Object> place(String customer, List<LineRequest> lines) {
        CustomerOrder o = new CustomerOrder(customer);
        lines.forEach(l -> o.lines.add(new OrderLine(o, l.sku(), l.quantity(), l.price())));
        orders.save(o);
        String auth = payments.authorize(o.id, o.total());
        o.status = "PAID";
        kafka.send("orders.placed", String.valueOf(o.id),
                "{\"orderId\":" + o.id + ",\"customer\":\"" + customer + "\",\"total\":" + o.total() + "}");
        return Map.of("id", o.id, "status", o.status, "authorization", auth);
    }

    /** N+1: one query for orders, then one per order for its lines. */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> list() {
        return orders.findAll().stream()
                .map(o -> Map.<String, Object>of("id", o.id, "customer", o.customer, "lines", o.lines.size(), "total", o.total()))
                .toList();
    }

    @Transactional(readOnly = true)
    public long report(double seconds) { return orders.slowReport(seconds); }
}
