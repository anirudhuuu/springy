package dev.springy.payments;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/** Consumes orders.placed. A "poison" customer makes the consumer fail (Gate 6 Kafka scenario). */
@Component
public class OrderEventsListener {
    private static final Logger log = LoggerFactory.getLogger(OrderEventsListener.class);

    @KafkaListener(topics = "orders.placed", groupId = "payment-ledger")
    public void onOrderPlaced(String event) {
        if (event.contains("\"customer\":\"poison\"")) {
            throw new IllegalStateException("cannot post ledger entry for poison event");
        }
        log.info("ledger entry for {}", event.length() > 80 ? event.substring(0, 80) : event);
    }
}
