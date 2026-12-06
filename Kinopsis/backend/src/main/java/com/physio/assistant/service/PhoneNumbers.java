package com.physio.assistant.service;

import com.google.i18n.phonenumbers.NumberParseException;
import com.google.i18n.phonenumbers.PhoneNumberUtil;
import com.google.i18n.phonenumbers.Phonenumber.PhoneNumber;

import java.util.Locale;

/**
 * Phone numbers are stored in E.164 form ("+96171123456"). Input may be typed the local way
 * ("71 123 456", "03-123456") and is read in the clinic's default region (PHONE_DEFAULT_REGION,
 * Lebanon unless configured), or in international form with a leading + or 00.
 *
 * Validation uses libphonenumber's per-country numbering plans, so a number with the wrong
 * length or an unassigned prefix is rejected rather than stored.
 */
public final class PhoneNumbers {

    public static final String INVALID_MESSAGE = "Enter a valid phone number, for example +961 71 123 456";
    private static final PhoneNumberUtil UTIL = PhoneNumberUtil.getInstance();

    private PhoneNumbers() {}

    /** E.164 form of a valid number, or null if the input is blank, unparseable or not a valid number. */
    public static String toE164(String raw, String defaultRegion) {
        if (raw == null || raw.isBlank()) return null;
        String input = raw.trim();
        if (input.startsWith("00")) input = "+" + input.substring(2);
        try {
            PhoneNumber number = UTIL.parse(input, defaultRegion == null ? "LB" : defaultRegion.toUpperCase(Locale.ROOT));
            if (!UTIL.isValidNumber(number)) return null;
            return UTIL.format(number, PhoneNumberUtil.PhoneNumberFormat.E164);
        } catch (NumberParseException e) {
            return null;
        }
    }

    /** True when the stored value is already a valid E.164 number (older records may not be). */
    public static boolean isE164(String stored) {
        return stored != null && stored.startsWith("+") && stored.equals(toE164(stored, "LB"));
    }
}
