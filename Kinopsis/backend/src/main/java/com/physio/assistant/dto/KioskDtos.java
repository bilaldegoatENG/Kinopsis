package com.physio.assistant.dto;

import com.physio.assistant.dto.ClinicalDtos.PerformanceResponse;
import com.physio.assistant.dto.ClinicalDtos.RehabProgressResponse;
import com.physio.assistant.dto.ExerciseDtos.AssignmentResponse;
import com.physio.assistant.dto.ExerciseDtos.ExerciseResponse;
import com.physio.assistant.dto.ProgressDtos.ProgressResponse;
import com.physio.assistant.dto.SessionDtos.SessionResponse;
import com.physio.assistant.dto.SessionDtos.SyncSessionRequest;
import com.physio.assistant.dto.UserDtos.ProfileResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * Data exchanged with a registered UNO Q kiosk so any patient can sign in and exercise on it
 * while it is offline. Only devices authenticated by DeviceApiKeyFilter can read or send these.
 */
public class KioskDtos {

    /**
     * One active patient as the kiosk needs them offline. {@code passwordHash} is the BCrypt hash
     * already stored by the cloud (never the password); the kiosk compares a typed password against
     * it. {@code profile} and {@code assignments} have exactly the shapes of GET /api/users/me and
     * GET /api/assignments, so the kiosk can answer those requests itself. Likewise
     * {@code recentSessions} (GET /api/sessions, newest first, at most
     * {@link #RECENT_SESSIONS}) and {@code progress} (GET /api/progress?days=N for each N in
     * {@link #PROGRESS_DAYS}), with {@code rehabProgress} (GET /api/patient/rehab-progress for the
     * same ranges, ending today) and {@code performances} (GET /api/patient/performances), so the
     * home, history and progress pages work offline as of the last sync.
     */
    public record KioskPatient(
            Long id,
            String username,
            String email,
            String firstName,
            String lastName,
            String passwordHash,
            LocalDateTime passwordChangedAt,
            ProfileResponse profile,
            List<AssignmentResponse> assignments,
            List<SessionResponse> recentSessions,
            Map<Integer, ProgressResponse> progress,
            Map<Integer, RehabProgressResponse> rehabProgress,
            List<PerformanceResponse> performances
    ) {}

    public static final int RECENT_SESSIONS = 100;
    /** The time ranges offered by the patient's progress page. */
    public static final List<Integer> PROGRESS_DAYS = List.of(7, 30, 90);

    /** Everything a kiosk keeps locally; replaces its previous copy on every sync. */
    public record KioskSnapshot(
            String deviceId,
            LocalDateTime generatedAt,
            List<KioskPatient> patients,
            /** Same shape as GET /api/exercises (each entry also answers GET /api/exercises/{id}). */
            List<ExerciseResponse> exercises
    ) {}

    /** A session recorded on the kiosk while offline, uploaded for the patient who performed it. */
    public record KioskSessionUpload(
            @NotNull Long patientId,
            @NotNull @Valid SyncSessionRequest session
    ) {}
}
