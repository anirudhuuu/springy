# Build the jar first: mvn -q package  (keeps the image build fast and offline)
FROM eclipse-temurin:21-jre
WORKDIR /app
COPY target/springy-receiver.jar receiver.jar
EXPOSE 47318
ENTRYPOINT ["java", "-Xmx256m", "-XX:+ExitOnOutOfMemoryError", "-jar", "/app/receiver.jar"]
