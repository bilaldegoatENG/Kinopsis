package com.physio.assistant.service;

import com.physio.assistant.dto.AuthDtos.*;
import com.physio.assistant.entity.PasswordResetCode;
import com.physio.assistant.entity.User;
import com.physio.assistant.exception.ApiException;
import com.physio.assistant.repository.PasswordResetCodeRepository;
import com.physio.assistant.repository.UserRepository;
import com.physio.assistant.security.AuthPrincipal;
import com.physio.assistant.security.RateLimiter;
import com.physio.assistant.sms.SmsSender;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import java.util.Optional;

/**
 * Self-service password recovery on the website:
 *
 *   1. request: username + channel (SMS or EMAIL). A 6-digit code is sent to the phone number or
 *      email on file. The answer is identical whether or not the account exists, has that
 *      contact method, or has hit a limit, so the endpoint cannot be used to discover accounts.
 *   2. verify:  username + code. Returns a short-lived reset token.
 *   3. reset:   reset token + new password. The old password stops working at once, every
 *      session is signed out, and every outstanding code is invalidated.
 *
 * Security: codes and reset tokens are stored only as HMAC-SHA256 hashes (keyed with a server
 * secret, so a database leak does not allow guessing the 6-digit codes offline); a code is valid
 * for 5 minutes, single-use, and dies after 5 wrong attempts; a new code replaces the previous
 * one; at most 3 codes per account per 15 minutes, one per minute per username, and per-IP
 * limits on every step.
 */
@Service
public class PasswordRecoveryService {

    private static final Logger log = LoggerFactory.getLogger(PasswordRecoveryService.class);

    static final int CODE_VALID_MINUTES = 5;
    static final int MAX_ATTEMPTS = 5;
    static final int RESEND_AFTER_SECONDS = 60;
    static final int MAX_CODES_PER_WINDOW = 3;
    static final Duration CODE_WINDOW = Duration.ofMinutes(15);
    static final int RESET_TOKEN_MINUTES = 10;

    private static final String INVALID_CODE = "The code is incorrect or has expired. After 5 wrong attempts, request a new code.";
    private static final String INVALID_RESET = "This password reset has expired. Please start again.";

    private final UserRepository userRepository;
    private final PasswordResetCodeRepository codeRepository;
    private final PasswordEncoder passwordEncoder;
    private final AuthService authService;
    private final AuditService auditService;
    private final AccountEmailService emailService;
    private final SmsSender smsSender;
    private final byte[] hmacKey;
    private final SecureRandom random = new SecureRandom();

    // Same treatment for every username, existing or not (no account discovery through limits).
    private final RateLimiter requestCooldown = new RateLimiter(1, Duration.ofSeconds(RESEND_AFTER_SECONDS));
    private final RateLimiter requestsByIp = new RateLimiter(10, Duration.ofMinutes(15));
    private final RateLimiter verifiesByUsername = new RateLimiter(10, Duration.ofMinutes(15));
    private final RateLimiter verifiesByIp = new RateLimiter(30, Duration.ofMinutes(15));
    private final RateLimiter resetsByIp = new RateLimiter(20, Duration.ofMinutes(15));

    public PasswordRecoveryService(UserRepository userRepository, PasswordResetCodeRepository codeRepository,
                                   PasswordEncoder passwordEncoder, AuthService authService, AuditService auditService,
                                   AccountEmailService emailService, SmsSender smsSender,
                                   @Value("${app.recovery.secret:${app.jwt.secret}}") String secret) {
        this.userRepository = userRepository;
        this.codeRepository = codeRepository;
        this.passwordEncoder = passwordEncoder;
        this.authService = authService;
        this.auditService = auditService;
        this.emailService = emailService;
        this.smsSender = smsSender;
        this.hmacKey = ("kinopsis-password-recovery:" + secret).getBytes(StandardCharsets.UTF_8);
    }

    /** Channels the server can deliver at all (a configuration fact, the same for every user). */
    public RecoveryChannels channels() {
        return new RecoveryChannels(smsSender.isAvailable(), emailService.isAvailable());
    }

    // ---------------------------------------------------------------- 1. request a code

    @Transactional
    public RecoveryRequested request(RecoveryRequest req, String clientIp) {
        boolean sms = PasswordResetCode.SMS.equals(req.channel());
        if (sms && !smsSender.isAvailable()) {
            throw ApiException.badField("channel", "Text messages are not available right now. Choose email, or contact your clinic.");
        }
        if (!sms && !emailService.isAvailable()) {
            throw ApiException.badField("channel", "Email is not available right now. Choose text message, or contact your clinic.");
        }
        String username = UsernameRules.normalize(req.username());
        if (!requestsByIp.tryAcquire(clientIp)) {
            throw ApiException.tooManyRequests("Too many requests from this device. Wait 15 minutes and try again.");
        }
        if (!requestCooldown.tryAcquire(username)) {
            throw ApiException.tooManyRequests("Please wait a minute before requesting another code.");
        }

        userRepository.findByUsername(username)
                .filter(u -> u.getStatus() == User.Status.ACTIVE)
                .ifPresent(user -> issueCode(user, sms, clientIp));

        String where = sms ? "a phone number" : "an email address";
        return new RecoveryRequested("If this username has " + where + " on file, we have sent a 6-digit code to it. "
                + "It expires in " + CODE_VALID_MINUTES + " minutes.", RESEND_AFTER_SECONDS, CODE_VALID_MINUTES);
    }

    private void issueCode(User user, boolean sms, String clientIp) {
        String destination = sms ? user.getPhone() : user.getEmail();
        if (destination == null || (sms && !PhoneNumbers.isE164(destination))) return;
        LocalDateTime now = LocalDateTime.now();
        if (codeRepository.countByUserIdAndCreatedAtAfter(user.getId(), now.minus(CODE_WINDOW)) >= MAX_CODES_PER_WINDOW) {
            log.info("Recovery code for user #{} not sent: limit of {} codes per {} minutes reached.",
                    user.getId(), MAX_CODES_PER_WINDOW, CODE_WINDOW.toMinutes());
            return;
        }
        codeRepository.consumeAllForUser(user.getId(), now); // a new code replaces any previous one

        String code = String.format("%06d", random.nextInt(1_000_000));
        PasswordResetCode record = new PasswordResetCode();
        record.setUser(user);
        record.setChannel(sms ? PasswordResetCode.SMS : PasswordResetCode.EMAIL);
        record.setCodeHash(hmac("code:" + user.getId() + ":" + code));
        record.setExpiresAt(now.plusMinutes(CODE_VALID_MINUTES));
        record.setRequestIp(clientIp);
        codeRepository.save(record);

        boolean delivered;
        if (sms) {
            try {
                smsSender.send(destination, "Your Kinopsis verification code is " + code + ". It expires in "
                        + CODE_VALID_MINUTES + " minutes. Never share it.");
                delivered = true;
            } catch (SmsSender.SmsDeliveryException e) {
                log.warn("Recovery SMS for user #{} failed: {}", user.getId(), e.getMessage());
                delivered = false;
            }
        } else {
            delivered = emailService.sendRecoveryCode(user, code, CODE_VALID_MINUTES);
        }
        if (!delivered) record.setConsumedAt(now); // never leave a usable code nobody received
    }

    // ---------------------------------------------------------------- 2. verify the code

    @Transactional(noRollbackFor = ApiException.class) // failed attempts must be counted
    public RecoveryVerified verify(RecoveryVerifyRequest req, String clientIp) {
        String username = UsernameRules.normalize(req.username());
        if (!verifiesByIp.tryAcquire(clientIp) || !verifiesByUsername.tryAcquire(username)) {
            throw ApiException.tooManyRequests("Too many attempts. Wait 15 minutes and request a new code.");
        }
        LocalDateTime now = LocalDateTime.now();
        Optional<PasswordResetCode> open = userRepository.findByUsername(username)
                .filter(u -> u.getStatus() == User.Status.ACTIVE)
                .flatMap(u -> codeRepository.findLatestOpen(u.getId(), now))
                .filter(c -> c.getVerifiedAt() == null);
        if (open.isEmpty()) throw ApiException.badField("code", INVALID_CODE);

        PasswordResetCode code = open.get();
        code.setAttempts(code.getAttempts() + 1);
        boolean match = constantTimeEquals(code.getCodeHash(), hmac("code:" + code.getUser().getId() + ":" + req.code()));
        if (!match) {
            if (code.getAttempts() >= MAX_ATTEMPTS) code.setConsumedAt(now);
            throw ApiException.badField("code", INVALID_CODE);
        }
        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String resetToken = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        code.setVerifiedAt(now);
        code.setResetTokenHash(hmac("reset:" + resetToken));
        code.setResetExpiresAt(now.plusMinutes(RESET_TOKEN_MINUTES));
        return new RecoveryVerified(resetToken, RESET_TOKEN_MINUTES * 60);
    }

    // ---------------------------------------------------------------- 3. set the new password

    @Transactional
    public void reset(RecoveryResetRequest req, String clientIp) {
        if (!resetsByIp.tryAcquire(clientIp)) {
            throw ApiException.tooManyRequests("Too many attempts. Wait 15 minutes and try again.");
        }
        LocalDateTime now = LocalDateTime.now();
        PasswordResetCode code = codeRepository.findByResetTokenHash(hmac("reset:" + req.resetToken()))
                .filter(c -> c.getConsumedAt() == null && c.getVerifiedAt() != null
                        && c.getResetExpiresAt() != null && c.getResetExpiresAt().isAfter(now))
                .orElseThrow(() -> ApiException.badRequest(INVALID_RESET));
        User user = code.getUser();
        if (user.getStatus() != User.Status.ACTIVE) throw ApiException.badRequest(INVALID_RESET);

        user.changePasswordHash(passwordEncoder.encode(req.newPassword()), false);
        codeRepository.consumeAllForUser(user.getId(), now);
        authService.revokeAllSessions(user.getId());
        auditService.record(new AuthPrincipal(user.getId(), user.getUsername(), user.getRole().name()),
                "PASSWORD_RECOVERED", "USER", user.getId(), user.isPatient() ? user : null,
                "Password reset with a verification code (" + code.getChannel().toLowerCase() + "); all sessions signed out",
                Map.of("channel", code.getChannel()));
    }

    // ---------------------------------------------------------------- helpers

    private String hmac(String value) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(hmacKey, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static boolean constantTimeEquals(String a, String b) {
        return MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
    }
}
