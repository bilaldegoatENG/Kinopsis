package com.physio.assistant.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.lang.NonNull;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;
import java.util.Optional;

/**
 * Authenticates requests that carry a bearer access token (see TokenAuthenticator for what is
 * checked against the database on every request).
 *
 * An account whose password was set by an administrator or physiotherapist must choose its own
 * before doing anything else: until then only reading the profile, changing the password and
 * signing out are allowed. The rule is enforced here, not only in the app's screens.
 */
@Component
public class JwtAuthFilter extends OncePerRequestFilter {

    public static final String PASSWORD_CHANGE_REQUIRED = "PASSWORD_CHANGE_REQUIRED";

    private final TokenAuthenticator tokenAuthenticator;

    public JwtAuthFilter(TokenAuthenticator tokenAuthenticator) {
        this.tokenAuthenticator = tokenAuthenticator;
    }

    @Override
    protected void doFilterInternal(
            @NonNull HttpServletRequest request,
            @NonNull HttpServletResponse response,
            @NonNull FilterChain filterChain
    ) throws ServletException, IOException {

        String header = request.getHeader("Authorization");
        if (header != null && header.startsWith("Bearer ")) {
            Optional<TokenAuthenticator.Account> account = tokenAuthenticator.authenticate(header.substring(7));
            if (account.isPresent()) {
                AuthPrincipal principal = account.get().principal();
                if (account.get().mustChangePassword() && !allowedBeforePasswordChange(request)) {
                    JsonErrorWriter.write(request, response, HttpServletResponse.SC_FORBIDDEN, PASSWORD_CHANGE_REQUIRED,
                            "Choose a new password before continuing.");
                    return;
                }
                var authToken = new UsernamePasswordAuthenticationToken(
                        principal, null, List.of(new SimpleGrantedAuthority("ROLE_" + principal.role())));
                SecurityContextHolder.getContext().setAuthentication(authToken);
            }
            // An invalid/expired token (or a disabled or deleted account) is simply not attached to
            // the security context; the request continues unauthenticated and SecurityConfig
            // rejects it with 401 where authentication is required. Public endpoints such as
            // /api/auth/login keep working with a stale header present.
        }
        filterChain.doFilter(request, response);
    }

    private static boolean allowedBeforePasswordChange(HttpServletRequest request) {
        String path = request.getRequestURI();
        String method = request.getMethod();
        return path.startsWith("/api/auth/")
                || ("GET".equals(method) && path.equals("/api/users/me"))
                || ("PUT".equals(method) && path.equals("/api/users/me/password"))
                || "OPTIONS".equals(method);
    }
}
