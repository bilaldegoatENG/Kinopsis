package com.physio.assistant.sms;

/**
 * Sends text messages. The implementation is chosen with SMS_PROVIDER (see SmsConfig):
 * "none" (default, SMS unavailable), "log" (local development: writes the message to the server
 * log, refused in production) or "twilio".
 */
public interface SmsSender {

    /** Whether this server can send SMS at all. When false, the SMS option is not offered. */
    boolean isAvailable();

    /**
     * @param toE164 destination in E.164 form, e.g. +96171123456
     * @throws SmsDeliveryException when the provider refused or could not be reached
     */
    void send(String toE164, String text);

    class SmsDeliveryException extends RuntimeException {
        public SmsDeliveryException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
