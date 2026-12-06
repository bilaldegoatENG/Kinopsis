package com.physio.assistant.security;

import java.security.Principal;

/**
 * The authenticated user attached to the SecurityContext by JwtAuthFilter. Implements
 * Principal so Authentication.getName() returns the username.
 */
public record AuthPrincipal(Long userId, String username, String role) implements Principal {
    @Override
    public String getName() {
        return username;
    }

    public boolean isTherapist() {
        return "THERAPIST".equals(role) || "ADMIN".equals(role);
    }
}
