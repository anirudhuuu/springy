# The public read-only demo of Springy: the receiver and UI, serving a recorded session.
# Build and run locally:   docker build -t springy-demo . && docker run --rm -p 8080:8080 springy-demo
# Then open http://127.0.0.1:8080
# Nothing is accepted from outside: ingest, the Try-it proxy and clearing are switched off (SPRINGY_DEMO).

FROM maven:3.9-eclipse-temurin-21 AS receiver
WORKDIR /src
COPY explorer/receiver/pom.xml .
RUN mvn -q -B dependency:go-offline
COPY explorer/receiver/src ./src
RUN mvn -q -B package -DskipTests

FROM node:22-alpine AS ui
WORKDIR /src
COPY explorer/ui/package.json explorer/ui/package-lock.json ./
RUN npm ci
COPY explorer/ui ./
RUN npm run build

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=receiver /src/target/springy-receiver.jar /app/springy-receiver.jar
COPY --from=ui /src/dist /app/ui
COPY demo/recording /app/recording
ENV SPRINGY_DEMO=true \
    SPRINGY_DATA_DIR=/app/recording \
    SPRINGY_UI_DIR=/app/ui \
    SPRINGY_BIND=0.0.0.0 \
    PORT=8080
EXPOSE 8080
CMD ["java", "-Xmx256m", "-XX:+ExitOnOutOfMemoryError", "-jar", "/app/springy-receiver.jar"]
