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
 * Emails a new user their sign-in details (email and temporary password) when an administrator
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

    /** @return true if the email was handed to the mail server */
    public boolean sendWelcome(User user, String temporaryPassword) {
        JavaMailSender sender = mailSender.getIfAvailable();
        if (sender == null) {
            log.info("Welcome email for {} not sent: mail is not configured.", user.getEmail());
            return false;
        }
        SimpleMailMessage message = new SimpleMailMessage();
        if (!from.isBlank()) message.setFrom(from);
        message.setTo(user.getEmail());
        message.setSubject("Your Kinopsis account");
        message.setText(String.join("\n",
                "Hello " + user.getFirstName() + ",",
                "",
                "Your Kinopsis account has been created.",
                "",
                "Sign in at: " + signInUrl,
                "Email: " + user.getEmail(),
                "Temporary password: " + temporaryPassword,
                "",
                "Please change your password after signing in (Profile > Change password).",
                "If you did not expect this email, contact your clinic.",
                "",
                "Kinopsis"));
        try {
            sender.send(message);
            return true;
        } catch (RuntimeException e) {
            log.warn("Welcome email for {} could not be sent: {}", user.getEmail(), e.getMessage());
            return false;
        }
    }
}
