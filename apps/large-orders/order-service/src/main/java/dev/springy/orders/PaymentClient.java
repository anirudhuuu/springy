package dev.springy.orders;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.util.Map;

@Component
class PaymentClient {
    private final RestClient http;

    PaymentClient(RestClient.Builder builder, @Value("${payments.url}") String url) {
        this.http = builder.baseUrl(url).build();
    }

    String authorize(long orderId, BigDecimal amount) {
        Map<?, ?> r = http.post().uri("/api/payments").body(Map.of("orderId", orderId, "amount", amount))
                .retrieve().body(Map.class);
        return String.valueOf(r.get("authorization"));
    }
}
