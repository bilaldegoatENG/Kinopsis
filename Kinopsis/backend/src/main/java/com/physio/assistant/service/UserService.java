package com.physio.assistant.service;

import com.physio.assistant.dto.AuthDtos.AuthResponse;
import com.physio.assistant.dto.UserDtos.*;
import com.physio.assistant.entity.User;
import com.physio.assistant.exception.ApiException;
import com.physio.assistant.repository.PasswordResetCodeRepository;
import com.physio.assistant.repository.UserRepository;
import com.physio.assistant.security.AuthPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;

@Service
public class UserService {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final AuthService authService;
    private final AccountIdentityService identityService;
    private final AuditService auditService;
    private final PasswordResetCodeRepository resetCodeRepository;

    public UserService(UserRepository userRepository, PasswordEncoder passwordEncoder, AuthService authService,
                       AccountIdentityService identityService, AuditService auditService,
                       PasswordResetCodeRepository resetCodeRepository) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.authService = authService;
        this.identityService = identityService;
        this.auditService = auditService;
        this.resetCodeRepository = resetCodeRepository;
    }

    public User require(Long userId) {
        return userRepository.findById(userId).orElseThrow(() -> ApiException.unauthorized("Unknown user"));
    }

    @Transactional(readOnly = true)
    public ProfileResponse getProfile(Long userId) {
        return toProfile(require(userId));
    }

    /**
     * Self-service profile changes. Patients may change only their phone number and email: their
     * name belongs to the clinical record and is maintained by their physiotherapist or an
     * administrator. This is enforced here, whatever the client sends.
     */
    @Transactional
    public ProfileResponse updateProfile(AuthPrincipal me, UpdateProfileRequest req) {
        User user = require(me.userId());
        Map<String, Object> before = snapshot(user);
        if (user.isPatient()) {
            boolean renames = (req.firstName() != null && !req.firstName().trim().equals(user.getFirstName()))
                    || (req.lastName() != null && !req.lastName().trim().equals(user.getLastName()));
            if (renames) throw ApiException.forbidden("Your name is managed by your clinic. Ask your physiotherapist to change it.");
        } else {
            if (req.firstName() == null || req.firstName().isBlank()) throw ApiException.badField("firstName", "First name is required");
            if (req.lastName() == null || req.lastName().isBlank()) throw ApiException.badField("lastName", "Last name is required");
            user.setFirstName(req.firstName().trim());
            user.setLastName(req.lastName().trim());
        }
        user.setPhone(identityService.optionalPhone(req.phone(), user.getId()));
        user.setEmail(identityService.requireEmail(req.email(), user.getId()));
        Map<String, Object> after = snapshot(user);
        if (!before.equals(after)) {
            auditService.record(me, "PROFILE_UPDATED", "USER", user.getId(), user.isPatient() ? user : null,
                    "Updated their own profile", Map.of("before", before, "after", after));
        }
        return toProfile(user);
    }

    /**
     * Changes the caller's password. Every other device is signed out (refresh tokens revoked and
     * older access tokens rejected); this device gets a fresh token pair so it stays signed in.
     */
    @Transactional
    public AuthResponse changePassword(Long userId, ChangePasswordRequest req) {
        User user = require(userId);
        if (!passwordEncoder.matches(req.currentPassword(), user.getPasswordHash())) {
            throw ApiException.badField("currentPassword", "Current password is incorrect");
        }
        if (passwordEncoder.matches(req.newPassword(), user.getPasswordHash())) {
            throw ApiException.badField("newPassword", "Choose a password different from the current one");
        }
        user.changePasswordHash(passwordEncoder.encode(req.newPassword()), false);
        authService.revokeAllSessions(userId);
        resetCodeRepository.consumeAllForUser(userId, LocalDateTime.now());
        return authService.issueTokens(user);
    }

    private static Map<String, Object> snapshot(User u) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("firstName", u.getFirstName());
        m.put("lastName", u.getLastName());
        m.put("phone", Objects.toString(u.getPhone(), ""));
        m.put("email", Objects.toString(u.getEmail(), ""));
        return m;
    }

    private ProfileResponse toProfile(User u) {
        User t = u.getTherapist();
        TherapistSummary therapist = t == null ? null
                : new TherapistSummary(t.getId(), t.getFirstName(), t.getLastName(), t.getEmail(), t.getPhone());
        return new ProfileResponse(u.getId(), u.getUsername(), u.getFirstName(), u.getLastName(), u.getEmail(), u.getPhone(),
                u.getRole().name(), therapist, u.getCreatedAt(), !u.isPatient(), u.isMustChangePassword());
    }
}
