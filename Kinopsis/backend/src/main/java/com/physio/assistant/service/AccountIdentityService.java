package com.physio.assistant.service;

import com.physio.assistant.entity.User;
import com.physio.assistant.exception.ApiException;
import com.physio.assistant.repository.UserRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Objects;
import java.util.regex.Pattern;

/**
 * The identifiers of an account: username (sign-in name), phone number and optional email.
 * Every create and edit path (admin, physiotherapist, the user themselves) goes through here, so
 * the rules are the same everywhere. The database constraints (V6_2) back these checks up when
 * two requests race for the same value.
 */
@Service
public class AccountIdentityService {

    private static final Pattern EMAIL = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");

    private final UserRepository userRepository;
    private final AuthService authService;
    private final String phoneRegion;

    public AccountIdentityService(UserRepository userRepository, AuthService authService,
                                  @Value("${app.phone.default-region:LB}") String phoneRegion) {
        this.userRepository = userRepository;
        this.authService = authService;
        this.phoneRegion = phoneRegion;
    }

    public record UsernameCheck(String username, boolean valid, boolean available, String message, String suggestion) {}

    // ---------------------------------------------------------------- username

    /** The first free username for a name: minna.zeidan, then minna.zeidan2, minna.zeidan3, ... */
    @Transactional(readOnly = true)
    public String suggestUsername(String firstName, String lastName) {
        String base = UsernameRules.baseFor(firstName, lastName);
        return UsernameRules.firstAvailable(base, userRepository.findUsernamesStartingWith(base));
    }

    /** For the live check in the account forms. excludeUserId: the account being edited, if any. */
    @Transactional(readOnly = true)
    public UsernameCheck checkUsername(String raw, Long excludeUserId) {
        String username = UsernameRules.normalize(raw);
        if (!UsernameRules.isValid(username)) {
            return new UsernameCheck(username, false, false, UsernameRules.RULE_MESSAGE, null);
        }
        boolean free = isUsernameFree(username, excludeUserId);
        return new UsernameCheck(username, true, free, free ? "Available" : "This username is already taken",
                free ? null : UsernameRules.firstAvailable(username, userRepository.findUsernamesStartingWith(username)));
    }

    /**
     * The username to store: the one given (normalised, validated, free), or a suggestion from
     * the name when none was given (older clients).
     */
    public String requireUsername(String raw, String firstName, String lastName, Long excludeUserId) {
        if (raw == null || raw.isBlank()) return suggestUsername(firstName, lastName);
        String username = UsernameRules.normalize(raw);
        if (!UsernameRules.isValid(username)) throw ApiException.badField("username", UsernameRules.RULE_MESSAGE);
        if (!isUsernameFree(username, excludeUserId)) {
            throw ApiException.conflictField("username", "This username is already taken. Choose another one.");
        }
        return username;
    }

    private boolean isUsernameFree(String username, Long excludeUserId) {
        return userRepository.findByUsername(username).map(u -> u.getId().equals(excludeUserId)).orElse(true);
    }

    // ---------------------------------------------------------------- phone

    /** Phone is optional: null when none was given; otherwise it must be valid and unused. */
    public String optionalPhone(String raw, Long excludeUserId) {
        if (raw == null || raw.isBlank()) return null;
        return requirePhone(raw, excludeUserId);
    }

    /** E.164 form of a required, valid phone number that no other account uses. */
    public String requirePhone(String raw, Long excludeUserId) {
        if (raw == null || raw.isBlank()) throw ApiException.badField("phone", "Phone number is required");
        String e164 = PhoneNumbers.toE164(raw, phoneRegion);
        if (e164 == null) throw ApiException.badField("phone", PhoneNumbers.INVALID_MESSAGE);
        userRepository.findByPhone(e164).ifPresent(other -> {
            if (!other.getId().equals(excludeUserId)) {
                throw ApiException.conflictField("phone", "This phone number is already used by another account");
            }
        });
        return e164;
    }

    // ---------------------------------------------------------------- email

    /** Every account has an email address: it receives the sign-in details and password reset codes. */
    public String requireEmail(String raw, Long excludeUserId) {
        if (raw == null || raw.isBlank()) throw ApiException.badField("email", "Email address is required");
        return optionalEmail(raw, excludeUserId);
    }

    /** Normalised email, or null when none was given. If given it must be valid and unused. */
    public String optionalEmail(String raw, Long excludeUserId) {
        if (raw == null || raw.isBlank()) return null;
        String email = AuthService.normalizeEmail(raw);
        if (email.length() > 255 || !EMAIL.matcher(email).matches()) {
            throw ApiException.badField("email", "Enter a valid email address");
        }
        if (excludeUserId != null) {
            User self = userRepository.findById(excludeUserId).orElse(null);
            if (self != null && self.getEmail() != null
                    && Objects.equals(AuthService.mailboxKey(self.getEmail()), AuthService.mailboxKey(email))) {
                return email; // unchanged (or a Gmail variant of their own address)
            }
        }
        try {
            authService.assertEmailAvailable(email, "This email address is already used by another account");
        } catch (ApiException e) {
            throw ApiException.conflictField("email", e.getMessage());
        }
        return email;
    }
}
