package com.physio.assistant.dto;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.*;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

public class AdminDtos {

    public record AdminUserResponse(
            Long id, String username, String firstName, String lastName, String email, String phone, String role, String status,
            Long therapistId, String therapistName, Long patientCount, String rehabStatus,
            /** True when the account still needs a phone number, or the stored one is not in E.164 form (older records). */
            boolean phoneNeedsUpdate, boolean mustChangePassword,
            LocalDateTime createdAt, LocalDateTime updatedAt,
            /** Only on account creation: whether the sign-in details were emailed to the user. */
            Boolean welcomeEmailSent
    ) {
        public AdminUserResponse withWelcomeEmailSent(boolean sent) {
            return new AdminUserResponse(id, username, firstName, lastName, email, phone, role, status, therapistId, therapistName,
                    patientCount, rehabStatus, phoneNeedsUpdate, mustChangePassword, createdAt, updatedAt, sent);
        }
    }

    public record CreateUserRequest(
            @NotBlank(message = "First name is required") @Size(max = 100) String firstName,
            @NotBlank(message = "Last name is required") @Size(max = 100) String lastName,
            /** The suggested or edited username; generated from the name when omitted. */
            @Size(max = 50) String username,
            /** Required; any common format, stored as E.164. */
            @Size(max = 30) String phone,
            /** Optional. */
            @NotBlank(message = "Email address is required") @Size(max = 255) String email,
            @NotBlank(message = "A temporary password is required")
            @Size(min = 8, max = 72, message = "Password must be 8-72 characters")
            @Pattern(regexp = AuthDtos.PASSWORD_RULE, message = AuthDtos.PASSWORD_MESSAGE)
            String temporaryPassword,
            @NotBlank @Pattern(regexp = "PATIENT|THERAPIST|ADMIN", message = "role must be PATIENT, THERAPIST or ADMIN") String role,
            /** Optional: assign a new patient to this therapist straight away. */
            Long therapistId,
            /** Required for patients (checked in AdminService), ignored for staff accounts. */
            @Past(message = "Date of birth must be in the past") LocalDate dateOfBirth
    ) {}

    /** An administrator edits any account's identity and contact details. */
    public record UpdateUserRequest(
            @NotBlank(message = "First name is required") @Size(max = 100) String firstName,
            @NotBlank(message = "Last name is required") @Size(max = 100) String lastName,
            @NotBlank(message = "Username is required") @Size(max = 50) String username,
            @Size(max = 30) String phone,
            @NotBlank(message = "Email address is required") @Size(max = 255) String email
    ) {}

    /** password null: the server generates a temporary one and returns it once. */
    public record ResetPasswordRequest(
            @Size(min = 8, max = 72, message = "Password must be 8-72 characters")
            @Pattern(regexp = AuthDtos.PASSWORD_RULE, message = AuthDtos.PASSWORD_MESSAGE)
            String password,
            /** Default true: the user must choose their own password at next sign-in. */
            Boolean requireChange,
            /** Email a generated password to the user's address on file (ignored for a typed password). */
            Boolean sendEmail
    ) {}

    /**
     * temporaryPassword is only present when the server generated it; it is never stored or logged.
     * emailSent: the generated password was handed to the mail server.
     */
    public record ResetPasswordResponse(String temporaryPassword, boolean mustChangePassword, boolean emailSent) {}

    /** What a permanent deletion would remove, and why it may be refused. */
    public record DeletionPreview(
            Long id, String username, String fullName, String role,
            long assessments, long prescriptions, long sessions, long performances, long reports, long notes, long videos,
            long assignedPatients, List<String> blockers
    ) {}

    public record DeleteUserRequest(
            @NotBlank(message = "Type the username to confirm") @Size(max = 50) String confirmUsername
    ) {}

    public record ChangeRoleRequest(
            @NotBlank @Pattern(regexp = "PATIENT|THERAPIST|ADMIN", message = "role must be PATIENT, THERAPIST or ADMIN") String role,
            @Size(max = 500) String reason,
            /** Required (true) to change the role of a patient who has clinical records; the records are kept. */
            Boolean confirmClinicalHistory
    ) {}

    /** What would be left behind if a patient's role changes. */
    public record ClinicalRecordSummary(long assessments, long prescriptions, long sessions) {
        public boolean any() { return assessments + prescriptions + sessions > 0; }
    }

    /** A physiotherapist a patient can be transferred to. */
    public record TherapistOption(Long id, String name, String username) {}

    public record ChangeStatusRequest(
            @NotBlank @Pattern(regexp = "ACTIVE|DISABLED", message = "status must be ACTIVE or DISABLED") String status,
            @Size(max = 500) String reason
    ) {}

    /** therapistId null removes the assignment. */
    public record AssignTherapistRequest(Long therapistId, @Size(max = 500) String reason) {}

    public record TherapistWorkload(
            Long id, String name, String email, String status, long patients, long activePatients,
            long pendingAssessments, long pendingVideoReviews, long prescriptionsAwaitingApproval, long activePrescriptions
    ) {}

    public record AdminStats(
            Map<String, Long> usersByRole, long activeUsers, long disabledUsers, long unassignedPatients,
            long assessmentsAwaitingReview, long prescriptionsAwaitingApproval, long activePrescriptions,
            long videoSuggestionsPending, long sessionsLast30Days, long performanceEntriesLast30Days
    ) {}

    public record AuditEntry(
            Long id, String action, String entityType, Long entityId, Long patientId, String patientName,
            String actorName, String actorRole, String summary, JsonNode details, LocalDateTime createdAt
    ) {}

    public record AuditPage(List<AuditEntry> entries, int page, int size, long total) {}

    /** The fixed role model, for display. Permissions are enforced in code (SecurityConfig + services). */
    public record RolePermissions(String role, String description, List<String> allowed, List<String> denied) {}
}
