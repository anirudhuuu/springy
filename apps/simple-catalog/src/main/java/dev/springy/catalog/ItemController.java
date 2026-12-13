package dev.springy.catalog;

import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.net.URI;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class ItemController {
    private final ItemService service;

    public ItemController(ItemService service) {
        this.service = service;
    }

    @PostMapping("/items")
    public ResponseEntity<Item> create(@Valid @RequestBody ItemRequest request) {
        Item item = service.create(request);
        return ResponseEntity.created(URI.create("/api/items/" + item.getId())).body(item);
    }

    @GetMapping("/items")
    public List<Item> list() { return service.findAll(); }

    @GetMapping("/items/{id}")
    public ResponseEntity<Item> get(@PathVariable Long id) {
        return ResponseEntity.of(service.findById(id));
    }

    @DeleteMapping("/items/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        return service.delete(id) ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }

    /** Seeded slow endpoint for Gate 3. */
    @GetMapping("/items/slow-count")
    public Map<String, Long> slowCount(@RequestParam(defaultValue = "0.15") double seconds) {
        return Map.of("count", service.slowCount(Math.min(seconds, 5.0)));
    }

    /** Touches no database (Gate 4: graph must not show a DB edge for this). */
    @GetMapping("/ping")
    public Map<String, String> ping() { return Map.of("status", "ok"); }
}
