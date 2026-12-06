package com.physio.assistant.sms;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import java.nio.charset.StandardCharsets;
import java.util.Base64;

/**
 * Twilio Programmable Messaging over its REST API (no SDK dependency).
 * Credentials come only from the environment (TWILIO_*), never from code.
 */
class TwilioSmsSender implements SmsSender {

    private static final Logger log = LoggerFactory.getLogger(TwilioSmsSender.class);

    private final String accountSid;
    private final String fromNumber;
    private final String messagingServiceSid;
    private final RestClient http;

    TwilioSmsSender(String accountSid, String authToken, String fromNumber, String messagingServiceSid) {
        if (isBlank(accountSid) || isBlank(authToken) || (isBlank(fromNumber) && isBlank(messagingServiceSid))) {
            throw new IllegalStateException("SMS_PROVIDER=twilio needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and "
                    + "TWILIO_FROM_NUMBER or TWILIO_MESSAGING_SERVICE_SID.");
        }
        this.accountSid = accountSid.trim();
        this.fromNumber = isBlank(fromNumber) ? null : fromNumber.trim();
        this.messagingServiceSid = isBlank(messagingServiceSid) ? null : messagingServiceSid.trim();
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(5_000);
        factory.setReadTimeout(10_000);
        String basic = Base64.getEncoder().encodeToString((this.accountSid + ":" + authToken.trim()).getBytes(StandardCharsets.UTF_8));
        this.http = RestClient.builder()
                .requestFactory(factory)
                .baseUrl("https://api.twilio.com/2010-04-01")
                .defaultHeader("Authorization", "Basic " + basic)
                .build();
        log.info("SMS provider: Twilio (account {}…).", this.accountSid.substring(0, Math.min(6, this.accountSid.length())));
    }

    @Override
    public boolean isAvailable() {
        return true;
    }

    @Override
    public void send(String toE164, String text) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("To", toE164);
        form.add("Body", text);
        if (messagingServiceSid != null) form.add("MessagingServiceSid", messagingServiceSid);
        else form.add("From", fromNumber);
        try {
            http.post().uri("/Accounts/{sid}/Messages.json", accountSid)
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form)
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException e) {
            // Twilio explains the refusal in the body (e.g. unverified number, invalid "To").
            throw new SmsDeliveryException("Twilio refused the message: HTTP " + e.getStatusCode().value()
                    + " " + truncate(e.getResponseBodyAsString()), e);
        } catch (RestClientException e) {
            throw new SmsDeliveryException("Twilio could not be reached: " + e.getMessage(), e);
        }
    }

    private static boolean isBlank(String v) {
        return v == null || v.isBlank();
    }

    private static String truncate(String v) {
        return v == null ? "" : v.length() > 300 ? v.substring(0, 300) : v;
    }
}
