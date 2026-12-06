package com.physio.assistant;

import java.util.Locale;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicInteger;

/** Unique, valid usernames and phone numbers for test accounts (accounts are shared across test classes). */
final class TestUsers {
    private TestUsers() {}

    private static final AtomicInteger SEQ = new AtomicInteger(ThreadLocalRandom.current().nextInt(100_000, 400_000));

    /** A valid, unique Lebanese mobile number in E.164 form. */
    static String phone() {
        return "+96171" + String.format("%06d", SEQ.incrementAndGet() % 1_000_000);
    }

    /** A valid username derived from a (unique) test email address. */
    static String usernameFor(String email) {
        String local = email.substring(0, email.indexOf('@')).toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9.-]", "");
        return local.length() > 50 ? local.substring(local.length() - 50).replaceAll("^[.-]+", "") : local;
    }
}
