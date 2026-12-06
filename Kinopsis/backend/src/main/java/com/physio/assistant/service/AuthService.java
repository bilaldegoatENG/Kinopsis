package com.physio.assistant.service;

import com.physio.assistant.dto.AuthDtos.*;
import com.physio.assistant.entity.RefreshToken;
import com.physio.assistant.entity.User;
import com.physio.assistant.exception.ApiException;
import com.physio.assistant.repository.RefreshTokenRepository;
import com.physio.assistant.repository.UserRepository;
import com.physio.assistant.security.JwtService;
import com.physio.assistant.security.RateLimiter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;

@Service
public class AuthService {

    private final UserRepository userRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final int refreshTokenDays;
    private final SecureRandom random = new SecureRandom();
    private final RateLimiter failedLoginsByAccount = new RateLimiter(10, Duration.ofMinutes(15));
    private final RateLimiter failedLoginsByIp = new RateLimiter(50, Duration.ofMinutes(15));
    /** Compared against when the username is unknown, so both cases cost one BCrypt check. */
    private final String dummyHash;

    public AuthService(UserRepository userRepository, RefreshTokenRepository refreshTokenRepository,
                       PasswordEncoder passwordEncoder, JwtService jwtService,
                       @Value("${app.jwt.refresh-token-days}") int refreshTokenDays) {
        this.userRepository = userRepository;
        this.refreshTokenRepository = refreshTokenRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.refreshTokenDays = refreshTokenDays;
        this.dummyHash = passwordEncoder.encode(java.util.UUID.randomUUID().toString());
    }

    public static String normalizeEmail(String email) {
        if (email == null || email.isBlank()) return null;
        return email.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * The mailbox an address delivers to. Gmail ignores dots and anything after "+" in the
     * name, and googlemail.com is the same service, so j.smith+rehab@gmail.com and
     * jsmith@googlemail.com are one inbox. Other providers are compared as written.
     */
    public static String mailboxKey(String email) {
        String e = normalizeEmail(email);
        if (e == null) return null;
        int at = e.lastIndexOf('@');
        if (at < 0) return e;
        String local = e.substring(0, at);
        String domain = e.substring(at + 1);
        if (!domain.equals("gmail.com") && !domain.equals("googlemail.com")) return e;
        int plus = local.indexOf('+');
        if (plus >= 0) local = local.substring(0, plus);
        return local.replace(".", "") + "@gmail.com";
    }

    /** One account per mailbox: refuses an address already used, including Gmail variants of it. */
    public void assertEmailAvailable(String email, String conflictMessage) {
        String normalized = normalizeEmail(email);
        if (userRepository.existsByEmailIgnoreCase(normalized)) throw ApiException.conflict(conflictMessage);
        String key = mailboxKey(normalized);
        if (key.endsWith("@gmail.com")) {
            for (String domain : List.of("@gmail.com", "@googlemail.com")) {
                for (User u : userRepository.findByEmailEndingWithIgnoreCase(domain)) {
                    if (key.equals(mailboxKey(u.getEmail()))) throw ApiException.conflict(conflictMessage);
                }
            }
        }
    }

    /**
     * Signs in with username + password. Every failure gives the same message, takes about the same
     * time (a password hash is checked even for unknown usernames) and counts towards the limits
     * below, so the response never tells whether a username exists.
     *
     * Limits: 10 failed attempts per username and 50 per IP address within 15 minutes, after which
     * further attempts are refused (429) until the window passes.
     */
    @Transactional
    public AuthResponse login(LoginRequest req, String clientIp) {
        return login(req, clientIp, false);
    }

    /** Kiosk sign-in: same checks and limits, but only patient accounts may use it. */
    @Transactional
    public AuthResponse kioskLogin(LoginRequest req, String clientIp) {
        return login(req, clientIp, true);
    }

    private AuthResponse login(LoginRequest req, String clientIp, boolean patientOnly) {
        boolean byUsername = req.username() != null && !req.username().isBlank();
        String identifier = byUsername ? UsernameRules.normalize(req.username()) : normalizeEmail(req.email());
        if (identifier == null || identifier.isBlank()) throw ApiException.badField("username", "Enter your username");
        String userKey = "u:" + identifier;
        String ipKey = "ip:" + clientIp;
        if (!failedLoginsByAccount.allowed(userKey) || !failedLoginsByIp.allowed(ipKey)) {
            throw ApiException.tooManyRequests("Too many sign-in attempts. Wait 15 minutes and try again, or reset your password.");
        }
        // Older clients (the kiosk sync agent) still sign in with the email address.
        User user = (byUsername ? userRepository.findByUsername(identifier) : userRepository.findByEmailIgnoreCase(identifier))
                .orElse(null);
        boolean passwordOk = passwordEncoder.matches(req.password(), user == null ? dummyHash : user.getPasswordHash());
        if (user == null || !passwordOk) {
            failedLoginsByAccount.record(userKey);
            failedLoginsByIp.record(ipKey);
            throw ApiException.unauthorized("Invalid username or password");
        }
        if (user.getStatus() != User.Status.ACTIVE) {
            throw ApiException.forbidden("This account has been disabled");
        }
        if (patientOnly && user.getRole() != User.Role.PATIENT) {
            throw ApiException.forbidden("The kiosk is for patient accounts. Staff should sign in on the website.");
        }
        failedLoginsByAccount.reset(userKey);
        return issueTokens(user);
    }

    /** Rotates the refresh token: the presented token is revoked and a new pair is issued. */
    // noRollbackFor: the reuse-detection revocation below must be committed even though we then reject the request.
    @Transactional(noRollbackFor = ApiException.class)
    public AuthResponse refresh(RefreshRequest req) {
        RefreshToken stored = refreshTokenRepository.findByTokenHash(sha256(req.refreshToken()))
                .orElseThrow(() -> ApiException.unauthorized("Invalid refresh token"));
        User user = stored.getUser();
        if (stored.getRevokedAt() != null) {
            // Reuse of an already-rotated token suggests theft: revoke the whole family for this user.
            refreshTokenRepository.revokeAllForUser(user.getId(), LocalDateTime.now());
            throw ApiException.unauthorized("Refresh token has been revoked");
        }
        if (!stored.isUsable()) {
            throw ApiException.unauthorized("Refresh token has expired");
        }
        if (user.getStatus() != User.Status.ACTIVE) {
            throw ApiException.forbidden("This account has been disabled");
        }
        stored.setRevokedAt(LocalDateTime.now());
        return issueTokens(user);
    }

    @Transactional
    public void logout(RefreshRequest req) {
        refreshTokenRepository.findByTokenHash(sha256(req.refreshToken())).ifPresent(t -> {
            if (t.getRevokedAt() == null) t.setRevokedAt(LocalDateTime.now());
        });
    }

    @Transactional
    public void revokeAllSessions(Long userId) {
        refreshTokenRepository.revokeAllForUser(userId, LocalDateTime.now());
    }

    /** A new access + refresh token pair for the user (after sign-in, or to keep the current device signed in). */
    public AuthResponse issueTokens(User user) {
        String token = jwtService.generateAccessToken(user.getId(), user.getRole().name());

        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String refreshToken = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        RefreshToken record = new RefreshToken();
        record.setUser(user);
        record.setTokenHash(sha256(refreshToken));
        record.setExpiresAt(LocalDateTime.now().plusDays(refreshTokenDays));
        refreshTokenRepository.save(record);

        return new AuthResponse(token, refreshToken, jwtService.getAccessTokenSeconds(), toSummary(user));
    }

    public static UserSummary toSummary(User user) {
        return new UserSummary(user.getId(), user.getUsername(), user.getFirstName(), user.getLastName(), user.getEmail(),
                user.getRole().name(), user.isMustChangePassword());
    }

    static String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
