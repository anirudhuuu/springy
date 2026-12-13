package dev.springy.shop;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

interface ProductRepository extends JpaRepository<Product, Long> {
    Optional<Product> findBySku(String sku);
}

interface OrderRepository extends JpaRepository<ShopOrder, Long> {
    long countBySku(String sku);
}

interface AuditRepository extends JpaRepository<AuditEntry, Long> {}
