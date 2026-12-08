package com.physio.assistant.service;

import com.physio.assistant.dto.ClinicalDtos.RehabProgressResponse;
import com.physio.assistant.dto.KioskDtos;
import com.physio.assistant.dto.KioskDtos.KioskPatient;
import com.physio.assistant.dto.KioskDtos.KioskSessionUpload;
import com.physio.assistant.dto.KioskDtos.KioskSnapshot;
import com.physio.assistant.dto.ProgressDtos.ProgressResponse;
import com.physio.assistant.dto.SessionDtos.SessionReportResponse;
import com.physio.assistant.entity.User;
import com.physio.assistant.exception.ApiException;
import com.physio.assistant.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Offline sign-in for UNO Q kiosks. A registered kiosk downloads every active patient's sign-in
 * data (the existing BCrypt hash, never a password), program and the exercise catalogue, so any
 * patient can sign in and exercise on any kiosk without internet. Sessions recorded offline are
 * uploaded later by the kiosk for the patient who performed them.
 */
@Service
public class KioskSyncService {

    private final UserRepository userRepository;
    private final UserService userService;
    private final ExerciseService exerciseService;
    private final SessionService sessionService;
    private final ProgressService progressService;
    private final RehabProgressService rehabProgressService;
    private final PerformanceService performanceService;

    public KioskSyncService(UserRepository userRepository, UserService userService, ExerciseService exerciseService,
                            SessionService sessionService, ProgressService progressService,
                            RehabProgressService rehabProgressService, PerformanceService performanceService) {
        this.userRepository = userRepository;
        this.userService = userService;
        this.exerciseService = exerciseService;
        this.sessionService = sessionService;
        this.progressService = progressService;
        this.rehabProgressService = rehabProgressService;
        this.performanceService = performanceService;
    }

    /** Active patients only: a disabled account disappears from every kiosk at its next sync. */
    @Transactional(readOnly = true)
    public KioskSnapshot snapshot(String deviceId) {
        List<KioskPatient> patients = userRepository.findByRoleOrderByLastNameAscFirstNameAsc(User.Role.PATIENT).stream()
                .filter(u -> u.getStatus() == User.Status.ACTIVE)
                .map(u -> new KioskPatient(
                        u.getId(), u.getUsername(), u.getEmail(), u.getFirstName(), u.getLastName(),
                        u.getPasswordHash(), u.getPasswordChangedAt(),
                        userService.getProfile(u.getId()),
                        exerciseService.assignmentsFor(u.getId()),
                        sessionService.historyForUser(u.getId(), null).stream().limit(KioskDtos.RECENT_SESSIONS).toList(),
                        progressFor(u.getId()),
                        rehabProgressFor(u),
                        performanceService.forPatient(u.getId())))
                .toList();
        return new KioskSnapshot(deviceId, LocalDateTime.now(), patients, exerciseService.listActive());
    }

    private Map<Integer, ProgressResponse> progressFor(Long patientId) {
        Map<Integer, ProgressResponse> byDays = new LinkedHashMap<>();
        for (int days : KioskDtos.PROGRESS_DAYS) byDays.put(days, progressService.forUser(patientId, days));
        return byDays;
    }

    /** Same ranges the progress page asks for: the last N days, ending today. */
    private Map<Integer, RehabProgressResponse> rehabProgressFor(User patient) {
        LocalDate today = LocalDate.now();
        Map<Integer, RehabProgressResponse> byDays = new LinkedHashMap<>();
        for (int days : KioskDtos.PROGRESS_DAYS) byDays.put(days, rehabProgressService.compute(patient, today.minusDays(days - 1L), today));
        return byDays;
    }

    /**
     * Saves a session recorded on the kiosk for {@code patientId}. Idempotent on the session's
     * clientSessionId, like POST /api/sessions/sync, so a retried upload never duplicates it. The
     * same checks apply (the exercise must have been part of an approved prescription). A session
     * recorded before the account was disabled is still accepted.
     */
    @Transactional
    public SessionReportResponse uploadSession(KioskSessionUpload upload) {
        User patient = userRepository.findById(upload.patientId())
                .filter(User::isPatient)
                .orElseThrow(() -> ApiException.notFound("Patient not found: " + upload.patientId()));
        return sessionService.syncOfflineSession(patient.getId(), upload.session());
    }
}
