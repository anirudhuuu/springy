package dev.springy.orders;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "orders")
class CustomerOrder {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) Long id;
    @Column(nullable = false) String customer;
    @Column(nullable = false) String status = "NEW";
    @Column(nullable = false) Instant createdAt = Instant.now();
    /** LAZY on purpose: listing orders and touching lines is the classic N+1. */
    @OneToMany(mappedBy = "order", cascade = CascadeType.ALL, fetch = FetchType.LAZY)
    List<OrderLine> lines = new ArrayList<>();

    protected CustomerOrder() {}
    CustomerOrder(String customer) { this.customer = customer; }

    BigDecimal total() {
        return lines.stream().map(l -> l.price.multiply(BigDecimal.valueOf(l.quantity))).reduce(BigDecimal.ZERO, BigDecimal::add);
    }
}

@Entity
@Table(name = "order_lines")
class OrderLine {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) Long id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) CustomerOrder order;
    @Column(nullable = false) String sku;
    @Column(nullable = false) int quantity;
    @Column(nullable = false, precision = 10, scale = 2) BigDecimal price;

    protected OrderLine() {}
    OrderLine(CustomerOrder order, String sku, int quantity, BigDecimal price) {
        this.order = order; this.sku = sku; this.quantity = quantity; this.price = price;
    }
}
