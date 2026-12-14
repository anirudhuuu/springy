package org.springframework.security.access;

/** Stand-in with Spring Security's class name, so tests can exercise the exception hierarchy check. */
public class AccessDeniedException extends RuntimeException {}
