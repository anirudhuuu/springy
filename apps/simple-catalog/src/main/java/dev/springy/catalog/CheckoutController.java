package dev.springy.catalog;

import org.springframework.web.bind.annotation.*;

import java.util.Map;

/**
 * Gate 8 privacy fixture. Mirrors a common real-world mistake: user input (card number, email,
 * a token) ends up in an exception message, which the agent records on the span.
 */
@RestController
@RequestMapping("/api")
public class CheckoutController {
    @PostMapping("/checkout")
    public Map<String, Object> checkout(@RequestBody Map<String, String> body) {
        throw new IllegalArgumentException("Card " + body.get("card") + " rejected for " + body.get("email")
                + " (gatewayToken=" + body.get("gatewayToken") + ")");
    }
}
