package com.physio.assistant.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.physio.assistant.entity.User;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import java.net.URI;
import java.util.Map;

/**
 * Emails a new user their sign-in details (username and temporary password) when an administrator
 * or physiotherapist creates their account.
 *
 * Delivery prefers Google Apps Script when configured, then Resend HTTPS API, then SMTP.
 * Without a configured provider, or if sending fails, account actions still complete and the
 * caller is told the email was not sent.
 */
@Service
public class AccountEmailService {

    private static final Logger log = LoggerFactory.getLogger(AccountEmailService.class);
    private static final String RESEND_API_URL = "https://api.resend.com";

    private final ObjectProvider<JavaMailSender> mailSender;
    private final ObjectMapper json;
    private final String googleAppsScriptUrl;
    private final String googleAppsScriptToken;
    private final RestClient googleAppsScriptClient;
    private final String resendApiKey;
    private final String resendFrom;
    private final RestClient resendClient;
    private final String from;
    private final String signInUrl;

    public AccountEmailService(ObjectProvider<JavaMailSender> mailSender,
                               ObjectMapper json,
                               @Value("${app.mail.google-apps-script-url:}") String googleAppsScriptUrl,
                               @Value("${app.mail.google-apps-script-token:}") String googleAppsScriptToken,
                               @Value("${app.mail.resend-api-key:}") String resendApiKey,
                               @Value("${app.mail.resend-from:}") String resendFrom,
                               @Value("${app.mail.from:}") String from,
                               @Value("${app.public-url:http://localhost:5173}") String publicUrl) {
        this.mailSender = mailSender;
        this.json = json;
        this.googleAppsScriptUrl = googleAppsScriptUrl == null ? "" : googleAppsScriptUrl.trim();
        this.googleAppsScriptToken = googleAppsScriptToken == null ? "" : googleAppsScriptToken.trim();
        SimpleClientHttpRequestFactory googleRequestFactory = new SimpleClientHttpRequestFactory();
        googleRequestFactory.setConnectTimeout(5_000);
        googleRequestFactory.setReadTimeout(20_000);
        // Apps Script ContentService redirects its response to a temporary googleusercontent URL;
        // postJson follows that redirect itself (HttpURLConnection does not for POST).
        googleRequestFactory.setOutputStreaming(false);
        this.googleAppsScriptClient = RestClient.builder().requestFactory(googleRequestFactory).build();
        this.resendApiKey = resendApiKey == null ? "" : resendApiKey.trim();
        this.resendFrom = resendFrom == null ? "" : resendFrom.trim();
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(5_000);
        requestFactory.setReadTimeout(15_000);
        this.resendClient = RestClient.builder()
                .baseUrl(RESEND_API_URL)
                .defaultHeader("Authorization", "Bearer " + this.resendApiKey)
                .requestFactory(requestFactory)
                .build();
        this.from = from;
        this.signInUrl = publicUrl.replaceAll("/+$", "") + "/login";
    }

    /** Whether an HTTPS API or SMTP provider is configured. */
    public boolean isAvailable() {
        if (hasGoogleAppsScriptSettings()) {
            return !googleAppsScriptUrl.isBlank() && !googleAppsScriptToken.isBlank()
                    && isValidGoogleAppsScriptUrl(googleAppsScriptUrl);
        }
        if (!resendApiKey.isBlank()) return !resendFrom.isBlank();
        return mailSender.getIfAvailable() != null;
    }

    /** @return true if the email provider accepted the message, false for no address or delivery failure */
    public boolean sendWelcome(User user, String temporaryPassword) {
        if (user.getEmail() == null) return false;
        return send(user.getEmail(), "Your Kinopsis account", String.join("\n",
                "Hello " + user.getFirstName() + ",",
                "",
                "Your Kinopsis account has been created.",
                "",
                "Sign in at: " + signInUrl,
                "Username: " + user.getUsername(),
                "Temporary password: " + temporaryPassword,
                "",
                "You will be asked to choose your own password when you first sign in.",
                "If you did not expect this email, contact your clinic.",
                "",
                "Kinopsis"), "Welcome email for user #" + user.getId());
    }

    /** Temporary password set by an administrator. @return true if handed to the mail server */
    public boolean sendPasswordReset(User user, String temporaryPassword, boolean mustChange) {
        if (user.getEmail() == null) return false;
        return send(user.getEmail(), "Your Kinopsis password was reset", String.join("\n",
                "Hello " + user.getFirstName() + ",",
                "",
                "An administrator at your clinic has reset your Kinopsis password.",
                "",
                "Sign in at: " + signInUrl,
                "Username: " + user.getUsername(),
                "Temporary password: " + temporaryPassword,
                "",
                mustChange ? "You will be asked to choose your own password when you sign in."
                        : "You can change it at any time in your profile.",
                "Your old password no longer works. If you did not expect this email, contact your clinic.",
                "",
                "Kinopsis"), "Password reset email for user #" + user.getId());
    }

    /** One-time password recovery code. @return true if handed to the mail server */
    public boolean sendRecoveryCode(User user, String code, int validMinutes) {
        if (user.getEmail() == null) return false;
        return send(user.getEmail(), "Your Kinopsis verification code", String.join("\n",
                "Hello " + user.getFirstName() + ",",
                "",
                "Your Kinopsis verification code is: " + code,
                "",
                "It expires in " + validMinutes + " minutes and can be used once.",
                "If you did not ask to reset your password, ignore this email: your password has not changed.",
                "Never share this code. Kinopsis staff will never ask you for it.",
                "",
                "Kinopsis"), "Recovery code email for user #" + user.getId());
    }

    private boolean send(String to, String subject, String text, String what) {
        if (hasGoogleAppsScriptSettings()) {
            return sendWithGoogleAppsScript(to, subject, text, what);
        }
        if (!resendApiKey.isBlank()) {
            return sendWithResend(to, subject, text, what);
        }

        JavaMailSender sender = mailSender.getIfAvailable();
        if (sender == null) {
            log.info("{} not sent: mail is not configured.", what);
            return false;
        }
        SimpleMailMessage message = new SimpleMailMessage();
        if (!from.isBlank()) message.setFrom(from);
        message.setTo(to);
        message.setSubject(subject);
        message.setText(text);
        try {
            sender.send(message);
            return true;
        } catch (RuntimeException e) {
            // Logged by user ID only: no email addresses or codes in the log.
            log.warn("{} could not be sent: {}", what, e.getMessage());
            return false;
        }
    }

    private boolean sendWithResend(String to, String subject, String text, String what) {
        if (resendFrom.isBlank()) {
            log.warn("{} not sent: RESEND_FROM must be set to a verified Resend sender address.", what);
            return false;
        }
        try {
            resendClient.post()
                    .uri("/emails")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(Map.of("from", resendFrom, "to", to, "subject", subject, "text", text))
                    .retrieve()
                    .toBodilessEntity();
            return true;
        } catch (RestClientResponseException e) {
            // Do not log the response body: provider errors can contain message/address details.
            log.warn("{} could not be sent through Resend (HTTP {}).", what, e.getStatusCode().value());
            return false;
        } catch (RestClientException e) {
            // Keep provider credentials, recipient addresses and recovery codes out of logs.
            log.warn("{} could not be sent through Resend: {}.", what, e.getClass().getSimpleName());
            return false;
        }
    }

    private boolean sendWithGoogleAppsScript(String to, String subject, String text, String what) {
        if (googleAppsScriptUrl.isBlank() || googleAppsScriptToken.isBlank()
                || !isValidGoogleAppsScriptUrl(googleAppsScriptUrl)) {
            log.warn("{} not sent: GOOGLE_APPS_SCRIPT_URL and GOOGLE_APPS_SCRIPT_TOKEN must be configured.", what);
            return false;
        }
        try {
            String responseBody = postJson(URI.create(googleAppsScriptUrl), Map.of("token", googleAppsScriptToken, "to", to,
                    "subject", subject, "text", text));
            JsonNode response = responseBody == null ? null : json.readTree(responseBody);
            if (response != null && response.path("ok").asBoolean(false)) return true;
            String error = response == null ? "empty_response" : response.path("error").asText("send_failed");
            log.warn("{} could not be sent through Google Apps Script ({}).", what, error);
            return false;
        } catch (RestClientException e) {
            log.warn("{} could not reach Google Apps Script: {}.", what, e.getClass().getSimpleName());
            return false;
        } catch (JsonProcessingException e) {
            log.warn("{} received an invalid response from Google Apps Script.", what);
            return false;
        }
    }

    /**
     * POSTs JSON and returns the response body. Apps Script runs doPost (and sends the email) and then
     * answers 302 with the result at a temporary script.googleusercontent.com address. Spring's
     * HttpURLConnection client never follows redirects for POST, so without this step the backend saw
     * the redirect page instead of {"ok":true} and treated an email that was sent as failed.
     * The redirect is fetched with a plain GET (no token) and must keep the same scheme.
     */
    String postJson(URI uri, Map<String, ?> body) {
        ResponseEntity<String> first = googleAppsScriptClient.post()
                .uri(uri)
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .toEntity(String.class);
        URI location = first.getHeaders().getLocation();
        if (!first.getStatusCode().is3xxRedirection() || location == null) return first.getBody();
        URI next = uri.resolve(location);
        if (!uri.getScheme().equalsIgnoreCase(next.getScheme())) {
            throw new RestClientException("Refusing to follow a redirect to another scheme.");
        }
        return googleAppsScriptClient.get().uri(next).retrieve().body(String.class);
    }

    private boolean hasGoogleAppsScriptSettings() {
        return !googleAppsScriptUrl.isBlank() || !googleAppsScriptToken.isBlank();
    }

    private static boolean isValidGoogleAppsScriptUrl(String value) {
        try {
            URI uri = URI.create(value);
            return "https".equalsIgnoreCase(uri.getScheme())
                    && "script.google.com".equalsIgnoreCase(uri.getHost())
                    && uri.getPath() != null && uri.getPath().endsWith("/exec");
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
