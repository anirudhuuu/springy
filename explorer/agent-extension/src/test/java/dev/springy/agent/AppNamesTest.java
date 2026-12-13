package dev.springy.agent;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class AppNamesTest {
    @Test void mainClass() {
        assertEquals("pet-clinic", AppNames.fromLaunchCommand("org.springframework.samples.petclinic.PetClinicApplication"));
        assertEquals("order-service", AppNames.fromLaunchCommand("com.acme.OrderServiceApplication --port=1"));
    }
    @Test void jar() {
        assertEquals("billing-api", AppNames.fromLaunchCommand("/opt/billing-api-1.4.2-SNAPSHOT.jar"));
        assertNull(AppNames.fromLaunchCommand("/app/app.jar"));
    }
    @Test void springNameWins() {
        assertEquals("catalog", AppNames.resolve("catalog"));
    }
}
