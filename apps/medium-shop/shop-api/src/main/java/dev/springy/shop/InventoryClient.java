package dev.springy.shop;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;

import java.util.Map;

@Component
public class InventoryClient {
    private final RestClient http;

    public InventoryClient(RestClient.Builder builder, @Value("${inventory.url}") String url) {
        this.http = builder.baseUrl(url).build();
    }

    public void reserve(String sku, int quantity) {
        try {
            http.post().uri("/api/reserve").body(Map.of("sku", sku, "quantity", quantity)).retrieve().toBodilessEntity();
        } catch (HttpClientErrorException e) {
            if (e.getStatusCode() == HttpStatus.CONFLICT) throw new OutOfStockException(sku);
            throw e;
        }
    }
}
