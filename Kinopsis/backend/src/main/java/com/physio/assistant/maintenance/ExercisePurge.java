package com.physio.assistant.maintenance;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Permanently removes exercises and everything recorded with them: prescriptions and their
 * targets, sessions with their events and reports, logged performances and measurements,
 * assessment items, linked videos and video submissions, and notifications about them.
 * Other exercises and every account are untouched; an audit entry records what was removed.
 *
 * Plain JDBC with id lists collected first, so it runs the same on PostgreSQL, MySQL and H2
 * (MySQL cannot delete from a table it also reads in a sub-query).
 */
public final class ExercisePurge {

    private ExercisePurge() {}

    /** Ids of exercises whose name is exactly the given one, ignoring case and surrounding spaces. */
    public static List<Long> idsNamed(Connection c, String name) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement("SELECT id, name FROM exercises ORDER BY id");
             ResultSet rs = ps.executeQuery()) {
            List<Long> ids = new ArrayList<>();
            String wanted = name.trim().toLowerCase(Locale.ROOT);
            while (rs.next()) {
                String n = rs.getString(2);
                if (n != null && n.trim().toLowerCase(Locale.ROOT).equals(wanted)) ids.add(rs.getLong(1));
            }
            return ids;
        }
    }

    /** @return how many rows were removed per table (empty when there was nothing to remove) */
    public static Map<String, Integer> purge(Connection c, Collection<Long> exerciseIds) throws SQLException {
        Map<String, Integer> removed = new LinkedHashMap<>();
        if (exerciseIds.isEmpty()) return removed;
        String e = in(exerciseIds);

        List<Long> assignments = ids(c, "SELECT id FROM exercise_assignments WHERE exercise_id IN " + e);
        List<Long> sessions = ids(c, "SELECT id FROM sessions WHERE exercise_id IN " + e
                + (assignments.isEmpty() ? "" : " OR assignment_id IN " + in(assignments)));
        List<Long> performances = assignments.isEmpty() && sessions.isEmpty() ? List.of()
                : ids(c, "SELECT id FROM exercise_performances WHERE "
                        + or(assignments.isEmpty() ? null : "assignment_id IN " + in(assignments),
                             sessions.isEmpty() ? null : "session_id IN " + in(sessions)));
        List<Long> parameters = ids(c, "SELECT id FROM exercise_parameters WHERE exercise_id IN " + e);
        List<Long> items = ids(c, "SELECT id FROM assessment_items WHERE exercise_id IN " + e);
        List<Long> videos = ids(c, "SELECT id FROM exercise_videos WHERE exercise_id IN " + e);
        List<Long> submissions = ids(c, "SELECT id FROM patient_video_submissions WHERE exercise_id IN " + e);

        // Measurements (and corrections pointing at them) taken in performances, assessments or on these parameters.
        String measWhere = or(performances.isEmpty() ? null : "performance_id IN " + in(performances),
                items.isEmpty() ? null : "assessment_item_id IN " + in(items),
                parameters.isEmpty() ? null : "parameter_id IN " + in(parameters));
        if (measWhere != null) {
            List<Long> measurements = ids(c, "SELECT id FROM measurements WHERE " + measWhere);
            if (!measurements.isEmpty()) {
                exec(c, "UPDATE measurements SET corrects_id = NULL WHERE corrects_id IN " + in(measurements));
                removed.put("measurements", exec(c, "DELETE FROM measurements WHERE id IN " + in(measurements)));
            }
        }
        if (!performances.isEmpty()) {
            removed.put("exercise_performances", exec(c, "DELETE FROM exercise_performances WHERE id IN " + in(performances)));
        }
        if (!sessions.isEmpty()) {
            exec(c, "DELETE FROM session_events WHERE session_id IN " + in(sessions));
            exec(c, "DELETE FROM session_reports WHERE session_id IN " + in(sessions));
            removed.put("sessions", exec(c, "DELETE FROM sessions WHERE id IN " + in(sessions)));
        }
        String targets = or(assignments.isEmpty() ? null : "assignment_id IN " + in(assignments),
                parameters.isEmpty() ? null : "parameter_id IN " + in(parameters));
        if (targets != null) exec(c, "DELETE FROM prescription_targets WHERE " + targets);
        if (!assignments.isEmpty()) {
            exec(c, "UPDATE exercise_assignments SET previous_assignment_id = NULL WHERE previous_assignment_id IN " + in(assignments));
            removed.put("exercise_assignments", exec(c, "DELETE FROM exercise_assignments WHERE id IN " + in(assignments)));
        }
        if (!items.isEmpty()) removed.put("assessment_items", exec(c, "DELETE FROM assessment_items WHERE id IN " + in(items)));
        if (!submissions.isEmpty()) {
            exec(c, "DELETE FROM video_review_history WHERE submission_id IN " + in(submissions));
            removed.put("patient_video_submissions", exec(c, "DELETE FROM patient_video_submissions WHERE id IN " + in(submissions)));
        }
        if (!videos.isEmpty()) {
            exec(c, "UPDATE patient_video_submissions SET approved_video_id = NULL WHERE approved_video_id IN " + in(videos));
            exec(c, "DELETE FROM patient_video_resources WHERE video_id IN " + in(videos));
            removed.put("exercise_videos", exec(c, "DELETE FROM exercise_videos WHERE id IN " + in(videos)));
        }
        if (!parameters.isEmpty()) exec(c, "DELETE FROM exercise_parameters WHERE id IN " + in(parameters));

        notifications(c, "EXERCISE", exerciseIds);
        notifications(c, "PRESCRIPTION", assignments);
        notifications(c, "PERFORMANCE", performances);
        notifications(c, "VIDEO_SUBMISSION", submissions);
        notifications(c, "VIDEO", videos);

        removed.put("exercises", exec(c, "DELETE FROM exercises WHERE id IN " + e));
        try (PreparedStatement audit = c.prepareStatement(
                "INSERT INTO audit_logs (action, entity_type, entity_id, summary, details, created_at) VALUES (?, ?, ?, ?, ?, ?)")) {
            for (Long id : exerciseIds) {
                audit.setString(1, "EXERCISE_DELETED");
                audit.setString(2, "EXERCISE");
                audit.setLong(3, id);
                audit.setString(4, "Exercise permanently removed with its prescriptions, sessions and results");
                audit.setString(5, removed.toString());
                audit.setTimestamp(6, Timestamp.valueOf(LocalDateTime.now()));
                audit.addBatch();
            }
            audit.executeBatch();
        }
        return removed;
    }

    private static void notifications(Connection c, String type, Collection<Long> ids) throws SQLException {
        if (ids.isEmpty()) return;
        try (PreparedStatement ps = c.prepareStatement("DELETE FROM notifications WHERE entity_type = ? AND entity_id IN " + in(ids))) {
            ps.setString(1, type);
            ps.executeUpdate();
        }
    }

    private static List<Long> ids(Connection c, String sql) throws SQLException {
        List<Long> out = new ArrayList<>();
        try (Statement s = c.createStatement(); ResultSet rs = s.executeQuery(sql)) {
            while (rs.next()) out.add(rs.getLong(1));
        }
        return out;
    }

    private static int exec(Connection c, String sql) throws SQLException {
        try (Statement s = c.createStatement()) {
            return s.executeUpdate(sql);
        }
    }

    /** "(1, 2, 3)" from database ids (numbers only, so safe to inline). */
    private static String in(Collection<Long> ids) {
        return ids.stream().map(String::valueOf).collect(Collectors.joining(", ", "(", ")"));
    }

    private static String or(String... parts) {
        String joined = java.util.Arrays.stream(parts).filter(p -> p != null).collect(Collectors.joining(" OR "));
        return joined.isEmpty() ? null : joined;
    }
}
