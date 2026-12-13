package dev.springy.shop;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "shop_orders")
public class ShopOrder {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
    @Column(nullable = false) private String sku;
    @Column(nullable = false) private int quantity;
    @Column(nullable = false) private String customer;
    @Column(nullable = false) private Instant createdAt = Instant.now();

    protected ShopOrder() {}
    public ShopOrder(String sku, int quantity, String customer) { this.sku = sku; this.quantity = quantity; this.customer = customer; }

    public Long getId() { return id; }
    public String getSku() { return sku; }
    public int getQuantity() { return quantity; }
    public String getCustomer() { return customer; }
    public Instant getCreatedAt() { return createdAt; }
}
