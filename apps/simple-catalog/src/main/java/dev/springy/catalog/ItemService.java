package dev.springy.catalog;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

@Service
public class ItemService {
    private final ItemRepository repository;

    public ItemService(ItemRepository repository) {
        this.repository = repository;
    }

    @Transactional
    public Item create(ItemRequest request) {
        return repository.save(new Item(request.name(), request.price()));
    }

    @Transactional(readOnly = true)
    public List<Item> findAll() { return repository.findAll(); }

    @Transactional(readOnly = true)
    public Optional<Item> findById(Long id) { return repository.findById(id); }

    @Transactional
    public boolean delete(Long id) {
        if (!repository.existsById(id)) return false;
        repository.deleteById(id);
        return true;
    }

    @Transactional(readOnly = true)
    public long slowCount(double seconds) { return repository.slowCount(seconds); }
}
