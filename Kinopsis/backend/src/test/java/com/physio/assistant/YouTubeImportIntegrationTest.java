package com.physio.assistant;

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
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.io.IOException;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * YouTube import for "New exercise from video". A stand-in for yt-dlp (a tiny shell script that
 * writes a fake MP4) keeps the test offline; it checks the request handling, the access rule
 * and that nothing is left on the server.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"h2", "test"})
class YouTubeImportIntegrationTest {

    static final Path FAKE_TOOL;
    static final Path TMP = Path.of(System.getProperty("java.io.tmpdir"));
    /** The stand-in tool is a /bin/sh script, so these tests only run where it can be executed (Linux, macOS, Docker). */
    static final boolean POSIX = FileSystems.getDefault().supportedFileAttributeViews().contains("posix");

    static {
        try {
            FAKE_TOOL = Files.createTempFile("fake-yt-dlp", ".sh");
            Files.writeString(FAKE_TOOL, """
                    #!/bin/sh
                    out=""; url=""
                    while [ $# -gt 0 ]; do
                      if [ "$1" = "-o" ]; then out="$2"; shift; fi
                      url="$1"; shift
                    done
                    case "$url" in *notavail*) exit 1;; esac
                    printf 'FAKE-MP4-BYTES' > "$(echo "$out" | sed 's/%(ext)s/mp4/')"
                    """);
            if (POSIX) Files.setPosixFilePermissions(FAKE_TOOL, PosixFilePermissions.fromString("rwxr-xr-x"));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @DynamicPropertySource
    static void tool(DynamicPropertyRegistry r) {
        r.add("app.youtube.downloader", FAKE_TOOL::toString);
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired UserRepository users;
    @Autowired PasswordEncoder encoder;

    private String login(User.Role role) throws Exception {
        String email = role.name().toLowerCase() + "-" + UUID.randomUUID() + "@test.local";
        User u = new User();
        u.setFirstName("T");
        u.setLastName("User");
        u.setEmail(email);
        u.setUsername(TestUsers.usernameFor(u.getEmail()));
        u.setPhone(TestUsers.phone());
        u.setRole(role);
        if (role == User.Role.PATIENT) u.setRehabStatus(User.RehabStatus.ASSESSMENT);
        u.setPasswordHash(encoder.encode("Secret123"));
        users.save(u);
        String res = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("email", email, "password", "Secret123"))))
                .andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("token").asText();
    }

    private long leftoverFolders() throws IOException {
        try (var s = Files.list(TMP)) {
            return s.filter(p -> p.getFileName().toString().startsWith("yt-import-")).count();
        }
    }

    @Test
    void therapistImportsAYouTubeVideoAndNothingIsKept() throws Exception {
        assumeTrue(POSIX, "Skipped: the fake yt-dlp is a shell script and cannot run on this OS");
        String therapist = login(User.Role.THERAPIST);
        long before = leftoverFolders();
        byte[] body = mvc.perform(post("/api/therapist/reference-videos/youtube").header("Authorization", "Bearer " + therapist)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://youtu.be/dQw4w9WgXcQ\"}"))
                .andExpect(status().isOk())
                .andExpect(content().contentType("video/mp4"))
                .andReturn().getResponse().getContentAsByteArray();
        assertThat(new String(body)).isEqualTo("FAKE-MP4-BYTES");
        assertThat(leftoverFolders()).isEqualTo(before);
    }

    @Test
    void rejectsLinksThatAreNotYouTubeAndExplainsFailures() throws Exception {
        String therapist = login(User.Role.THERAPIST);
        mvc.perform(post("/api/therapist/reference-videos/youtube").header("Authorization", "Bearer " + therapist)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://vimeo.com/123456\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/therapist/reference-videos/youtube").header("Authorization", "Bearer " + therapist)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void patientsCannotImportVideos() throws Exception {
        String patient = login(User.Role.PATIENT);
        mvc.perform(post("/api/therapist/reference-videos/youtube").header("Authorization", "Bearer " + patient)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://youtu.be/dQw4w9WgXcQ\"}"))
                .andExpect(status().isForbidden());
    }
}
