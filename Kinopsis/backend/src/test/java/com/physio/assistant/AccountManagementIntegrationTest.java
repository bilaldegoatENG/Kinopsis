package com.physio.assistant;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.physio.assistant.entity.User;
import com.physio.assistant.repository.UserRepository;
import com.physio.assistant.sms.SmsSender;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Usernames, phone/email rules, username sign-in, password management and recovery, patient
 * profile permissions and permanent account deletion, through the real security chain.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"h2", "test"})
class AccountManagementIntegrationTest {

    private static final String PASSWORD = "Secret123";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired UserRepository userRepository;
    @Autowired PasswordEncoder passwordEncoder;
    @Autowired JdbcTemplate jdbc;
    /** Captures recovery SMS instead of sending them. */
    @MockBean SmsSender smsSender;

    private String admin;
    private long adminId;

    @BeforeEach
    void setUp() throws Exception {
        when(smsSender.isAvailable()).thenReturn(true);
        User a = createUser("Ada", "Admin" + suffix(), User.Role.ADMIN);
        adminId = a.getId();
        admin = loginToken(a.getUsername(), PASSWORD);
    }

    // ================================================================== Feature 1: usernames

    @Test
    void usernamesAreSuggestedNumberedAndUniqueInTheDatabase() throws Exception {
        String last = "Zeidan" + suffix();
        String base = "minna." + last.toLowerCase();
        assertThat(suggest("Minna", last)).isEqualTo(base);
        createAccount("Minna", last, base).andExpect(status().isCreated()).andExpect(jsonPath("$.username").value(base));
        assertThat(suggest("Minna", last)).isEqualTo(base + "2");
        createAccount("Minna", last, base + "2").andExpect(status().isCreated());
        assertThat(suggest("Minna", last)).isEqualTo(base + "3");

        // Accents and punctuation are normalised.
        assertThat(suggest("Zoë", "O'Neil-" + last)).isEqualTo("zoe.oneil." + last.toLowerCase());

        // A manually edited username is checked: rules, then availability (case-insensitive).
        JsonNode check = read(call(get("/api/accounts/usernames/check?username=" + base.toUpperCase()), admin, null));
        assertThat(check.get("valid").asBoolean()).isTrue();
        assertThat(check.get("available").asBoolean()).isFalse();
        assertThat(check.get("suggestion").asText()).isEqualTo(base + "3");
        createAccount("Minna", last, "Bad Name!").andExpect(status().isBadRequest()).andExpect(jsonPath("$.fieldErrors.username").exists());
        createAccount("Minna", last, base.toUpperCase()).andExpect(status().isConflict()).andExpect(jsonPath("$.fieldErrors.username").exists());

        // Patients and therapists cannot use the staff username tools... patients at least.
        String patient = firstLogin(createAccountJson("Pat", "Ient" + suffix(), null).get("username").asText());
        call(get("/api/accounts/usernames/suggest?firstName=A&lastName=B"), patient, null).andExpect(status().isForbidden());
    }

    @Test
    void simultaneousCreationOfTheSameUsernameCreatesOnlyOneAccount() throws Exception {
        String username = "race." + suffix();
        ExecutorService pool = Executors.newFixedThreadPool(4);
        List<Callable<Integer>> attempts = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            attempts.add(() -> createAccount("Race", "Condition", username).andReturn().getResponse().getStatus());
        }
        List<Integer> statuses = new ArrayList<>();
        for (Future<Integer> f : pool.invokeAll(attempts)) statuses.add(f.get());
        pool.shutdown();
        assertThat(statuses).containsOnly(201, 409);
        assertThat(statuses.stream().filter(s -> s == 201).count()).isEqualTo(1);
        assertThat(userRepository.findByUsername(username)).isPresent();
    }

    // ================================================================== Feature 2: phone required, email optional

    @Test
    void phoneIsRequiredValidatedNormalisedAndUniqueWhileEmailIsOptional() throws Exception {
        Map<String, Object> body = accountBody("No", "Phone", null);
        body.remove("phone");
        call(post("/api/admin/users"), admin, body).andExpect(status().isBadRequest()).andExpect(jsonPath("$.fieldErrors.phone").exists());
        body.put("phone", "12345");
        call(post("/api/admin/users"), admin, body).andExpect(status().isBadRequest()).andExpect(jsonPath("$.fieldErrors.phone").exists());

        // Local format is stored as E.164.
        String e164 = TestUsers.phone();
        String local = "0" + e164.substring(4, 6) + " " + e164.substring(6);   // e.g. "071 123456"
        body.put("phone", local);
        call(post("/api/admin/users"), admin, body).andExpect(status().isCreated()).andExpect(jsonPath("$.phone").value(e164))
                .andExpect(jsonPath("$.email").isEmpty());
        // The same number in another format is a duplicate.
        Map<String, Object> dup = accountBody("Dup", "Phone", null);
        dup.put("phone", e164.replace("+961", "00961"));
        call(post("/api/admin/users"), admin, dup).andExpect(status().isConflict()).andExpect(jsonPath("$.fieldErrors.phone").exists());

        // Several accounts without email; an email, if given, must be valid and unique.
        createAccount("No", "Email" + suffix(), null).andExpect(status().isCreated());
        Map<String, Object> badEmail = accountBody("Bad", "Email", null);
        badEmail.put("email", "not-an-email");
        call(post("/api/admin/users"), admin, badEmail).andExpect(status().isBadRequest()).andExpect(jsonPath("$.fieldErrors.email").exists());
        String email = "unique-" + UUID.randomUUID() + "@test.local";
        Map<String, Object> withEmail = accountBody("With", "Email", null);
        withEmail.put("email", email);
        call(post("/api/admin/users"), admin, withEmail).andExpect(status().isCreated());
        Map<String, Object> sameEmail = accountBody("Same", "Email", null);
        sameEmail.put("email", email.toUpperCase());
        call(post("/api/admin/users"), admin, sameEmail).andExpect(status().isConflict()).andExpect(jsonPath("$.fieldErrors.email").exists());
    }

    // ================================================================== Feature 3: username sign-in

    @Test
    void signInUsesUsernameWithGenericErrorsAndBruteForceLimit() throws Exception {
        User u = createUser("Sign", "In" + suffix(), User.Role.PATIENT);
        call(post("/api/auth/login"), null, Map.of("username", u.getUsername().toUpperCase(), "password", PASSWORD))
                .andExpect(status().isOk()).andExpect(jsonPath("$.user.username").value(u.getUsername()));
        call(post("/api/auth/login"), null, Map.of("username", u.getUsername(), "password", "Wrong1234"))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.message").value("Invalid username or password"));
        call(post("/api/auth/login"), null, Map.of("username", "nobody." + suffix(), "password", "Wrong1234"))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.message").value("Invalid username or password"));
        // Older clients (kiosk) may still send the email address.
        call(post("/api/auth/login"), null, Map.of("email", u.getEmail(), "password", PASSWORD)).andExpect(status().isOk());

        // 10 failures lock the username for 15 minutes, even with the right password afterwards.
        User target = createUser("Brute", "Force" + suffix(), User.Role.PATIENT);
        for (int i = 0; i < 9; i++) {
            call(post("/api/auth/login"), null, Map.of("username", target.getUsername(), "password", "Guess" + i + "xx"))
                    .andExpect(status().isUnauthorized());
        }
        call(post("/api/auth/login"), null, Map.of("username", target.getUsername(), "password", "Guess9xx")).andExpect(status().isUnauthorized());
        call(post("/api/auth/login"), null, Map.of("username", target.getUsername(), "password", PASSWORD))
                .andExpect(status().isTooManyRequests());
    }

    // ================================================================== Feature 4A: admin password reset

    @Test
    void adminResetsPasswordSignsTheUserOutEverywhereAndForcesAChange() throws Exception {
        User u = createUser("Reset", "Me" + suffix(), User.Role.THERAPIST);
        JsonNode session = read(call(post("/api/auth/login"), null, Map.of("username", u.getUsername(), "password", PASSWORD)));
        String oldAccess = session.get("token").asText();

        // Only administrators, and not on their own account.
        call(post("/api/admin/users/" + u.getId() + "/password"), oldAccess, Map.of()).andExpect(status().isForbidden());
        call(post("/api/admin/users/" + adminId + "/password"), admin, Map.of()).andExpect(status().isConflict());

        JsonNode reset = read(call(post("/api/admin/users/" + u.getId() + "/password"), admin, Map.of()).andExpect(status().isOk()));
        String temporary = reset.get("temporaryPassword").asText();
        assertThat(temporary).hasSize(12);
        assertThat(reset.get("mustChangePassword").asBoolean()).isTrue();

        // Old password, old access token and old refresh token all stop working at once.
        call(post("/api/auth/login"), null, Map.of("username", u.getUsername(), "password", PASSWORD)).andExpect(status().isUnauthorized());
        call(get("/api/users/me"), oldAccess, null).andExpect(status().isUnauthorized());
        call(post("/api/auth/refresh"), null, Map.of("refreshToken", session.get("refreshToken").asText())).andExpect(status().isUnauthorized());

        String withTemporary = loginToken(u.getUsername(), temporary);
        call(get("/api/therapist/patients"), withTemporary, null).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("PASSWORD_CHANGE_REQUIRED"));
        String changed = read(call(put("/api/users/me/password"), withTemporary, Map.of("currentPassword", temporary, "newPassword", "MyOwn12345"))
                .andExpect(status().isOk())).get("token").asText();
        call(get("/api/therapist/patients"), changed, null).andExpect(status().isOk());

        // The audit log records the reset, never the password.
        String details = jdbc.queryForObject("SELECT details FROM audit_logs WHERE action = 'PASSWORD_RESET_BY_ADMIN' AND entity_id = ?",
                String.class, u.getId());
        assertThat(details).doesNotContain(temporary);
    }

    // ================================================================== Feature 4B: recovery by code

    @Test
    void passwordRecoveryBySmsCode() throws Exception {
        User u = createUser("Lost", "Password" + suffix(), User.Role.PATIENT);
        JsonNode oldSession = read(call(post("/api/auth/login"), null, Map.of("username", u.getUsername(), "password", PASSWORD)));

        JsonNode channels = read(call(get("/api/auth/password-recovery/channels"), null, null));
        assertThat(channels.get("sms").asBoolean()).isTrue();
        assertThat(channels.get("email").asBoolean()).isFalse(); // no SMTP in tests
        call(post("/api/auth/password-recovery/request"), null, Map.of("username", u.getUsername(), "channel", "EMAIL"))
                .andExpect(status().isBadRequest());

        // Same answer for an existing and an unknown username.
        String known = call(post("/api/auth/password-recovery/request"), null, Map.of("username", u.getUsername(), "channel", "SMS"))
                .andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
        String unknown = call(post("/api/auth/password-recovery/request"), null, Map.of("username", "ghost." + suffix(), "channel", "SMS"))
                .andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(known)).isEqualTo(json.readTree(unknown));
        String code = sentCode(u.getPhone());

        // Resending within a minute is refused (also the same for unknown usernames).
        call(post("/api/auth/password-recovery/request"), null, Map.of("username", u.getUsername(), "channel", "SMS"))
                .andExpect(status().isTooManyRequests());

        call(post("/api/auth/password-recovery/verify"), null, Map.of("username", u.getUsername(), "code", wrong(code)))
                .andExpect(status().isBadRequest());
        String resetToken = read(call(post("/api/auth/password-recovery/verify"), null, Map.of("username", u.getUsername(), "code", code))
                .andExpect(status().isOk())).get("resetToken").asText();
        // Single use: the code cannot be verified twice.
        call(post("/api/auth/password-recovery/verify"), null, Map.of("username", u.getUsername(), "code", code))
                .andExpect(status().isBadRequest());

        call(post("/api/auth/password-recovery/reset"), null, Map.of("resetToken", resetToken, "newPassword", "short"))
                .andExpect(status().isBadRequest());
        call(post("/api/auth/password-recovery/reset"), null, Map.of("resetToken", resetToken, "newPassword", "Recovered123"))
                .andExpect(status().isNoContent());
        call(post("/api/auth/password-recovery/reset"), null, Map.of("resetToken", resetToken, "newPassword", "Again12345"))
                .andExpect(status().isBadRequest());

        // Old password and every existing session are gone; the new password works.
        call(post("/api/auth/login"), null, Map.of("username", u.getUsername(), "password", PASSWORD)).andExpect(status().isUnauthorized());
        call(get("/api/users/me"), oldSession.get("token").asText(), null).andExpect(status().isUnauthorized());
        call(post("/api/auth/refresh"), null, Map.of("refreshToken", oldSession.get("refreshToken").asText())).andExpect(status().isUnauthorized());
        call(post("/api/auth/login"), null, Map.of("username", u.getUsername(), "password", "Recovered123")).andExpect(status().isOk());

        // Codes are stored hashed, never in clear.
        List<String> hashes = jdbc.queryForList("SELECT code_hash FROM password_reset_codes WHERE user_id = ?", String.class, u.getId());
        assertThat(hashes).isNotEmpty().allSatisfy(h -> assertThat(h).hasSize(64).doesNotContain(code));
    }

    @Test
    void aRecoveryCodeDiesAfterFiveWrongAttempts() throws Exception {
        User u = createUser("Guess", "Code" + suffix(), User.Role.PATIENT);
        call(post("/api/auth/password-recovery/request"), null, Map.of("username", u.getUsername(), "channel", "SMS"))
                .andExpect(status().isAccepted());
        String code = sentCode(u.getPhone());
        for (int i = 0; i < 5; i++) {
            call(post("/api/auth/password-recovery/verify"), null, Map.of("username", u.getUsername(), "code", wrong(code)))
                    .andExpect(status().isBadRequest());
        }
        call(post("/api/auth/password-recovery/verify"), null, Map.of("username", u.getUsername(), "code", code))
                .andExpect(status().isBadRequest());
    }

    // ================================================================== Feature 6: patient profile permissions

    @Test
    void patientsEditOnlyTheirContactDetailsWhileStaffEditTheWholeProfile() throws Exception {
        User therapist = createUser("Thera", "Pist" + suffix(), User.Role.THERAPIST);
        String therapistToken = loginToken(therapist.getUsername(), PASSWORD);
        JsonNode p = read(call(post("/api/therapist/patients/new"), therapistToken, patientBody("Pia", "Patient" + suffix()))
                .andExpect(status().isCreated()));
        long patientId = p.get("id").asLong();
        String patient = firstLogin(p.get("username").asText());

        // The patient cannot use the staff endpoint, whatever they send.
        call(put("/api/therapist/patients/" + patientId), patient, staffEdit(p, "Hacked")).andExpect(status().isForbidden());
        call(put("/api/admin/users/" + patientId), patient, Map.of("firstName", "Hacked", "lastName", "X",
                "username", "hacked", "phone", TestUsers.phone())).andExpect(status().isForbidden());
        // ...nor rename themselves through their own profile, but may change phone and email.
        call(put("/api/users/me"), patient, Map.of("firstName", "Hacked", "lastName", p.get("lastName").asText(), "phone", p.get("phone").asText()))
                .andExpect(status().isForbidden());
        String newPhone = TestUsers.phone();
        call(put("/api/users/me"), patient, Map.of("phone", newPhone, "email", "pia-" + suffix() + "@test.local"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.phone").value(newPhone)).andExpect(jsonPath("$.canEditName").value(false));

        // The treating therapist and an admin can edit everything; another therapist cannot even see the patient.
        call(put("/api/therapist/patients/" + patientId), therapistToken, staffEdit(p, "Pia-Maria"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.firstName").value("Pia-Maria"));
        String other = loginToken(createUser("Other", "Therapist" + suffix(), User.Role.THERAPIST).getUsername(), PASSWORD);
        call(put("/api/therapist/patients/" + patientId), other, staffEdit(p, "Nope")).andExpect(status().isNotFound());
        call(put("/api/admin/users/" + patientId), admin, Map.of("firstName", "Pia", "lastName", "Admin-Edited",
                "username", p.get("username").asText(), "phone", newPhone)).andExpect(status().isOk())
                .andExpect(jsonPath("$.lastName").value("Admin-Edited"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_logs WHERE action = 'PATIENT_UPDATED' AND entity_id = ?",
                Long.class, patientId)).isEqualTo(1L);

        // Linking an existing patient works by username.
        String third = loginToken(createUser("Third", "Therapist" + suffix(), User.Role.THERAPIST).getUsername(), PASSWORD);
        call(post("/api/therapist/patients"), third, Map.of("username", p.get("username").asText())).andExpect(status().isConflict());
    }

    // ================================================================== Feature 7: permanent deletion

    @Test
    void adminPermanentlyDeletesAPatientAndAllTheirRecords() throws Exception {
        User therapist = createUser("Del", "Therapist" + suffix(), User.Role.THERAPIST);
        String therapistToken = loginToken(therapist.getUsername(), PASSWORD);
        JsonNode p = read(call(post("/api/therapist/patients/new"), therapistToken, patientBody("Del", "Patient" + suffix()))
                .andExpect(status().isCreated()));
        long patientId = p.get("id").asLong();
        String username = p.get("username").asText();
        String patient = firstLogin(username);

        // Clinical history: an assessment, a note, an approved prescription with a recorded session, a report.
        call(post("/api/patient/assessments"), patient, Map.of()).andExpect(status().isCreated());
        call(post("/api/therapist/patients/" + patientId + "/notes"), therapistToken, Map.of("text", "Initial note")).andExpect(status().isCreated());
        long exerciseId = shoulderRaiseId(therapistToken);
        long rx = read(call(post("/api/therapist/patients/" + patientId + "/assignments"), therapistToken, Map.of(
                "exerciseId", exerciseId, "targetReps", 8, "setsPerSession", 1, "sessionsPerWeek", 3,
                "startDate", LocalDate.now().minusDays(1).toString())).andExpect(status().isCreated())).get("id").asLong();
        call(post("/api/therapist/assignments/" + rx + "/approve"), therapistToken, Map.of("readinessConfirmed", true)).andExpect(status().isOk());
        long session = read(call(post("/api/sessions"), patient, Map.of("exerciseId", exerciseId, "assignmentId", rx,
                "clientSessionId", UUID.randomUUID().toString())).andExpect(status().isCreated())).get("id").asLong();
        call(post("/api/sessions/" + session + "/complete"), patient, Map.of("roundsCompleted", 8, "correctReps", 7, "durationSeconds", 60))
                .andExpect(status().isOk());
        call(post("/api/therapist/patients/" + patientId + "/reports"), therapistToken, Map.of(
                "from", LocalDate.now().minusDays(7).toString(), "to", LocalDate.now().toString())).andExpect(status().isCreated());

        JsonNode preview = read(call(get("/api/admin/users/" + patientId + "/deletion-preview"), admin, null).andExpect(status().isOk()));
        assertThat(preview.get("blockers")).isEmpty();
        assertThat(preview.get("sessions").asLong()).isEqualTo(1);
        assertThat(preview.get("prescriptions").asLong()).isEqualTo(1);
        assertThat(preview.get("assessments").asLong()).isEqualTo(1);

        // Only admins; the typed username must match exactly.
        call(delete("/api/admin/users/" + patientId), therapistToken, Map.of("confirmUsername", username)).andExpect(status().isForbidden());
        call(delete("/api/admin/users/" + patientId), admin, Map.of("confirmUsername", username + "x"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.fieldErrors.confirmUsername").exists());
        call(delete("/api/admin/users/" + patientId), admin, Map.of("confirmUsername", username)).andExpect(status().isNoContent());

        // Really gone: the account, its sessions and records; its tokens no longer work.
        assertThat(userRepository.findById(patientId)).isEmpty();
        call(get("/api/users/me"), patient, null).andExpect(status().isUnauthorized());
        for (String sql : List.of("SELECT COUNT(*) FROM sessions WHERE user_id = ?", "SELECT COUNT(*) FROM exercise_assignments WHERE patient_id = ?",
                "SELECT COUNT(*) FROM patient_assessments WHERE patient_id = ?", "SELECT COUNT(*) FROM exercise_performances WHERE patient_id = ?",
                "SELECT COUNT(*) FROM therapist_notes WHERE patient_id = ?", "SELECT COUNT(*) FROM patient_reports WHERE patient_id = ?",
                "SELECT COUNT(*) FROM refresh_tokens WHERE user_id = ?", "SELECT COUNT(*) FROM notifications WHERE recipient_id = ?",
                "SELECT COUNT(*) FROM audit_logs WHERE patient_id = ?")) {
            assertThat(jdbc.queryForObject(sql, Long.class, patientId)).as(sql).isZero();
        }
        // Earlier audit entries about them no longer carry their name; the deletion itself is audited.
        assertThat(jdbc.queryForList("SELECT summary FROM audit_logs WHERE entity_type = 'USER' AND entity_id = ? AND action <> 'ACCOUNT_DELETED'",
                String.class, patientId)).allSatisfy(s -> assertThat(s).isEqualTo("[deleted user #" + patientId + "]"));
        String deletion = jdbc.queryForObject("SELECT details FROM audit_logs WHERE action = 'ACCOUNT_DELETED' AND entity_id = ?", String.class, patientId);
        assertThat(deletion).contains("\"sessions\":1").doesNotContain(username);
        // The therapist's own account and data are untouched.
        call(get("/api/therapist/patients"), therapistToken, null).andExpect(status().isOk());
    }

    @Test
    void deletionRestrictions() throws Exception {
        // Not your own account.
        call(delete("/api/admin/users/" + adminId), admin, Map.of("confirmUsername", userRepository.findById(adminId).orElseThrow().getUsername()))
                .andExpect(status().isConflict());
        // Not a physiotherapist who still has patients.
        User therapist = createUser("Busy", "Therapist" + suffix(), User.Role.THERAPIST);
        String therapistToken = loginToken(therapist.getUsername(), PASSWORD);
        call(post("/api/therapist/patients/new"), therapistToken, patientBody("Kept", "Patient" + suffix())).andExpect(status().isCreated());
        JsonNode preview = read(call(get("/api/admin/users/" + therapist.getId() + "/deletion-preview"), admin, null));
        assertThat(preview.get("assignedPatients").asLong()).isEqualTo(1);
        assertThat(preview.get("blockers").get(0).asText()).contains("Reassign");
        call(delete("/api/admin/users/" + therapist.getId()), admin, Map.of("confirmUsername", therapist.getUsername()))
                .andExpect(status().isConflict());
        // Another administrator can be deleted while others remain.
        User second = createUser("Second", "Admin" + suffix(), User.Role.ADMIN);
        call(delete("/api/admin/users/" + second.getId()), admin, Map.of("confirmUsername", second.getUsername()))
                .andExpect(status().isNoContent());
    }

    // ================================================================== helpers

    private static String suffix() {
        return UUID.randomUUID().toString().replace("-", "").substring(0, 8).replaceAll("[0-9]", "x");
    }

    private User createUser(String first, String last, User.Role role) {
        User u = new User();
        u.setFirstName(first);
        u.setLastName(last);
        u.setUsername((first + "." + last).toLowerCase());
        u.setEmail(first.toLowerCase() + "-" + UUID.randomUUID() + "@test.local");
        u.setPhone(TestUsers.phone());
        u.setRole(role);
        if (role == User.Role.PATIENT) u.setRehabStatus(User.RehabStatus.ASSESSMENT);
        u.setPasswordHash(passwordEncoder.encode(PASSWORD));
        return userRepository.save(u);
    }

    private String suggest(String first, String last) throws Exception {
        return read(call(get("/api/accounts/usernames/suggest?firstName=" + first + "&lastName=" + last), admin, null)
                .andExpect(status().isOk())).get("username").asText();
    }

    private Map<String, Object> accountBody(String first, String last, String username) {
        Map<String, Object> body = new HashMap<>();
        body.put("firstName", first);
        body.put("lastName", last);
        if (username != null) body.put("username", username);
        body.put("phone", TestUsers.phone());
        body.put("temporaryPassword", "Temp1234");
        body.put("role", "PATIENT");
        body.put("dateOfBirth", "1980-05-20");
        return body;
    }

    private ResultActions createAccount(String first, String last, String username) throws Exception {
        return call(post("/api/admin/users"), admin, accountBody(first, last, username));
    }

    private JsonNode createAccountJson(String first, String last, String username) throws Exception {
        return read(createAccount(first, last, username).andExpect(status().isCreated()));
    }

    private Map<String, Object> patientBody(String first, String last) {
        return Map.of("firstName", first, "lastName", last, "phone", TestUsers.phone(),
                "temporaryPassword", "Temp1234", "dateOfBirth", "1985-01-01");
    }

    private Map<String, Object> staffEdit(JsonNode p, String firstName) {
        return Map.of("firstName", firstName, "lastName", p.get("lastName").asText(), "phone", TestUsers.phone(),
                "dateOfBirth", "1985-01-01", "rehabStatus", "IN_TREATMENT");
    }

    private String loginToken(String username, String password) throws Exception {
        return read(call(post("/api/auth/login"), null, Map.of("username", username, "password", password))
                .andExpect(status().isOk())).get("token").asText();
    }

    /** Signs in with the temporary password and chooses a new one, as required. */
    private String firstLogin(String username) throws Exception {
        return read(call(put("/api/users/me/password"), loginToken(username, "Temp1234"),
                Map.of("currentPassword", "Temp1234", "newPassword", PASSWORD)).andExpect(status().isOk())).get("token").asText();
    }

    private long shoulderRaiseId(String token) throws Exception {
        for (JsonNode exercise : read(call(get("/api/exercises"), token, null))) {
            if ("shoulder_abduction_bilateral".equals(exercise.path("analyzerKey").asText())) return exercise.get("id").asLong();
        }
        throw new AssertionError("Shoulder Raise exercise missing");
    }

    /** The 6-digit code in the last SMS sent to the number. */
    private String sentCode(String phone) {
        ArgumentCaptor<String> text = ArgumentCaptor.forClass(String.class);
        verify(smsSender, atLeastOnce()).send(eq(phone), text.capture());
        Matcher m = Pattern.compile("(\\d{6})").matcher(text.getValue());
        assertThat(m.find()).isTrue();
        return m.group(1);
    }

    private static String wrong(String code) {
        return code.equals("000000") ? "111111" : "000000";
    }

    private ResultActions call(MockHttpServletRequestBuilder req, String token, Object body) throws Exception {
        if (token != null) req.header("Authorization", "Bearer " + token);
        if (body != null) req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(req);
    }

    private JsonNode read(ResultActions r) throws Exception {
        return json.readTree(r.andReturn().getResponse().getContentAsString());
    }
}
