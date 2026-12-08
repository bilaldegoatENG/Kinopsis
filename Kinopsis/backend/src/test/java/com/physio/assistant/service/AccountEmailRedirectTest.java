package com.physio.assistant.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mail.javamail.JavaMailSender;

import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * Apps Script answers a POST with 302 to a temporary address that holds {"ok":true}. The backend
 * must follow it, or an email that was sent is reported as failed (which cancelled recovery codes).
 */
class AccountEmailRedirectTest {

    private HttpServer server;
    private final List<String> calls = new CopyOnWriteArrayList<>();

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/macros/s/abc/exec", ex -> {
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            calls.add(ex.getRequestMethod() + " exec " + body);
            ex.getResponseHeaders().add("Location", "/macros/echo?user_content_key=k1");
            ex.sendResponseHeaders(302, -1);
            ex.close();
        });
        server.createContext("/macros/echo", ex -> {
            calls.add(ex.getRequestMethod() + " echo");
            byte[] out = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @SuppressWarnings("unchecked")
    private AccountEmailService service() {
        return new AccountEmailService(mock(ObjectProvider.class), new ObjectMapper(), "", "", "", "", "", "http://localhost");
    }

    @Test
    void followsTheAppsScriptRedirectAfterAPost() throws Exception {
        URI exec = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/macros/s/abc/exec");
        String reply = service().postJson(exec, Map.of("to", "p@test.local", "subject", "s", "text", "t"));

        assertThat(new ObjectMapper().readTree(reply).path("ok").asBoolean()).isTrue();
        assertThat(calls).hasSize(2);
        assertThat(calls.get(0)).startsWith("POST exec ").contains("\"to\":\"p@test.local\"");
        assertThat(calls.get(1)).isEqualTo("GET echo"); // the token is never sent to the redirect target
    }

    @Test
    void returnsTheBodyWhenThereIsNoRedirect() {
        server.removeContext("/macros/s/abc/exec");
        server.createContext("/macros/s/abc/exec", ex -> {
            byte[] out = "{\"ok\":false,\"error\":\"unauthorized\"}".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        URI exec = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/macros/s/abc/exec");
        assertThat(service().postJson(exec, Map.of("to", "x"))).contains("unauthorized");
    }
}
