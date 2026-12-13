package dev.springy.payments;

import org.springframework.stereotype.Component;

/** Runtime-switchable faults for the demo scenarios. */
@Component
public class Chaos {
    public volatile long delayMs = 0;
    public volatile boolean fail = false;
}
