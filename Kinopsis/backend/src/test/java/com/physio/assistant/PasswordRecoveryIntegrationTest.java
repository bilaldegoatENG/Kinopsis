package com.physio.assistant;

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
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Forgot password: request a code by email, verify it, set a new password (mail server mocked). */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"h2", "test"})
class PasswordRecoveryIntegrationTest {

    private static final Pattern CODE = Pattern.compile("verification code is: (\\d{6})");

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired UserRepository users;
    @Autowired PasswordEncoder encoder;
    @MockBean JavaMailSender mailSender;

    private User patient() {
        String email = "recover-" + UUID.randomUUID() + "@test.local";
        User u = new User();
        u.setFirstName("Rana");
        u.setLastName("Recover");
        u.setEmail(email);
        u.setUsername(TestUsers.usernameFor(email));
        u.setPhone(TestUsers.phone());
        u.setRole(User.Role.PATIENT);
        u.setPasswordHash(encoder.encode("OldSecret1"));
        return users.save(u);
    }

    private int postJson(String path, Map<String, ?> body) throws Exception {
        return mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)))
                .andReturn().getResponse().getStatus();
    }

    private String verifyCode(String username, String code) throws Exception {
        String res = mvc.perform(post("/api/auth/password-recovery/verify").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("username", username, "code", code))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("resetToken").asText();
    }

    private static String codeIn(String text) {
        Matcher m = CODE.matcher(text);
        assertThat(m.find()).as("email contains a 6-digit code").isTrue();
        return m.group(1);
    }

    @Test
    void emailedCodeResetsThePassword() throws Exception {
        User u = patient();
        assertThat(postJson("/api/auth/password-recovery/request", Map.of("username", u.getUsername()))).isEqualTo(202);

        ArgumentCaptor<SimpleMailMessage> sent = ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(mailSender).send(sent.capture());
        assertThat(sent.getValue().getTo()).containsExactly(u.getEmail());
        String code = codeIn(sent.getValue().getText());
        String wrong = code.equals("000000") ? "111111" : "000000";

        assertThat(postJson("/api/auth/password-recovery/verify", Map.of("username", u.getUsername(), "code", wrong))).isEqualTo(400);
        String resetToken = verifyCode(u.getUsername(), code);

        assertThat(postJson("/api/auth/password-recovery/reset", Map.of("resetToken", resetToken, "newPassword", "NewSecret2"))).isEqualTo(204);
        assertThat(postJson("/api/auth/login", Map.of("email", u.getEmail(), "password", "NewSecret2"))).isEqualTo(200);
        assertThat(postJson("/api/auth/login", Map.of("email", u.getEmail(), "password", "OldSecret1"))).isEqualTo(401);
        // The code and reset link are single-use.
        assertThat(postJson("/api/auth/password-recovery/verify", Map.of("username", u.getUsername(), "code", code))).isEqualTo(400);
        assertThat(postJson("/api/auth/password-recovery/reset", Map.of("resetToken", resetToken, "newPassword", "Another3x"))).isEqualTo(400);
    }

    /** Regression: the provider reported a failure for an email the patient did receive, and the correct code was rejected. */
    @Test
    void codeStillWorksWhenTheProviderReportsAFailureForADeliveredEmail() throws Exception {
        User u = patient();
        AtomicReference<String> delivered = new AtomicReference<>();
        doAnswer(inv -> {
            delivered.set(inv.getArgument(0, SimpleMailMessage.class).getText());
            throw new MailSendException("timed out waiting for the provider's reply");
        }).when(mailSender).send(any(SimpleMailMessage.class));

        assertThat(postJson("/api/auth/password-recovery/request", Map.of("username", u.getUsername()))).isEqualTo(202);
        String resetToken = verifyCode(u.getUsername(), codeIn(delivered.get()));
        assertThat(postJson("/api/auth/password-recovery/reset", Map.of("resetToken", resetToken, "newPassword", "NewSecret2"))).isEqualTo(204);
    }

    @Test
    void usernameIsMatchedTheSameWayInEveryStep() throws Exception {
        User u = patient();
        String typed = "  " + u.getUsername().toUpperCase() + " ";
        assertThat(postJson("/api/auth/password-recovery/request", Map.of("username", typed))).isEqualTo(202);
        ArgumentCaptor<SimpleMailMessage> sent = ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(mailSender).send(sent.capture());
        verifyCode(typed, codeIn(sent.getValue().getText()));
    }
}
