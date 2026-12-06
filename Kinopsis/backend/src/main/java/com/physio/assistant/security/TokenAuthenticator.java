package com.physio.assistant.security;

import com.physio.assistant.entity.User;
import com.physio.assistant.repository.UserRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.ZoneId;
import java.util.Optional;

/**
 * Turns a bearer access token into the current account, for HTTP requests (JwtAuthFilter) and
 * WebSocket connections (WebSocketConfig) alike.
 *
 * The signature proves who the caller is; everything else is read from the database on every
 * request, so it takes effect at once rather than when the 15-minute token expires:
 *   - a deleted or deactivated account is rejected,
 *   - a token issued before the last password change, reset or recovery is rejected,
 *   - the role comes from the database, not the token.
 */
@Component
public class TokenAuthenticator {

    public record Account(AuthPrincipal principal, boolean mustChangePassword) {}

    private final JwtService jwtService;
    private final UserRepository userRepository;

    public TokenAuthenticator(JwtService jwtService, UserRepository userRepository) {
        this.jwtService = jwtService;
        this.userRepository = userRepository;
    }

    @Transactional(readOnly = true)
    public Optional<Account> authenticate(String token) {
        return jwtService.verify(token).flatMap(verified -> userRepository.findById(verified.userId())
                .filter(user -> user.getStatus() == User.Status.ACTIVE)
                .filter(user -> issuedAfterPasswordChange(verified, user))
                .map(user -> new Account(new AuthPrincipal(user.getId(), user.getUsername(), user.getRole().name()),
                        user.isMustChangePassword())));
    }

    private static boolean issuedAfterPasswordChange(JwtService.VerifiedToken token, User user) {
        if (user.getPasswordChangedAt() == null) return true;
        // Compared to the millisecond (tokens carry an "iatMs" claim; the column keeps at least
        // milliseconds). LocalDateTime.now() and the stored value share the JVM's zone.
        long changedAtMillis = user.getPasswordChangedAt().atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
        return token.issuedAt().toEpochMilli() >= changedAtMillis;
    }
}
