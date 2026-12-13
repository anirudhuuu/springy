package dev.springy.shop;

import org.springframework.cache.annotation.Cacheable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

@Service
public class ProductService {
    private final ProductRepository products;

    public ProductService(ProductRepository products) { this.products = products; }

    @Transactional(readOnly = true)
    public List<ProductView> all() { return products.findAll().stream().map(ProductView::of).toList(); }

    /** Cache miss: Redis GET, then SQL, then Redis SET. Hit: Redis GET only. */
    @Cacheable(cacheNames = "products", unless = "#result == null")
    @Transactional(readOnly = true)
    public ProductView byId(Long id) { return products.findById(id).map(ProductView::of).orElse(null); }

    @Transactional(readOnly = true)
    public Optional<Product> bySku(String sku) { return products.findBySku(sku); }
}
