package com.physio.assistant.service;

import com.physio.assistant.dto.AdminDtos.DeletionPreview;
import com.physio.assistant.entity.User;
import com.physio.assistant.exception.ApiException;
import com.physio.assistant.repository.UserRepository;
import com.physio.assistant.security.AuthPrincipal;
import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Permanent deletion of a user account by an administrator (a real DELETE, not deactivation).
 *
 * What happens to related data (decided with the clinic):
 *   - The person's own records are erased with them, in one transaction, deepest first:
 *     measurements, performance entries, assessments, video suggestions and resources, exercise
 *     sessions (with their events and reports), prescriptions (with their targets), clinical notes
 *     and reports about them, their notifications, sign-in sessions and recovery codes. This is
 *     done explicitly here rather than by cascading foreign keys, so nothing else is removed by
 *     accident and the order is clear.
 *   - Notifications other staff received about the person are removed (their titles contain the
 *     person's name). Audit entries about the person are kept as a record that something happened,
 *     but their text is replaced with "[deleted user #id]".
 *   - Records the person wrote about OTHER patients (as a physiotherapist) are kept; the author
 *     becomes empty (existing ON DELETE SET NULL), shown as "Former staff member".
 *   - A physiotherapist who still has patients cannot be deleted: reassign the patients first.
 *   - An administrator cannot delete their own account, nor the last administrator.
 *   - One new audit entry records the deletion: who deleted, the user ID, role and record counts,
 *     but not the deleted person's name, username or contact details.
 */
@Service
public class UserDeletionService {

    private final UserRepository userRepository;
    private final AuditService auditService;
    private final EntityManager em;

    public UserDeletionService(UserRepository userRepository, AuditService auditService, EntityManager em) {
        this.userRepository = userRepository;
        this.auditService = auditService;
        this.em = em;
    }

    // Subqueries naming the rows that belong to the user (:id).
    private static final String ASSIGNMENTS = "SELECT id FROM exercise_assignments WHERE patient_id = :id";
    private static final String PERFORMANCES = "SELECT id FROM exercise_performances WHERE patient_id = :id OR assignment_id IN (" + ASSIGNMENTS + ")";
    private static final String ASSESSMENTS = "SELECT id FROM patient_assessments WHERE patient_id = :id";
    private static final String ASSESSMENT_ITEMS = "SELECT id FROM assessment_items WHERE assessment_id IN (" + ASSESSMENTS + ")";
    private static final String SUBMISSIONS = "SELECT id FROM patient_video_submissions WHERE patient_id = :id";
    private static final String SESSIONS = "SELECT id FROM sessions WHERE user_id = :id";
    private static final String MEASUREMENTS_WHERE =
            "performance_id IN (" + PERFORMANCES + ") OR assessment_item_id IN (" + ASSESSMENT_ITEMS + ")";

    @Transactional(readOnly = true)
    public DeletionPreview preview(AuthPrincipal admin, Long userId) {
        User user = userRepository.findById(userId).orElseThrow(() -> ApiException.notFound("User not found: " + userId));
        return preview(admin, user);
    }

    private DeletionPreview preview(AuthPrincipal admin, User user) {
        Long id = user.getId();
        long assignedPatients = userRepository.countByTherapistId(id);
        List<String> blockers = new ArrayList<>();
        if (id.equals(admin.userId())) blockers.add("You cannot delete your own account.");
        if (user.getRole() == User.Role.ADMIN && userRepository.countByRole(User.Role.ADMIN) <= 1) {
            blockers.add("This is the last administrator account.");
        } else if (user.getRole() == User.Role.ADMIN && user.getStatus() == User.Status.ACTIVE
                && userRepository.countByRoleAndStatus(User.Role.ADMIN, User.Status.ACTIVE) <= 1) {
            blockers.add("This is the last active administrator account.");
        }
        if (assignedPatients > 0) {
            blockers.add("This physiotherapist still has " + assignedPatients + " patient(s). Reassign them first.");
        }
        return new DeletionPreview(id, user.getUsername(), user.getFullName(), user.getRole().name(),
                count("SELECT COUNT(*) FROM patient_assessments WHERE patient_id = :id", id),
                count("SELECT COUNT(*) FROM exercise_assignments WHERE patient_id = :id", id),
                count("SELECT COUNT(*) FROM sessions WHERE user_id = :id", id),
                count("SELECT COUNT(*) FROM exercise_performances WHERE patient_id = :id", id),
                count("SELECT COUNT(*) FROM patient_reports WHERE patient_id = :id", id),
                count("SELECT COUNT(*) FROM therapist_notes WHERE patient_id = :id", id),
                count("SELECT COUNT(*) FROM patient_video_submissions WHERE patient_id = :id", id)
                        + count("SELECT COUNT(*) FROM patient_video_resources WHERE patient_id = :id", id),
                assignedPatients, blockers);
    }

    @Transactional
    public void delete(AuthPrincipal admin, Long userId, String confirmUsername) {
        userRepository.lockAdmins(); // serialise against a concurrent deletion of another admin
        User user = userRepository.findById(userId).orElseThrow(() -> ApiException.notFound("User not found: " + userId));
        if (!user.getUsername().equals(UsernameRules.normalize(confirmUsername))) {
            throw ApiException.badField("confirmUsername", "The username does not match. Type " + user.getUsername() + " exactly.");
        }
        DeletionPreview p = preview(admin, user);
        if (!p.blockers().isEmpty()) throw ApiException.conflict(p.blockers().get(0));

        Long id = user.getId();
        String role = user.getRole().name();
        em.flush();
        em.clear(); // the native statements below bypass the persistence context

        // Other staff's notifications about this person (titles contain the name).
        exec("DELETE FROM notifications WHERE (entity_type = 'USER' AND entity_id = :id)"
                + " OR (entity_type = 'PERFORMANCE' AND entity_id IN (" + PERFORMANCES + "))"
                + " OR (entity_type = 'ASSESSMENT' AND entity_id IN (" + ASSESSMENTS + "))"
                + " OR (entity_type = 'PRESCRIPTION' AND entity_id IN (" + ASSIGNMENTS + "))"
                + " OR (entity_type = 'VIDEO_SUBMISSION' AND entity_id IN (" + SUBMISSIONS + "))", id);

        // Clinical measurements and performance entries.
        exec("UPDATE measurements SET corrects_id = NULL WHERE " + MEASUREMENTS_WHERE, id);
        exec("DELETE FROM measurements WHERE " + MEASUREMENTS_WHERE, id);
        exec("DELETE FROM exercise_performances WHERE patient_id = :id OR assignment_id IN (" + ASSIGNMENTS + ")", id);

        // Assessments (self-references cleared first so the order of deletion does not matter).
        exec("UPDATE patient_assessments SET supersedes_id = NULL WHERE patient_id = :id", id);
        exec("DELETE FROM assessment_items WHERE assessment_id IN (" + ASSESSMENTS + ")", id);
        exec("DELETE FROM patient_assessments WHERE patient_id = :id", id);

        // Videos.
        exec("DELETE FROM video_review_history WHERE submission_id IN (" + SUBMISSIONS + ")", id);
        exec("DELETE FROM patient_video_submissions WHERE patient_id = :id", id);
        exec("DELETE FROM patient_video_resources WHERE patient_id = :id", id);

        // Exercise sessions with their events and reports.
        exec("DELETE FROM session_events WHERE session_id IN (" + SESSIONS + ")", id);
        exec("DELETE FROM session_reports WHERE session_id IN (" + SESSIONS + ")", id);
        exec("DELETE FROM sessions WHERE user_id = :id", id);

        // Prescriptions with their targets.
        exec("DELETE FROM prescription_targets WHERE assignment_id IN (" + ASSIGNMENTS + ")", id);
        exec("UPDATE exercise_assignments SET previous_assignment_id = NULL WHERE patient_id = :id", id);
        exec("DELETE FROM exercise_assignments WHERE patient_id = :id", id);

        // Notes and reports about the person, their own notifications, sessions and recovery codes.
        exec("DELETE FROM therapist_notes WHERE patient_id = :id", id);
        exec("DELETE FROM patient_reports WHERE patient_id = :id", id);
        exec("DELETE FROM notifications WHERE recipient_id = :id", id);
        exec("DELETE FROM refresh_tokens WHERE user_id = :id", id);
        exec("DELETE FROM password_reset_codes WHERE user_id = :id", id);

        // Audit entries about the person stay as events, without their personal details.
        em.createNativeQuery("UPDATE audit_logs SET summary = :summary, details = NULL"
                        + " WHERE patient_id = :id OR (entity_type = 'USER' AND entity_id = :id)")
                .setParameter("summary", "[deleted user #" + id + "]")
                .setParameter("id", id)
                .executeUpdate();

        // The account itself. Remaining references (authored records, devices, audit actor and
        // patient links) are cleared by their ON DELETE SET NULL foreign keys.
        exec("DELETE FROM users WHERE id = :id", id);

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("deletedUserId", id);
        details.put("role", role);
        details.put("assessments", p.assessments());
        details.put("prescriptions", p.prescriptions());
        details.put("sessions", p.sessions());
        details.put("performances", p.performances());
        details.put("reports", p.reports());
        details.put("notes", p.notes());
        details.put("videos", p.videos());
        auditService.record(admin, "ACCOUNT_DELETED", "USER", id, null,
                "Permanently deleted " + role + " account #" + id + " and its records", details);
    }

    private long count(String sql, Long id) {
        return ((Number) em.createNativeQuery(sql).setParameter("id", id).getSingleResult()).longValue();
    }

    private void exec(String sql, Long id) {
        em.createNativeQuery(sql).setParameter("id", id).executeUpdate();
    }
}
