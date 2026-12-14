package dev.springy.shop;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class OrderService {
    private final OrderRepository orders;
    private final ProductService products;
    private final InventoryClient inventory;
    private final AuditService audit;

    public OrderService(OrderRepository orders, ProductService products, InventoryClient inventory, AuditService audit) {
        this.orders = orders;
        this.products = products;
        this.inventory = inventory;
        this.audit = audit;
    }

    /**
     * The order row is inserted first, then inventory is asked. If inventory refuses,
     * the exception rolls the whole transaction back: the INSERT is undone.
     */
    @Transactional
    public ShopOrder place(String sku, int quantity, String customer) {
        products.bySku(sku).orElseThrow(() -> new IllegalArgumentException("unknown sku " + sku));
        ShopOrder order = orders.saveAndFlush(new ShopOrder(sku, quantity, customer));
        inventory.reserve(sku, quantity);
        audit.record("order " + order.getId() + " placed by " + customer);
        return order;
    }

    /**
     * Gotcha demo: a checked exception does not roll back by default, so the order stays in the database
     * even though the request fails.
     */
    @Transactional
    public ShopOrder placeThenFailChecked(String sku, int quantity, String customer) throws Exception {
        ShopOrder order = orders.saveAndFlush(new ShopOrder(sku, quantity, customer));
        throw new Exception("notification failed after the order " + order.getId() + " was saved");
    }

    @Transactional(readOnly = true)
    public long countFor(String sku) { return orders.countBySku(sku); }
}
