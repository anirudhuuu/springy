package dev.springy.shop;

import java.io.Serializable;
import java.math.BigDecimal;

/** Cached in Redis, so it must be Serializable. */
public record ProductView(Long id, String sku, String name, BigDecimal price) implements Serializable {
    static ProductView of(Product p) { return new ProductView(p.getId(), p.getSku(), p.getName(), p.getPrice()); }
}
