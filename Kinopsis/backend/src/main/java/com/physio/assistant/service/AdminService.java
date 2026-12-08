package com.physio.assistant.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.physio.assistant.dto.AdminDtos.*;
import com.physio.assistant.entity.*;
import com.physio.assistant.exception.ApiException;
import com.physio.assistant.repository.*;
import com.physio.assistant.security.AuthPrincipal;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.*;

/**
 * Administrator controls: accounts, roles, activation, therapist–patient assignment,
 * workloads, statistics and the audit trail.
 *
 * Changes that would orphan clinical records are refused (a therapist with patients cannot lose
 * the role; a patient with clinical history cannot become staff without confirmation).
 * Deactivation removes access and keeps everything; permanent deletion is a separate, explicit
 * operation (UserDeletionService).
 */
@Service
public class AdminService {

    private final UserRepository userRepository;
    private final PatientAssessmentRepository assessmentRepository;
    private final ExerciseAssignmentRepository assignmentRepository;
    private final PatientVideoSubmissionRepository submissionRepository;
    private final SessionRepository sessionRepository;
    private final ExercisePerformanceRepository performanceRepository;
    private final AuditLogRepository auditLogRepository;
    private final AuthService authService;
    private final AuditService auditService;
    private final NotificationService notificationService;
    private final AssessmentService assessmentService;
    private final VideoService videoService;
    private final AccountEmailService accountEmailService;
    private final PasswordEncoder passwordEncoder;
    private final ObjectMapper objectMapper;
    private final AccountIdentityService identityService;
    private final PasswordResetCodeRepository resetCodeRepository;
    private final java.security.SecureRandom random = new java.security.SecureRandom();

    public AdminService(UserRepository userRepository, PatientAssessmentRepository assessmentRepository,
                        ExerciseAssignmentRepository assignmentRepository, PatientVideoSubmissionRepository submissionRepository,
                        SessionRepository sessionRepository, ExercisePerformanceRepository performanceRepository,
                        AuditLogRepository auditLogRepository, AuthService authService, AuditService auditService,
                        NotificationService notificationService, AssessmentService assessmentService, VideoService videoService,
                        PasswordEncoder passwordEncoder, ObjectMapper objectMapper, AccountEmailService accountEmailService,
                        AccountIdentityService identityService, PasswordResetCodeRepository resetCodeRepository) {
        this.userRepository = userRepository;
        this.assessmentRepository = assessmentRepository;
        this.assignmentRepository = assignmentRepository;
        this.submissionRepository = submissionRepository;
        this.sessionRepository = sessionRepository;
        this.performanceRepository = performanceRepository;
        this.auditLogRepository = auditLogRepository;
        this.authService = authService;
        this.auditService = auditService;
        this.notificationService = notificationService;
        this.assessmentService = assessmentService;
        this.videoService = videoService;
        this.passwordEncoder = passwordEncoder;
        this.objectMapper = objectMapper;
        this.accountEmailService = accountEmailService;
        this.identityService = identityService;
        this.resetCodeRepository = resetCodeRepository;
    }

    // ---------------------------------------------------------------- users

    @Transactional(readOnly = true)
    public List<AdminUserResponse> listUsers(String role, String status, String search) {
        String q = search == null ? "" : search.trim().toLowerCase(Locale.ROOT);
        return userRepository.findAllByOrderByLastNameAscFirstNameAsc().stream()
                .filter(u -> role == null || role.isBlank() || u.getRole().name().equalsIgnoreCase(role))
                .filter(u -> status == null || status.isBlank() || u.getStatus().name().equalsIgnoreCase(status))
                .filter(u -> q.isEmpty() || u.getFullName().toLowerCase(Locale.ROOT).contains(q)
                        || u.getUsername().contains(q)
                        || (u.getEmail() != null && u.getEmail().contains(q))
                        || (u.getPhone() != null && u.getPhone().replace("+", "").contains(q.replaceAll("[^0-9]", "")) && q.matches(".*\\d{3,}.*"))
                        || String.valueOf(u.getId()).equals(q.replaceFirst("^#", "")))
                .map(this::toResponse).toList();
    }

    @Transactional(readOnly = true)
    public AdminUserResponse getUser(Long id) {
        return toResponse(requireUser(id));
    }

    @Transactional
    public AdminUserResponse createUser(AuthPrincipal admin, CreateUserRequest req) {
        User user = new User();
        user.setFirstName(req.firstName().trim());
        user.setLastName(req.lastName().trim());
        user.setUsername(identityService.requireUsername(req.username(), req.firstName(), req.lastName(), null));
        user.setPhone(identityService.optionalPhone(req.phone(), null));
        user.setEmail(identityService.requireEmail(req.email(), null));
        user.setPasswordHash(passwordEncoder.encode(req.temporaryPassword()));
        user.setMustChangePassword(true); // the temporary password is replaced at first sign-in
        user.setRole(User.Role.valueOf(req.role()));
        if (user.isPatient()) {
            if (req.dateOfBirth() == null) throw ApiException.badField("dateOfBirth", "Date of birth is required for a patient account");
            user.setDateOfBirth(req.dateOfBirth());
            user.setRehabStatus(User.RehabStatus.ASSESSMENT);
            if (req.therapistId() != null) user.setTherapist(requireActiveTherapist(req.therapistId()));
        } else if (req.therapistId() != null) {
            throw ApiException.badRequest("Only patients can be assigned to a therapist");
        }
        // saveAndFlush: a username or phone taken by a concurrent request fails here, inside this
        // request, and is reported as a field error (GlobalExceptionHandler).
        user = userRepository.saveAndFlush(user);
        auditService.record(admin, "USER_CREATED", "USER", user.getId(), user.isPatient() ? user : null,
                "Created " + user.getRole() + " account " + user.getFullName() + " (" + user.getUsername() + ")", null);
        if (user.getTherapist() != null) {
            notificationService.notify(user.getTherapist(), NotificationService.PATIENT_ASSIGNED,
                    user.getFullName() + " was assigned to you", null, "/patients/" + user.getId(), "USER", user.getId());
        }
        // Email the new user their sign-in details (only when they have an email and mail is configured).
        boolean emailed = accountEmailService.sendWelcome(user, req.temporaryPassword());
        return toResponse(user).withWelcomeEmailSent(emailed);
    }

    /** Edits any account's name, username and contact details. A username change signs the user out. */
    @Transactional
    public AdminUserResponse updateUser(AuthPrincipal admin, Long userId, UpdateUserRequest req) {
        User user = requireUser(userId);
        Map<String, String> before = identity(user);
        String username = identityService.requireUsername(req.username(), req.firstName(), req.lastName(), user.getId());
        boolean usernameChanged = !username.equals(user.getUsername());
        user.setFirstName(req.firstName().trim());
        user.setLastName(req.lastName().trim());
        user.setUsername(username);
        user.setPhone(identityService.optionalPhone(req.phone(), user.getId()));
        user.setEmail(identityService.requireEmail(req.email(), user.getId()));
        Map<String, String> after = identity(user);
        if (!before.equals(after)) {
            userRepository.flush();
            auditService.record(admin, "USER_UPDATED", "USER", user.getId(), user.isPatient() ? user : null,
                    "Updated account details of " + user.getFullName(), Map.of("before", before, "after", after));
        }
        if (usernameChanged && !user.getId().equals(admin.userId())) authService.revokeAllSessions(user.getId());
        return toResponse(user);
    }

    /**
     * Sets a new password for any other account: the one given, or a generated temporary password
     * returned once in the response. The old password stops working immediately, every session of
     * the user is signed out, and (by default) they must choose their own password at next sign-in.
     * The password itself is never stored in the audit log.
     */
    @Transactional
    public ResetPasswordResponse resetPassword(AuthPrincipal admin, Long userId, ResetPasswordRequest req) {
        User user = requireUser(userId);
        if (user.getId().equals(admin.userId())) {
            throw ApiException.conflict("Change your own password in your profile");
        }
        boolean generated = req.password() == null || req.password().isBlank();
        String password = generated ? generateTemporaryPassword() : req.password();
        boolean mustChange = req.requireChange() == null || req.requireChange();
        user.changePasswordHash(passwordEncoder.encode(password), mustChange);
        authService.revokeAllSessions(user.getId());
        resetCodeRepository.consumeAllForUser(user.getId(), LocalDateTime.now());
        // Only a password the server generated is emailed; one the admin typed they already know.
        boolean emailed = generated && Boolean.TRUE.equals(req.sendEmail())
                && accountEmailService.sendPasswordReset(user, password, mustChange);
        auditService.record(admin, "PASSWORD_RESET_BY_ADMIN", "USER", user.getId(), user.isPatient() ? user : null,
                "Reset the password of " + user.getFullName() + "; all their sessions were signed out"
                        + (emailed ? "; the new password was emailed to them" : ""),
                details("generated", String.valueOf(generated), "mustChangePassword", String.valueOf(mustChange),
                        "emailed", String.valueOf(emailed)));
        return new ResetPasswordResponse(generated ? password : null, mustChange, emailed);
    }

    /** 12 characters without look-alikes (0/O, 1/l/I), always with letters and digits. */
    private String generateTemporaryPassword() {
        String letters = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
        String digits = "23456789";
        String all = letters + digits;
        while (true) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 12; i++) sb.append(all.charAt(random.nextInt(all.length())));
            String pw = sb.toString();
            if (pw.chars().anyMatch(Character::isLetter) && pw.chars().anyMatch(Character::isDigit)) return pw;
        }
    }

    private static Map<String, String> identity(User u) {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("firstName", u.getFirstName());
        m.put("lastName", u.getLastName());
        m.put("username", u.getUsername());
        m.put("phone", Objects.toString(u.getPhone(), ""));
        m.put("email", Objects.toString(u.getEmail(), ""));
        return m;
    }

    @Transactional
    public AdminUserResponse changeRole(AuthPrincipal admin, Long userId, ChangeRoleRequest req) {
        User user = requireUser(userId);
        User.Role to = User.Role.valueOf(req.role());
        User.Role from = user.getRole();
        if (from == to) return toResponse(user);
        if (user.getId().equals(admin.userId())) throw ApiException.conflict("You cannot change your own role");
        if (from == User.Role.ADMIN && userRepository.countByRoleAndStatus(User.Role.ADMIN, User.Status.ACTIVE) <= 1
                && user.getStatus() == User.Status.ACTIVE) {
            throw ApiException.conflict("At least one active administrator must remain");
        }
        if (from == User.Role.THERAPIST && userRepository.countByTherapistId(user.getId()) > 0) {
            throw ApiException.conflict("Reassign this therapist's patients before changing their role");
        }
        if (from == User.Role.PATIENT) {
            ClinicalRecordSummary records = clinicalRecords(user.getId());
            if (records.any() && !Boolean.TRUE.equals(req.confirmClinicalHistory())) {
                throw ApiException.conflict(String.format(
                        "This patient has clinical records (%d assessment(s), %d prescription(s), %d session(s)). "
                                + "Confirm to change the role anyway; the records are kept.",
                        records.assessments(), records.prescriptions(), records.sessions()));
            }
        }
        user.setRole(to);
        if (from == User.Role.PATIENT) {
            user.setTherapist(null);
            user.setRehabStatus(null);
        }
        if (to == User.Role.PATIENT && user.getRehabStatus() == null) user.setRehabStatus(User.RehabStatus.ASSESSMENT);
        // Tokens carry no role (it is read from the database per request), but sign the user out
        // so every device reloads with the new permissions.
        authService.revokeAllSessions(user.getId());
        auditService.record(admin, "ROLE_CHANGED", "USER", user.getId(), null,
                user.getFullName() + ": " + from + " → " + to, details("from", from.name(), "to", to.name(), "reason", req.reason()));
        return toResponse(user);
    }

    @Transactional
    public AdminUserResponse changeStatus(AuthPrincipal admin, Long userId, ChangeStatusRequest req) {
        User user = requireUser(userId);
        User.Status to = User.Status.valueOf(req.status());
        User.Status from = user.getStatus();
        if (from == to) return toResponse(user);
        if (user.getId().equals(admin.userId())) throw ApiException.conflict("You cannot deactivate your own account");
        if (to == User.Status.DISABLED && user.getRole() == User.Role.ADMIN
                && userRepository.countByRoleAndStatus(User.Role.ADMIN, User.Status.ACTIVE) <= 1) {
            throw ApiException.conflict("At least one active administrator must remain");
        }
        user.setStatus(to);
        if (to == User.Status.DISABLED) authService.revokeAllSessions(user.getId());
        auditService.record(admin, to == User.Status.DISABLED ? "ACCOUNT_DEACTIVATED" : "ACCOUNT_ACTIVATED", "USER", user.getId(),
                user.isPatient() ? user : null, user.getFullName() + ": " + from + " → " + to,
                details("from", from.name(), "to", to.name(), "reason", req.reason()));
        return toResponse(user);
    }

    /** Assigns, reassigns or unassigns a patient's physiotherapist. Pending reviews follow the patient. */
    @Transactional
    public AdminUserResponse assignTherapist(AuthPrincipal admin, Long patientId, AssignTherapistRequest req) {
        User patient = requireUser(patientId);
        if (!patient.isPatient()) throw ApiException.badRequest("Only patients can be assigned to a therapist");
        User previous = patient.getTherapist();
        User next = req.therapistId() == null ? null : requireActiveTherapist(req.therapistId());
        if (Objects.equals(previous == null ? null : previous.getId(), next == null ? null : next.getId())) return toResponse(patient);
        patient.setTherapist(next);
        assessmentService.routeWaitingSubmissions(patient);
        videoService.routePendingSubmissions(patient);
        auditService.record(admin, previous == null ? "THERAPIST_ASSIGNED" : next == null ? "THERAPIST_UNASSIGNED" : "THERAPIST_REASSIGNED",
                "USER", patient.getId(), patient,
                patient.getFullName() + ": " + (previous == null ? "unassigned" : previous.getFullName()) + " → "
                        + (next == null ? "unassigned" : next.getFullName()),
                details("fromTherapistId", previous == null ? null : String.valueOf(previous.getId()),
                        "toTherapistId", next == null ? null : String.valueOf(next.getId()), "reason", req.reason()));
        if (next != null) {
            notificationService.notify(next, NotificationService.PATIENT_ASSIGNED, patient.getFullName() + " was assigned to you",
                    req.reason(), "/patients/" + patient.getId(), "USER", patient.getId());
            notificationService.notify(patient, NotificationService.THERAPIST_ASSIGNED,
                    next.getFullName() + " is now your physiotherapist", null, "/profile", "USER", next.getId());
        }
        return toResponse(patient);
    }

    // ---------------------------------------------------------------- overview

    @Transactional(readOnly = true)
    public List<TherapistWorkload> therapistWorkloads() {
        return userRepository.findByRoleOrderByLastNameAscFirstNameAsc(User.Role.THERAPIST).stream().map(t -> {
            List<User> patients = userRepository.findByTherapistIdOrderByLastNameAscFirstNameAsc(t.getId());
            List<Long> ids = patients.stream().map(User::getId).toList();
            long active = patients.stream().filter(p -> p.getStatus() == User.Status.ACTIVE).count();
            long pendingAssessments = ids.isEmpty() ? 0 : assessmentRepository.countByPatientIdInAndStatusIn(ids, AssessmentService.AWAITING_REVIEW);
            long pendingVideos = ids.isEmpty() ? 0 : submissionRepository.countByPatientIdInAndStatus(ids, PatientVideoSubmission.Status.PENDING);
            long awaitingApproval = ids.isEmpty() ? 0 : assignmentRepository.findByPatientIdInAndStatus(ids, ExerciseAssignment.Status.PENDING_APPROVAL).size();
            long activeRx = ids.isEmpty() ? 0 : assignmentRepository.findByPatientIdInAndStatus(ids, ExerciseAssignment.Status.ACTIVE).size();
            return new TherapistWorkload(t.getId(), t.getFullName(), t.getEmail(), t.getStatus().name(), patients.size(), active,
                    pendingAssessments, pendingVideos, awaitingApproval, activeRx);
        }).toList();
    }

    @Transactional(readOnly = true)
    public AdminStats stats() {
        List<User> users = userRepository.findAll();
        Map<String, Long> byRole = new LinkedHashMap<>();
        for (User.Role r : User.Role.values()) byRole.put(r.name(), users.stream().filter(u -> u.getRole() == r).count());
        List<Long> patientIds = users.stream().filter(User::isPatient).map(User::getId).toList();
        LocalDateTime since = LocalDateTime.now().minusDays(30);
        return new AdminStats(byRole,
                users.stream().filter(u -> u.getStatus() == User.Status.ACTIVE).count(),
                users.stream().filter(u -> u.getStatus() == User.Status.DISABLED).count(),
                users.stream().filter(u -> u.isPatient() && u.getTherapist() == null).count(),
                patientIds.isEmpty() ? 0 : assessmentRepository.countByPatientIdInAndStatusIn(patientIds, AssessmentService.AWAITING_REVIEW),
                patientIds.isEmpty() ? 0 : assignmentRepository.findByPatientIdInAndStatus(patientIds, ExerciseAssignment.Status.PENDING_APPROVAL).size(),
                patientIds.isEmpty() ? 0 : assignmentRepository.findByPatientIdInAndStatus(patientIds, ExerciseAssignment.Status.ACTIVE).size(),
                patientIds.isEmpty() ? 0 : submissionRepository.countByPatientIdInAndStatus(patientIds, PatientVideoSubmission.Status.PENDING),
                sessionRepository.findAll().stream().filter(s -> s.getStartedAt().isAfter(since)).count(),
                performanceRepository.findAll().stream().filter(p -> p.getPerformedAt().isAfter(since)).count());
    }

    @Transactional(readOnly = true)
    public AuditPage auditLog(String entityType, Long actorId, int page, int size) {
        int pageSize = Math.max(1, Math.min(size, 100));
        Page<AuditLog> result = auditLogRepository.search(blankToNull(entityType), actorId, PageRequest.of(Math.max(0, page), pageSize));
        return new AuditPage(result.getContent().stream().map(this::toEntry).toList(), result.getNumber(), pageSize, result.getTotalElements());
    }

    /** The fixed role model. */
    public List<RolePermissions> permissions() {
        return List.of(
                new RolePermissions("ADMIN", "Manages accounts, roles and therapist assignments",
                        List.of("Create user accounts", "Change roles", "Activate / deactivate accounts", "Assign and reassign patients",
                                "View therapist workloads", "View all patients' records", "View the audit log", "Manage system configuration",
                                "Approve assessments, prescriptions or videos for any patient"),
                        List.of()),
                new RolePermissions("THERAPIST", "Treats the patients assigned to them",
                        List.of("See assigned patients only", "Review, correct and approve assessments", "Create, edit and archive library exercises",
                                "Prescribe exercises and set personal targets", "Approve, pause, resume or discontinue prescriptions",
                                "Record measurements and give feedback", "Add and share videos", "Generate and share reports"),
                        List.of("Access other therapists' patients", "Change roles or assignments")),
                new RolePermissions("PATIENT", "Follows their own rehabilitation program",
                        List.of("Complete and revise their own assessments", "View their approved program and videos",
                                "Submit performance measurements", "View their own progress and shared reports",
                                "Receive notifications"),
                        List.of("Change their role", "See other patients' data", "Modify targets", "Approve their own assessments or videos",
                                "Add exercises to the library", "Assign exercises to themselves", "Start unapproved exercises", "Add videos")));
    }

    // ---------------------------------------------------------------- helpers

    /** Counts of the clinical records a user has as a patient (shown before a role change). */
    @Transactional(readOnly = true)
    public ClinicalRecordSummary clinicalRecords(Long userId) {
        requireUser(userId);
        return new ClinicalRecordSummary(
                assessmentRepository.findByPatientIdOrderByCreatedAtDesc(userId).size(),
                assignmentRepository.findByPatientIdOrderByCreatedAtDesc(userId).size(),
                sessionRepository.findByUserIdOrderByStartedAtDesc(userId).size());
    }

    /** Active physiotherapists, optionally without one (the caller), for patient transfers. */
    @Transactional(readOnly = true)
    public List<TherapistOption> activeTherapists(Long exceptId) {
        return userRepository.findByRoleOrderByLastNameAscFirstNameAsc(User.Role.THERAPIST).stream()
                .filter(t -> t.getStatus() == User.Status.ACTIVE && !t.getId().equals(exceptId))
                .map(t -> new TherapistOption(t.getId(), t.getFullName(), t.getUsername()))
                .toList();
    }

    private User requireUser(Long id) {
        return userRepository.findById(id).orElseThrow(() -> ApiException.notFound("User not found: " + id));
    }

    private User requireActiveTherapist(Long id) {
        User t = requireUser(id);
        if (t.getRole() != User.Role.THERAPIST) throw ApiException.badRequest("User " + id + " is not a therapist");
        if (t.getStatus() != User.Status.ACTIVE) throw ApiException.conflict("This therapist's account is deactivated");
        return t;
    }

    private AdminUserResponse toResponse(User u) {
        Long patients = u.getRole() == User.Role.THERAPIST ? userRepository.countByTherapistId(u.getId()) : null;
        return new AdminUserResponse(u.getId(), u.getUsername(), u.getFirstName(), u.getLastName(), u.getEmail(), u.getPhone(),
                u.getRole().name(), u.getStatus().name(),
                u.getTherapist() == null ? null : u.getTherapist().getId(),
                u.getTherapist() == null ? null : u.getTherapist().getFullName(),
                patients, u.getRehabStatus() == null ? null : u.getRehabStatus().name(),
                !PhoneNumbers.isE164(u.getPhone()), u.isMustChangePassword(),
                u.getCreatedAt(), u.getUpdatedAt(), null);
    }

    private AuditEntry toEntry(AuditLog a) {
        com.fasterxml.jackson.databind.JsonNode details = null;
        if (a.getDetails() != null) {
            try {
                details = objectMapper.readTree(a.getDetails());
            } catch (Exception ignored) {
                // details stay null
            }
        }
        return new AuditEntry(a.getId(), a.getAction(), a.getEntityType(), a.getEntityId(),
                a.getPatient() == null ? null : a.getPatient().getId(), a.getPatient() == null ? null : a.getPatient().getFullName(),
                a.getActor() == null ? "System" : a.getActor().getFullName(), a.getActorRole(), a.getSummary(), details, a.getCreatedAt());
    }

    private static Map<String, String> details(String... kv) {
        Map<String, String> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) if (kv[i + 1] != null) m.put(kv[i], kv[i + 1]);
        return m;
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v.trim();
    }
}
