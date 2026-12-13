package dev.springy.gateway;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

@SpringBootApplication
public class GatewayApplication {
    public static void main(String[] args) {
        SpringApplication.run(GatewayApplication.class, args);
    }
}

/** Every /api request needs X-API-Key. Missing or wrong key: 401. */
@Component
class ApiKeyFilter extends OncePerRequestFilter {
    private final String key;

    ApiKeyFilter(@Value("${gateway.api-key}") String key) { this.key = key; }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        if (req.getRequestURI().startsWith("/api/") && !key.equals(req.getHeader("X-API-Key"))) {
            res.sendError(HttpServletResponse.SC_UNAUTHORIZED, "missing or invalid API key");
            return;
        }
        chain.doFilter(req, res);
    }
}

/** Minimal edge proxy: forwards /api/orders/** to order-service, keeping status and body. */
@RestController
class ProxyController {
    private final RestClient orders;

    ProxyController(RestClient.Builder builder, @Value("${gateway.orders-url}") String url) {
        this.orders = builder.baseUrl(url).build();
    }

    @RequestMapping("/api/orders/**")
    ResponseEntity<byte[]> forward(HttpServletRequest req, @RequestBody(required = false) byte[] body) {
        String path = req.getRequestURI() + (req.getQueryString() == null ? "" : "?" + req.getQueryString());
        return orders.method(HttpMethod.valueOf(req.getMethod()))
                .uri(path)
                .headers(h -> {
                    if (req.getContentType() != null) h.set(HttpHeaders.CONTENT_TYPE, req.getContentType());
                })
                .body(body == null ? new byte[0] : body)
                .exchange((rq, rs) -> ResponseEntity.status(rs.getStatusCode())
                        .headers(h -> h.setContentType(rs.getHeaders().getContentType()))
                        .body(rs.getBody().readAllBytes()));
    }
}
