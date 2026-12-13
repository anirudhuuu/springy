package dev.springy.catalog;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface ItemRepository extends JpaRepository<Item, Long> {

    /** Deliberately slow query (seeded for Gate 3): sleeps in Postgres, then counts rows. */
    @Query(value = "SELECT count(*) FROM items, pg_sleep(:seconds)", nativeQuery = true)
    long slowCount(double seconds);
}
