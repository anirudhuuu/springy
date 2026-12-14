package dev.springy.shop;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.net.URI;
import java.security.Principal;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class ShopController {
    private final ProductService products;
    private final OrderService orders;

    public ShopController(ProductService products, OrderService orders) {
        this.products = products;
        this.orders = orders;
    }

    record OrderRequest(@NotBlank String sku, @Min(1) int quantity) {}

    @GetMapping("/products")
    public List<ProductView> list() { return products.all(); }

    @GetMapping("/products/{id}")
    public ResponseEntity<ProductView> get(@PathVariable Long id) {
        ProductView p = products.byId(id);
        return p == null ? ResponseEntity.notFound().build() : ResponseEntity.ok(p);
    }

    /** Needs ROLE_ADMIN (see SecurityConfig): the demo for a 403. */
    @GetMapping("/admin/report")
    public Map<String, Object> adminReport() { return Map.of("ok", true); }

    /** Demo of a checked exception inside @Transactional: fails with 500, but the order is kept. */
    @PostMapping("/orders/checked")
    public ResponseEntity<Map<String, Object>> orderChecked(@Valid @RequestBody OrderRequest req, Principal user) throws Exception {
        orders.placeThenFailChecked(req.sku(), req.quantity(), user.getName());
        return ResponseEntity.ok(Map.of("ok", true));
    }

    @PostMapping("/orders")
    public ResponseEntity<Map<String, Object>> order(@Valid @RequestBody OrderRequest req, Principal user) {
        ShopOrder o = orders.place(req.sku(), req.quantity(), user.getName());
        return ResponseEntity.created(URI.create("/api/orders/" + o.getId()))
                .body(Map.of("id", o.getId(), "sku", o.getSku(), "quantity", o.getQuantity()));
    }

    @GetMapping("/orders/count")
    public Map<String, Long> count(@RequestParam String sku) { return Map.of("count", orders.countFor(sku)); }

    @ExceptionHandler(OutOfStockException.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    public Map<String, String> outOfStock(OutOfStockException e) { return Map.of("error", e.getMessage()); }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public Map<String, String> bad(IllegalArgumentException e) { return Map.of("error", e.getMessage()); }
}
