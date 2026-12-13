package dev.springy.shop;

import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.math.BigDecimal;

@Configuration
class SeedData {
    @Bean
    ApplicationRunner seed(ProductRepository products) {
        return args -> {
            if (products.count() > 0) return;
            products.save(new Product("BOOK-1", "Spring in Practice", new BigDecimal("39.00")));
            products.save(new Product("MUG-1", "Coffee Mug", new BigDecimal("9.50")));
            products.save(new Product("RARE-1", "Signed First Edition", new BigDecimal("450.00")));
        };
    }
}
