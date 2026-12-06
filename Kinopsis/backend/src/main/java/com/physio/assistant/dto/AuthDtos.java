package com.physio.assistant.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public class AuthDtos {

    public static final String PASSWORD_RULE = "^(?=.*[A-Za-z])(?=.*\\d).+$";
    public static final String PASSWORD_MESSAGE = "Password must contain at least one letter and one number";

    /**
     * Sign in with username and password. {@code email} is accepted only for older clients (the
     * kiosk sync agent) that still send it; the website and app send {@code username}.
     */
    public record LoginRequest(
            @Size(max = 255) String username,
            @Size(max = 255) String email,
            @NotBlank(message = "Password is required") @Size(max = 200) String password
    ) {}

    public record RefreshRequest(@NotBlank(message = "refreshToken is required") String refreshToken) {}

    public record AuthResponse(
            String token,
            String refreshToken,
            long expiresInSeconds,
            UserSummary user
    ) {}

    public record UserSummary(Long id, String username, String firstName, String lastName, String email, String role,
                              boolean mustChangePassword) {}

    // ---------------------------------------------------------------- password recovery

    /** Which recovery channels this server can deliver right now (not per account). */
    public record RecoveryChannels(boolean sms, boolean email) {}

    public record RecoveryRequest(
            @NotBlank(message = "Enter your username") @Size(max = 255) String username,
            @NotBlank @Pattern(regexp = "SMS|EMAIL", message = "Choose SMS or email") String channel
    ) {}

    /** Always the same for existing and unknown usernames. */
    public record RecoveryRequested(String message, int resendAfterSeconds, int codeValidMinutes) {}

    public record RecoveryVerifyRequest(
            @NotBlank(message = "Enter your username") @Size(max = 255) String username,
            @NotBlank(message = "Enter the code") @Pattern(regexp = "^\\d{6}$", message = "The code has 6 digits") String code
    ) {}

    public record RecoveryVerified(String resetToken, int expiresInSeconds) {}

    public record RecoveryResetRequest(
            @NotBlank @Size(max = 200) String resetToken,
            @NotBlank(message = "New password is required")
            @Size(min = 8, max = 72, message = "Password must be 8-72 characters")
            @Pattern(regexp = PASSWORD_RULE, message = PASSWORD_MESSAGE)
            String newPassword
    ) {}
}
