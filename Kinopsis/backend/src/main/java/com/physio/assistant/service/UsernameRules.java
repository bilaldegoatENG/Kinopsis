package com.physio.assistant.service;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * How usernames look and how they are suggested from a person's name. Pure functions (no Spring,
 * no database), shared by the services and the V6_1 backfill migration so both produce the same
 * names.
 *
 * A username is 3-50 characters of lowercase letters, digits, dots, hyphens and underscores,
 * starting and ending with a letter or digit, with no two separators in a row:
 * "minna.zeidan", "minna.zeidan2".
 */
public final class UsernameRules {

    public static final int MIN_LENGTH = 3;
    public static final int MAX_LENGTH = 50;
    /** Room left for a numeric suffix when a suggested name is already taken. */
    private static final int MAX_BASE_LENGTH = MAX_LENGTH - 6;
    private static final String FALLBACK = "user";

    private static final Pattern VALID = Pattern.compile("^[a-z0-9](?:[a-z0-9]|[._-](?=[a-z0-9]))*$");
    private static final Pattern MARKS = Pattern.compile("\\p{M}+");
    private static final Pattern NOT_ALNUM = Pattern.compile("[^a-z0-9]");
    private static final Pattern WORD_SPLIT = Pattern.compile("[\\s\\-_.]+");

    public static final String RULE_MESSAGE =
            "Usernames are 3-50 characters: lowercase letters, numbers, and . - _ between them";

    private UsernameRules() {}

    /** Trimmed and lowercased; null stays null. Does not validate. */
    public static String normalize(String username) {
        return username == null ? null : username.trim().toLowerCase(Locale.ROOT);
    }

    /** True for an already-normalised username that follows the rules above. */
    public static boolean isValid(String normalized) {
        return normalized != null && normalized.length() >= MIN_LENGTH && normalized.length() <= MAX_LENGTH
                && VALID.matcher(normalized).matches();
    }

    /**
     * The preferred username for a name: "Minna Zeidan" -> "minna.zeidan", "Zoë Ann O'Neil" ->
     * "zoe.ann.oneil". Accents are removed; characters outside a-z/0-9 are dropped. A name with no
     * usable characters (for example one written only in Arabic script) gives "user", which the
     * administrator can edit before creating the account.
     */
    public static String baseFor(String firstName, String lastName) {
        List<String> parts = new ArrayList<>();
        for (String name : new String[] {firstName, lastName}) {
            if (name == null) continue;
            String ascii = MARKS.matcher(Normalizer.normalize(name, Normalizer.Form.NFD)).replaceAll("")
                    .toLowerCase(Locale.ROOT);
            for (String word : WORD_SPLIT.split(ascii.trim())) {
                String clean = NOT_ALNUM.matcher(word).replaceAll("");
                if (!clean.isEmpty()) parts.add(clean);
            }
        }
        String base = String.join(".", parts);
        if (base.length() > MAX_BASE_LENGTH) base = base.substring(0, MAX_BASE_LENGTH).replaceAll("[._-]+$", "");
        if (base.length() < MIN_LENGTH) base = base.isEmpty() ? FALLBACK : base + "." + FALLBACK;
        return base;
    }

    /**
     * The first free name in base, base2, base3, ... given the usernames already in use that
     * start with base (any case). The sequence skips "base1", matching how people number duplicates.
     */
    public static String firstAvailable(String base, Collection<String> takenWithPrefix) {
        java.util.Set<String> taken = new java.util.HashSet<>();
        for (String t : takenWithPrefix) if (t != null) taken.add(t.toLowerCase(Locale.ROOT));
        if (!taken.contains(base)) return base;
        for (int n = 2; ; n++) {
            String candidate = base + n;
            if (!taken.contains(candidate)) return candidate;
        }
    }
}
