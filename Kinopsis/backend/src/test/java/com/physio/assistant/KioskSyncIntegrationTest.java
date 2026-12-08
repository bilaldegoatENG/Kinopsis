package com.physio.assistant;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.physio.assistant.entity.User;
import com.physio.assistant.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Offline sign-in for kiosks: a registered device downloads every active patient's sign-in
 * data and program, and uploads sessions recorded offline for the patient who performed them.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"h2", "test"})
class KioskSyncIntegrationTest {

    private static final String PASSWORD = "Secret123";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired UserRepository userRepository;
    @Autowired PasswordEncoder passwordEncoder;

    // ------------------------------------------------------------------ helpers

    private String uniqueEmail() {
        return "kiosk-" + UUID.randomUUID() + "@test.local";
    }

    private User createUser(String email, User.Role role, User.Status status) {
        User u = new User();
        u.setFirstName("K");
        u.setLastName("User");
        u.setEmail(email);
        u.setUsername(TestUsers.usernameFor(email));
        u.setPhone(TestUsers.phone());
        u.setRole(role);
        u.setStatus(status);
        if (role == User.Role.PATIENT) u.setRehabStatus(User.RehabStatus.ASSESSMENT);
        u.setPasswordHash(passwordEncoder.encode(PASSWORD));
        return userRepository.save(u);
    }

    private ResultActions call(MockHttpServletRequestBuilder req, String token, Object body) throws Exception {
        if (token != null) req.header("Authorization", "Bearer " + token);
        if (body != null) req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(req);
    }

    private JsonNode read(ResultActions r) throws Exception {
        return json.readTree(r.andReturn().getResponse().getContentAsString());
    }

    private String login(String email) throws Exception {
        return read(call(post("/api/auth/login"), null, Map.of("email", email, "password", PASSWORD))
                .andExpect(status().isOk())).get("token").asText();
    }

    private long shoulderRaiseId(String token) throws Exception {
        for (JsonNode e : read(call(get("/api/exercises"), token, null).andExpect(status().isOk()))) {
            if ("shoulder_abduction_bilateral".equals(e.path("analyzerKey").asText())) return e.get("id").asLong();
        }
        throw new AssertionError("Shoulder Raise exercise was not seeded by the migration");
    }

    /** Registers a kiosk as an administrator and returns a request decorator with its credentials. */
    private java.util.function.UnaryOperator<MockHttpServletRequestBuilder> registeredKiosk() throws Exception {
        String admin = uniqueEmail();
        createUser(admin, User.Role.ADMIN, User.Status.ACTIVE);
        String deviceId = "KIOSK-" + UUID.randomUUID().toString().substring(0, 8);
        String apiKey = read(call(post("/api/admin/devices"), login(admin), Map.of("deviceId", deviceId, "deviceName", "Test kiosk"))
                .andExpect(status().isOk())).get("apiKey").asText();
        return r -> r.header("X-Device-Id", deviceId).header("X-Api-Key", apiKey);
    }

    private JsonNode patientIn(JsonNode snapshot, String username) {
        for (JsonNode p : snapshot.get("patients")) {
            if (username.equals(p.get("username").asText())) return p;
        }
        return null;
    }

    private Map<String, Object> sessionBody(long exerciseId) {
        Map<String, Object> body = new HashMap<>();
        body.put("clientSessionId", "kiosk-" + UUID.randomUUID());
        body.put("exerciseId", exerciseId);
        body.put("roundsRequested", 5);
        body.put("startedAt", LocalDateTime.now().minusMinutes(3).toString());
        body.put("endedAt", LocalDateTime.now().minusMinutes(1).toString());
        body.put("summary", Map.of("roundsCompleted", 5, "correctReps", 4, "durationSeconds", 90));
        return body;
    }

    // ------------------------------------------------------------------ tests

    @Test
    void registeredKioskGetsEveryActivePatientsSignInDataAndProgram() throws Exception {
        var kiosk = registeredKiosk();

        // An active patient with an approved prescription.
        String patientEmail = uniqueEmail();
        User patient = createUser(patientEmail, User.Role.PATIENT, User.Status.ACTIVE);
        String patientToken = login(patientEmail);
        String therapistEmail = uniqueEmail();
        createUser(therapistEmail, User.Role.THERAPIST, User.Status.ACTIVE);
        String therapist = login(therapistEmail);
        call(post("/api/therapist/patients"), therapist, Map.of("email", patientEmail)).andExpect(status().isOk());
        long exerciseId = shoulderRaiseId(patientToken);
        long rx = read(call(post("/api/therapist/patients/" + patient.getId() + "/assignments"), therapist,
                Map.of("exerciseId", exerciseId, "targetReps", 8)).andExpect(status().isCreated())).get("id").asLong();
        call(post("/api/therapist/assignments/" + rx + "/approve"), therapist, Map.of("readinessConfirmed", true))
                .andExpect(status().isOk());
        // A disabled patient must not be able to sign in on a kiosk.
        User disabled = createUser(uniqueEmail(), User.Role.PATIENT, User.Status.DISABLED);

        JsonNode snapshot = read(call(kiosk.apply(get("/api/device/kiosk/snapshot")), null, null).andExpect(status().isOk()));

        JsonNode p = patientIn(snapshot, patient.getUsername());
        assertThat(p).as("active patient in snapshot").isNotNull();
        assertThat(p.get("id").asLong()).isEqualTo(patient.getId());
        // The stored BCrypt hash (never the password) lets the kiosk check a typed password offline.
        String hash = p.get("passwordHash").asText();
        assertThat(hash).startsWith("$2").doesNotContain(PASSWORD);
        assertThat(passwordEncoder.matches(PASSWORD, hash)).isTrue();
        // Same shapes as GET /api/users/me and GET /api/assignments for that patient.
        assertThat(p.get("profile").get("username").asText()).isEqualTo(patient.getUsername());
        JsonNode mine = read(call(get("/api/assignments"), patientToken, null).andExpect(status().isOk()));
        assertThat(p.get("assignments")).isEqualTo(mine);
        assertThat(p.get("assignments").get(0).get("exercise").get("id").asLong()).isEqualTo(exerciseId);
        // The exercise catalogue, including the analyser settings used on the device.
        boolean hasShoulderRaise = false;
        for (JsonNode e : snapshot.get("exercises")) {
            if (e.get("id").asLong() == exerciseId) hasShoulderRaise = e.has("analysisConfig");
        }
        assertThat(hasShoulderRaise).isTrue();

        // History and progress as GET /api/sessions and GET /api/progress?days=N return them.
        assertThat(p.get("recentSessions").isArray()).isTrue();
        JsonNode progress30 = read(call(get("/api/progress").param("days", "30"), patientToken, null).andExpect(status().isOk()));
        assertThat(p.get("progress").get("30")).isEqualTo(progress30);
        assertThat(p.get("progress").has("7")).isTrue();
        assertThat(p.get("progress").has("90")).isTrue();
        java.time.LocalDate today = java.time.LocalDate.now();
        JsonNode rehab30 = read(call(get("/api/patient/rehab-progress").param("from", today.minusDays(29).toString())
                .param("to", today.toString()), patientToken, null).andExpect(status().isOk()));
        assertThat(p.get("rehabProgress").get("30")).isEqualTo(rehab30);
        JsonNode performances = read(call(get("/api/patient/performances"), patientToken, null).andExpect(status().isOk()));
        assertThat(p.get("performances")).isEqualTo(performances);

        assertThat(patientIn(snapshot, disabled.getUsername())).as("disabled patient").isNull();
        assertThat(patientIn(snapshot, TestUsers.usernameFor(therapistEmail))).as("staff account").isNull();
    }

    @Test
    void onlyRegisteredKiosksCanReadOrUpload() throws Exception {
        String patientEmail = uniqueEmail();
        User patient = createUser(patientEmail, User.Role.PATIENT, User.Status.ACTIVE);
        String patientToken = login(patientEmail);

        call(get("/api/device/kiosk/snapshot"), null, null).andExpect(status().isUnauthorized());
        call(get("/api/device/kiosk/snapshot"), patientToken, null).andExpect(status().isUnauthorized());
        call(get("/api/device/kiosk/snapshot").header("X-Device-Id", "NOPE").header("X-Api-Key", "wrong"), null, null)
                .andExpect(status().isUnauthorized());
        call(post("/api/device/kiosk/sessions"), patientToken,
                Map.of("patientId", patient.getId(), "session", sessionBody(shoulderRaiseId(patientToken))))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void disablingAKioskCutsItOffImmediately() throws Exception {
        String adminEmail = uniqueEmail();
        createUser(adminEmail, User.Role.ADMIN, User.Status.ACTIVE);
        String admin = login(adminEmail);
        String deviceId = "KIOSK-" + UUID.randomUUID().toString().substring(0, 8);
        String apiKey = read(call(post("/api/admin/devices"), admin, Map.of("deviceId", deviceId, "deviceName", "Lost kiosk"))
                .andExpect(status().isOk())).get("apiKey").asText();
        MockHttpServletRequestBuilder snapshot = get("/api/device/kiosk/snapshot").header("X-Device-Id", deviceId).header("X-Api-Key", apiKey);
        call(snapshot, null, null).andExpect(status().isOk());

        String patientEmail = uniqueEmail();
        createUser(patientEmail, User.Role.PATIENT, User.Status.ACTIVE);
        call(put("/api/admin/devices/" + deviceId + "/status"), login(patientEmail), Map.of("status", "DISABLED"))
                .andExpect(status().isForbidden());

        call(put("/api/admin/devices/" + deviceId + "/status"), admin, Map.of("status", "DISABLED"))
                .andExpect(status().isNoContent());
        call(get("/api/device/kiosk/snapshot").header("X-Device-Id", deviceId).header("X-Api-Key", apiKey), null, null)
                .andExpect(status().isUnauthorized());
        call(put("/api/admin/devices/" + deviceId + "/status"), admin, Map.of("status", "ACTIVE"))
                .andExpect(status().isNoContent());
        call(get("/api/device/kiosk/snapshot").header("X-Device-Id", deviceId).header("X-Api-Key", apiKey), null, null)
                .andExpect(status().isOk());
        call(put("/api/admin/devices/NO-SUCH-KIOSK/status"), admin, Map.of("status", "DISABLED"))
                .andExpect(status().isNotFound());
    }

    @Test
    void kioskUploadsOfflineSessionsForThePatientWhoDidThem() throws Exception {
        var kiosk = registeredKiosk();

        String patientEmail = uniqueEmail();
        User patient = createUser(patientEmail, User.Role.PATIENT, User.Status.ACTIVE);
        String patientToken = login(patientEmail);
        String therapistEmail = uniqueEmail();
        User therapistUser = createUser(therapistEmail, User.Role.THERAPIST, User.Status.ACTIVE);
        String therapist = login(therapistEmail);
        call(post("/api/therapist/patients"), therapist, Map.of("email", patientEmail)).andExpect(status().isOk());
        long exerciseId = shoulderRaiseId(patientToken);

        // Not part of an approved prescription yet: refused, exactly like the patient's own upload.
        call(kiosk.apply(post("/api/device/kiosk/sessions")), null,
                Map.of("patientId", patient.getId(), "session", sessionBody(exerciseId)))
                .andExpect(status().isConflict());

        long rx = read(call(post("/api/therapist/patients/" + patient.getId() + "/assignments"), therapist,
                Map.of("exerciseId", exerciseId, "targetReps", 5)).andExpect(status().isCreated())).get("id").asLong();
        call(post("/api/therapist/assignments/" + rx + "/approve"), therapist, Map.of("readinessConfirmed", true))
                .andExpect(status().isOk());

        Map<String, Object> session = sessionBody(exerciseId);
        Map<String, Object> upload = Map.of("patientId", patient.getId(), "session", session);
        JsonNode first = read(call(kiosk.apply(post("/api/device/kiosk/sessions")), null, upload).andExpect(status().isOk()));
        JsonNode again = read(call(kiosk.apply(post("/api/device/kiosk/sessions")), null, upload).andExpect(status().isOk()));
        assertThat(again.get("sessionId").asLong()).as("idempotent on clientSessionId").isEqualTo(first.get("sessionId").asLong());
        assertThat(first.get("totalReps").asInt()).isEqualTo(5);

        // The session belongs to that patient: it is in their history and their therapist's view.
        JsonNode history = read(call(get("/api/sessions"), patientToken, null).andExpect(status().isOk()));
        assertThat(history.size()).isEqualTo(1);
        assertThat(history.get(0).get("id").asLong()).isEqualTo(first.get("sessionId").asLong());

        // The next snapshot shows it in the patient's history on every kiosk.
        JsonNode synced = patientIn(read(call(kiosk.apply(get("/api/device/kiosk/snapshot")), null, null)
                .andExpect(status().isOk())), patient.getUsername());
        assertThat(synced.get("recentSessions").get(0).get("id").asLong()).isEqualTo(first.get("sessionId").asLong());

        // Only patients can receive sessions, and unknown ids are refused.
        call(kiosk.apply(post("/api/device/kiosk/sessions")), null,
                Map.of("patientId", therapistUser.getId(), "session", sessionBody(exerciseId)))
                .andExpect(status().isNotFound());
        call(kiosk.apply(post("/api/device/kiosk/sessions")), null,
                Map.of("patientId", 987654321L, "session", sessionBody(exerciseId)))
                .andExpect(status().isNotFound());
        // Invalid bodies are rejected by validation.
        call(kiosk.apply(post("/api/device/kiosk/sessions")), null, Map.of("session", session))
                .andExpect(status().isBadRequest());
    }
}
