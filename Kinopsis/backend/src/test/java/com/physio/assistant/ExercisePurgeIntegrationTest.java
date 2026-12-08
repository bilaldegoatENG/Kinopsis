package com.physio.assistant;

import com.physio.assistant.entity.User;
import com.physio.assistant.maintenance.ExercisePurge;
import com.physio.assistant.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Removing an exercise (the V7 "Fist" clean-up) deletes it and its records, and nothing else. */
@SpringBootTest
@ActiveProfiles({"h2", "test"})
class ExercisePurgeIntegrationTest {

    @Autowired DataSource dataSource;
    @Autowired JdbcTemplate jdbc;
    @Autowired UserRepository users;
    @Autowired PasswordEncoder encoder;

    private long insert(String sql, Object... args) {
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement(sql, Statement.RETURN_GENERATED_KEYS);
            for (int i = 0; i < args.length; i++) ps.setObject(i + 1, args[i]);
            return ps;
        }, keys);
        return keys.getKeys().size() == 1 ? ((Number) keys.getKeys().values().iterator().next()).longValue()
                : ((Number) keys.getKeys().get("id")).longValue();
    }

    private User patient() {
        String email = "purge-" + UUID.randomUUID() + "@test.local";
        User u = new User();
        u.setFirstName("Pat");
        u.setLastName("Purge");
        u.setEmail(email);
        u.setUsername(TestUsers.usernameFor(email));
        u.setPhone(TestUsers.phone());
        u.setRole(User.Role.PATIENT);
        u.setPasswordHash(encoder.encode("Secret123"));
        return users.save(u);
    }

    /** An exercise with a parameter, an approved prescription with a target, a session with an event and report, a logged performance and a notification. */
    private long[] exerciseWithHistory(String name, long patientId) {
        long exercise = insert("INSERT INTO exercises (name, active) VALUES (?, FALSE)", name); // inactive: hidden from other tests' lists
        long parameter = insert("INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit) VALUES (?, 'reps', 'Repetitions', 'REPETITIONS', 'reps')", exercise);
        long assignment = insert("INSERT INTO exercise_assignments (patient_id, exercise_id, target_reps) VALUES (?, ?, 8)", patientId, exercise);
        insert("INSERT INTO prescription_targets (assignment_id, parameter_id, unit, label) VALUES (?, ?, 'reps', 'Repetitions')", assignment, parameter);
        long session = insert("INSERT INTO sessions (user_id, exercise_id, assignment_id, rounds_requested, status) VALUES (?, ?, ?, 8, 'COMPLETED')",
                patientId, exercise, assignment);
        insert("INSERT INTO session_events (session_id, event_uid, sequence_no, event_timestamp) VALUES (?, ?, 1, CURRENT_TIMESTAMP)", session, UUID.randomUUID().toString());
        insert("INSERT INTO session_reports (session_id, accuracy_pct, total_reps) VALUES (?, 80, 8)", session);
        long performance = insert("INSERT INTO exercise_performances (assignment_id, patient_id, session_id, performed_at, source) VALUES (?, ?, ?, CURRENT_TIMESTAMP, 'COMPUTER_VISION')",
                assignment, patientId, session);
        insert("INSERT INTO measurements (performance_id, parameter_id, source, measured_value, unit, label, measured_at) VALUES (?, ?, 'COMPUTER_VISION', 8, 'reps', 'Repetitions', CURRENT_TIMESTAMP)",
                performance, parameter);
        insert("INSERT INTO notifications (recipient_id, type, title, entity_type, entity_id) VALUES (?, 'PRESCRIPTION_APPROVED', 'New exercise', 'PRESCRIPTION', ?)",
                patientId, assignment);
        return new long[]{exercise, assignment, session, performance};
    }

    private long count(String sql, Object... args) {
        return jdbc.queryForObject(sql, Long.class, args);
    }

    @Test
    void removesFistAndEverythingRecordedWithItButNothingElse() throws Exception {
        User p = patient();
        long[] fist = exerciseWithHistory("  fIsT ", p.getId());
        long[] other = exerciseWithHistory("Fist squeeze " + UUID.randomUUID(), p.getId()); // a different exercise

        Map<String, Integer> removed;
        try (Connection c = dataSource.getConnection()) {
            List<Long> ids = ExercisePurge.idsNamed(c, "Fist");
            assertThat(ids).containsExactly(fist[0]);
            removed = ExercisePurge.purge(c, ids);
        }
        assertThat(removed).containsEntry("exercises", 1).containsEntry("sessions", 1).containsEntry("exercise_assignments", 1)
                .containsEntry("exercise_performances", 1).containsEntry("measurements", 1);

        assertThat(count("SELECT COUNT(*) FROM exercises WHERE id = ?", fist[0])).isZero();
        assertThat(count("SELECT COUNT(*) FROM exercise_parameters WHERE exercise_id = ?", fist[0])).isZero();
        assertThat(count("SELECT COUNT(*) FROM exercise_assignments WHERE id = ?", fist[1])).isZero();
        assertThat(count("SELECT COUNT(*) FROM prescription_targets WHERE assignment_id = ?", fist[1])).isZero();
        assertThat(count("SELECT COUNT(*) FROM sessions WHERE id = ?", fist[2])).isZero();
        assertThat(count("SELECT COUNT(*) FROM session_events WHERE session_id = ?", fist[2])).isZero();
        assertThat(count("SELECT COUNT(*) FROM session_reports WHERE session_id = ?", fist[2])).isZero();
        assertThat(count("SELECT COUNT(*) FROM exercise_performances WHERE id = ?", fist[3])).isZero();
        assertThat(count("SELECT COUNT(*) FROM measurements WHERE performance_id = ?", fist[3])).isZero();
        assertThat(count("SELECT COUNT(*) FROM notifications WHERE entity_type = 'PRESCRIPTION' AND entity_id = ?", fist[1])).isZero();
        assertThat(count("SELECT COUNT(*) FROM audit_logs WHERE action = 'EXERCISE_DELETED' AND entity_id = ?", fist[0])).isEqualTo(1);

        // The other exercise, its history and the patient are untouched.
        assertThat(count("SELECT COUNT(*) FROM exercises WHERE id = ?", other[0])).isEqualTo(1);
        assertThat(count("SELECT COUNT(*) FROM exercise_assignments WHERE id = ?", other[1])).isEqualTo(1);
        assertThat(count("SELECT COUNT(*) FROM sessions WHERE id = ?", other[2])).isEqualTo(1);
        assertThat(count("SELECT COUNT(*) FROM exercise_performances WHERE id = ?", other[3])).isEqualTo(1);
        assertThat(count("SELECT COUNT(*) FROM measurements WHERE performance_id = ?", other[3])).isEqualTo(1);
        assertThat(users.findById(p.getId())).isPresent();

        // Leave the shared test database as it was for the other test classes.
        try (Connection c = dataSource.getConnection()) {
            ExercisePurge.purge(c, List.of(other[0]));
        }
    }

    @Test
    void noFistMeansNothingChanges() throws Exception {
        long before = count("SELECT COUNT(*) FROM exercises");
        try (Connection c = dataSource.getConnection()) {
            assertThat(ExercisePurge.purge(c, ExercisePurge.idsNamed(c, "No such exercise " + UUID.randomUUID()))).isEmpty();
        }
        assertThat(count("SELECT COUNT(*) FROM exercises")).isEqualTo(before);
    }
}
