package com.physio.assistant.sms;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

import java.util.Locale;

/**
 * Chooses the SMS provider from SMS_PROVIDER:
 *
 *   none    (default) SMS is not available; password recovery offers email only.
 *   log     Development only: the message (including any code) is written to the server log
 *           instead of being sent. Refused when the production "postgres" profile is active,
 *           so codes can never end up in production logs.
 *   twilio  Twilio Programmable Messaging. Needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and either
 *           TWILIO_FROM_NUMBER or TWILIO_MESSAGING_SERVICE_SID. Startup fails if any is missing,
 *           rather than silently pretending to send.
 *
 * To add another provider, implement SmsSender and add a case here.
 */
@Configuration
public class SmsConfig {

    private static final Logger log = LoggerFactory.getLogger(SmsConfig.class);

    @Bean
    public SmsSender smsSender(Environment env,
                               @Value("${app.sms.provider:none}") String provider,
                               @Value("${app.sms.twilio.account-sid:}") String accountSid,
                               @Value("${app.sms.twilio.auth-token:}") String authToken,
                               @Value("${app.sms.twilio.from-number:}") String fromNumber,
                               @Value("${app.sms.twilio.messaging-service-sid:}") String messagingServiceSid) {
        switch (provider.trim().toLowerCase(Locale.ROOT)) {
            case "", "none":
                log.info("SMS is not configured (SMS_PROVIDER=none): password recovery codes can only be sent by email.");
                return new DisabledSmsSender();
            case "log":
                if (env.acceptsProfiles(Profiles.of("postgres"))) {
                    throw new IllegalStateException("SMS_PROVIDER=log writes codes to the log and is not allowed in production. "
                            + "Configure SMS_PROVIDER=twilio or set SMS_PROVIDER=none.");
                }
                log.warn("SMS_PROVIDER=log: text messages are written to this log instead of being sent (development only).");
                return new LoggingSmsSender();
            case "twilio":
                return new TwilioSmsSender(accountSid, authToken, fromNumber, messagingServiceSid);
            default:
                throw new IllegalStateException("Unknown SMS_PROVIDER '" + provider + "'. Use none, log or twilio.");
        }
    }

    static final class DisabledSmsSender implements SmsSender {
        @Override public boolean isAvailable() { return false; }
        @Override public void send(String toE164, String text) {
            throw new SmsDeliveryException("SMS is not configured", null);
        }
    }

    static final class LoggingSmsSender implements SmsSender {
        private static final Logger smsLog = LoggerFactory.getLogger("sms.development");
        @Override public boolean isAvailable() { return true; }
        @Override public void send(String toE164, String text) {
            smsLog.info("[DEV SMS, not sent] to {}: {}", toE164, text);
        }
    }
}
