package com.physio.assistant.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Past;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.time.LocalDateTime;

public class UserDtos {

    public record ProfileResponse(
            Long id, String username, String firstName, String lastName, String email, String phone, String role,
            TherapistSummary therapist, LocalDateTime createdAt,
            /** Which profile fields this user may change themselves (patients: phone and email only). */
            boolean canEditName, boolean mustChangePassword
    ) {}

    public record TherapistSummary(Long id, String firstName, String lastName, String email, String phone) {}

    /**
     * Self-service profile update. Patients may change only their email (required) and phone number (optional) (their
     * name is part of the clinical record and is maintained by the clinic); staff may also change
     * their name. Usernames are changed by an administrator.
     */
    public record UpdateProfileRequest(
            @Size(max = 100) String firstName,
            @Size(max = 100) String lastName,
            @Size(max = 30) String phone,
            @NotBlank(message = "Email address is required") @Size(max = 255) String email
    ) {}

    public record ChangePasswordRequest(
            @NotBlank(message = "Current password is required") String currentPassword,
            @NotBlank(message = "New password is required")
            @Size(min = 8, max = 72, message = "Password must be 8-72 characters")
            @Pattern(regexp = AuthDtos.PASSWORD_RULE, message = AuthDtos.PASSWORD_MESSAGE)
            String newPassword
    ) {}

    /** A patient as listed and viewed by their physiotherapist. */
    public record PatientSummary(
            Long id, String username, String firstName, String lastName, String email,
            int activeAssignments, LocalDateTime lastSessionAt,
            String accountStatus, String rehabStatus,
            String phone, LocalDate dateOfBirth, String primaryCondition,
            LocalDateTime registeredAt,
            /** Only on account creation: whether the sign-in details were emailed to the patient. */
            Boolean welcomeEmailSent
    ) {
        public PatientSummary withWelcomeEmailSent(boolean sent) {
            return new PatientSummary(id, username, firstName, lastName, email, activeAssignments, lastSessionAt, accountStatus, rehabStatus,
                    phone, dateOfBirth, primaryCondition, registeredAt, sent);
        }
    }

    /** Links an existing patient account to the caller by username ({@code email}: older clients only). */
    public record LinkPatientRequest(@Size(max = 50) String username, @Size(max = 255) String email) {}

    private static final String REHAB_STATUS_RULE = "ASSESSMENT|IN_TREATMENT|ON_HOLD|DISCHARGED";

    /** A physiotherapist creates an account for a new patient, linked to themselves. */
    public record CreatePatientRequest(
            @NotBlank(message = "First name is required") @Size(max = 100) String firstName,
            @NotBlank(message = "Last name is required") @Size(max = 100) String lastName,
            @Size(max = 50) String username,
            @Size(max = 30) String phone,
            @NotBlank(message = "Email address is required") @Size(max = 255) String email,
            @NotBlank(message = "A temporary password is required")
            @Size(min = 8, max = 72, message = "Password must be 8-72 characters")
            @Pattern(regexp = AuthDtos.PASSWORD_RULE, message = AuthDtos.PASSWORD_MESSAGE)
            String temporaryPassword,
            @NotNull(message = "Date of birth is required")
            @Past(message = "Date of birth must be in the past") LocalDate dateOfBirth,
            @Size(max = 255) String primaryCondition,
            @Pattern(regexp = REHAB_STATUS_RULE, message = "Unknown rehabilitation status") String rehabStatus
    ) {}

    /** Staff (the treating physiotherapist or an administrator) edit a patient's profile. */
    public record UpdatePatientRequest(
            @NotBlank(message = "First name is required") @Size(max = 100) String firstName,
            @NotBlank(message = "Last name is required") @Size(max = 100) String lastName,
            @Size(max = 30) String phone,
            @NotBlank(message = "Email address is required") @Size(max = 255) String email,
            @NotNull(message = "Date of birth is required")
            @Past(message = "Date of birth must be in the past") LocalDate dateOfBirth,
            @Size(max = 255) String primaryCondition,
            @NotBlank(message = "Rehabilitation status is required")
            @Pattern(regexp = REHAB_STATUS_RULE, message = "Unknown rehabilitation status") String rehabStatus
    ) {}

    public record AccountStatusRequest(
            @NotBlank(message = "status is required")
            @Pattern(regexp = "ACTIVE|DISABLED", message = "status must be ACTIVE or DISABLED") String status
    ) {}

    public record NoteRequest(
            @NotBlank(message = "The note cannot be empty") @Size(max = 4000, message = "Notes are limited to 4000 characters")
            String text
    ) {}

    public record NoteResponse(Long id, String text, String authorName, boolean writtenByMe, LocalDateTime createdAt) {}
}
