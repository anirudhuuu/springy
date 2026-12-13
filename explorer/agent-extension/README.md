# springy-agent-extension

An extension for the stock OpenTelemetry Java agent. It captures Spring metadata with no change to the app:

- app name, Java, Spring Boot and Spring Framework versions
- active and default profiles
- context id and parent (hierarchy)
- all beans (name, user class, scope, kind: application / framework / infrastructure)
- Spring MVC mappings (HTTP methods, patterns, handler)

## How it works

Advice on `AbstractApplicationContext.finishRefresh()` hands the context to a callback, using only JDK types, so nothing is injected into the app's class loader. A daemon thread reads the context by reflection, off the startup path. Failures are logged and never reach the app.

## Build and attach

```sh
mvn -q package            # target/springy-agent-extension.jar (Java 17+)
-javaagent:opentelemetry-javaagent.jar -Dotel.javaagent.extensions=springy-agent-extension.jar
```

Output: `SPRINGY_METADATA_FILE` (JSON file) and/or `SPRINGY_RECEIVER_URL` (POST to `/v1/spring-metadata`). Both are optional.
