FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src ./src
RUN mvn -q -B package -DskipTests

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /src/target/simple-catalog-*.jar app.jar
EXPOSE 8080
# JAVA_TOOL_OPTIONS is where the explorer's -javaagent goes later; empty by default.
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
