package com.physio.assistant;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.physio.assistant.entity.User;
import com.physio.assistant.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** New accounts get an email with their sign-in details (mail server replaced by a mock). */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"h2", "test"})
class WelcomeEmailIntegrationTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired UserRepository users;
    @Autowired PasswordEncoder encoder;
    @MockBean JavaMailSender mailSender;

    private String login(User.Role role) throws Exception {
        String email = role.name().toLowerCase() + "-" + UUID.randomUUID() + "@test.local";
        User u = new User();
        u.setFirstName("T");
        u.setLastName("User");
        u.setEmail(email);
        u.setUsername(TestUsers.usernameFor(u.getEmail()));
        u.setPhone(TestUsers.phone());
        u.setRole(role);
        u.setPasswordHash(encoder.encode("Secret123"));
        users.save(u);
        String res = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("email", email, "password", "Secret123")))).andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("token").asText();
    }

    private JsonNode createUser(String admin, String email) throws Exception {
        String res = mvc.perform(post("/api/admin/users").header("Authorization", "Bearer " + admin).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("phone", TestUsers.phone(), "firstName", "Nadia", "lastName", "New", "email", email,
                                "temporaryPassword", "Welcome123", "role", "PATIENT", "dateOfBirth", "1985-03-01"))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(res);
    }

    @Test
    void adminCreatedUserIsEmailedTheirSignInDetails() throws Exception {
        String admin = login(User.Role.ADMIN);
        String email = "nadia-" + UUID.randomUUID() + "@test.local";
        JsonNode created = createUser(admin, email);
        assertThat(created.get("welcomeEmailSent").asBoolean()).isTrue();

        ArgumentCaptor<SimpleMailMessage> sent = ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(mailSender).send(sent.capture());
        assertThat(sent.getValue().getTo()).containsExactly(email);
        assertThat(sent.getValue().getText()).contains("Hello Nadia", "Username: " + created.get("username").asText(), "Temporary password: Welcome123", "/login");
    }

    @Test
    void accountIsStillCreatedWhenTheMailServerFails() throws Exception {
        doThrow(new MailSendException("SMTP down")).when(mailSender).send(any(SimpleMailMessage.class));
        String admin = login(User.Role.ADMIN);
        JsonNode created = createUser(admin, "fail-" + UUID.randomUUID() + "@test.local");
        assertThat(created.get("welcomeEmailSent").asBoolean()).isFalse();
        assertThat(users.findById(created.get("id").asLong())).isPresent();
    }

    @Test
    void physiotherapistCreatedPatientIsEmailedToo() throws Exception {
        String therapist = login(User.Role.THERAPIST);
        mvc.perform(post("/api/therapist/patients/new").header("Authorization", "Bearer " + therapist).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("phone", TestUsers.phone(), "firstName", "Omar", "lastName", "H", "email", "omar-" + UUID.randomUUID() + "@test.local",
                                "temporaryPassword", "Temp1234", "dateOfBirth", "1990-01-01"))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.welcomeEmailSent").value(true));
        verify(mailSender, times(1)).send(any(SimpleMailMessage.class));
    }
}
