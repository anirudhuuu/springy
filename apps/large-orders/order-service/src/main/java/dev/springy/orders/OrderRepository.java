package dev.springy.orders;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

interface OrderRepository extends JpaRepository<CustomerOrder, Long> {
    /** Holds a pooled connection for the given time (pool-exhaustion scenario). */
    @Query(value = "SELECT count(*) FROM orders, pg_sleep(:seconds)", nativeQuery = true)
    long slowReport(double seconds);
}
