package com.physio.assistant.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;

import java.util.Properties;

/**
 * SMTP fallback for account emails. Created only when MAIL_HOST is set (environment or backend/.env);
 * Resend HTTPS API delivery is handled by AccountEmailService when RESEND_API_KEY is configured.
 *
 * Gmail example: MAIL_HOST=smtp.gmail.com, MAIL_PORT=587, MAIL_USERNAME=you@gmail.com,
 * MAIL_PASSWORD=<an App Password>, MAIL_FROM=you@gmail.com.
 */
@Configuration
@ConditionalOnExpression("!'${app.mail.host:}'.isBlank()")
public class MailConfig {

    @Bean
    public JavaMailSender javaMailSender(@Value("${app.mail.host}") String host,
                                         @Value("${app.mail.port:587}") int port,
                                         @Value("${app.mail.username:}") String username,
                                         @Value("${app.mail.password:}") String password,
                                         @Value("${app.mail.starttls:true}") boolean starttls) {
        JavaMailSenderImpl sender = new JavaMailSenderImpl();
        sender.setHost(host);
        sender.setPort(port);
        if (!username.isBlank()) sender.setUsername(username);
        if (!password.isBlank()) sender.setPassword(password);
        Properties props = sender.getJavaMailProperties();
        props.put("mail.transport.protocol", "smtp");
        props.put("mail.smtp.auth", String.valueOf(!username.isBlank()));
        props.put("mail.smtp.starttls.enable", String.valueOf(starttls));
        props.put("mail.smtp.connectiontimeout", "10000");
        props.put("mail.smtp.timeout", "10000");
        props.put("mail.smtp.writetimeout", "10000");
        return sender;
    }
}
