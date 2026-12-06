package com.physio.assistant.service;

import com.physio.assistant.entity.User;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

/**
 * Emails a new user their sign-in details (username and temporary password) when an administrator
 * or physiotherapist creates their account.
 *
 * Sending is optional: it only happens when SMTP is configured (MAIL_HOST etc., see
 * docs/DEPLOYMENT.md). Without it, or if sending fails, the account is still created and the
 * caller is told the email was not sent, so staff can pass the details on themselves.
 */
@Service
public class AccountEmailService {

    private static final Logger log = LoggerFactory.getLogger(AccountEmailService.class);

    private final ObjectProvider<JavaMailSender> mailSender;
    private final String from;
    private final String signInUrl;

    public AccountEmailService(ObjectProvider<JavaMailSender> mailSender,
                               @Value("${app.mail.from:}") String from,
                               @Value("${app.public-url:http://localhost:5173}") String publicUrl) {
        this.mailSender = mailSender;
        this.from = from;
        this.signInUrl = publicUrl.replaceAll("/+$", "") + "/login";
    }

    /** Whether SMTP is configured, i.e. whether emails can be sent at all. */
    public boolean isAvailable() {
        return mailSender.getIfAvailable() != null;
    }

    /** @return true if the email was handed to the mail server (false: no address, no SMTP, or failure) */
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
}
