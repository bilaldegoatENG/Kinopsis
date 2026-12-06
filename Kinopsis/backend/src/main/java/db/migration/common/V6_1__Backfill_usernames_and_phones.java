package db.migration.common;

import com.physio.assistant.service.PhoneNumbers;
import com.physio.assistant.service.UsernameRules;
import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Step 2 of 3 of the V6 change (runs on PostgreSQL, MySQL and H2 alike; see postgresql/V6).
 *
 * 1. Gives every existing account a username from its name with the same rules the application
 *    uses for new accounts (UsernameRules): minna.zeidan, minna.zeidan2, ...
 * 2. Normalises existing phone numbers to E.164 (default region PHONE_DEFAULT_REGION, else LB).
 *    A number that cannot be read is kept exactly as it was (the admin screens flag it for
 *    correction). Only when two accounts hold the very same number is the later one cleared,
 *    because V6_2 makes phone numbers unique; the cleared value is preserved in the audit log
 *    so nothing is lost.
 */
public class V6_1__Backfill_usernames_and_phones extends BaseJavaMigration {

    private record Row(long id, String firstName, String lastName, String username, String phone) {}

    @Override
    public void migrate(Context context) throws Exception {
        Connection c = context.getConnection();
        String region = System.getenv().getOrDefault("PHONE_DEFAULT_REGION", "LB");

        List<Row> rows = new ArrayList<>();
        try (Statement s = c.createStatement();
             ResultSet rs = s.executeQuery("SELECT id, first_name, last_name, username, phone FROM users ORDER BY id")) {
            while (rs.next()) {
                rows.add(new Row(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5)));
            }
        }

        Set<String> usernames = new HashSet<>();
        for (Row r : rows) if (r.username() != null) usernames.add(r.username().toLowerCase(Locale.ROOT));

        Set<String> phones = new HashSet<>();
        try (PreparedStatement setUsername = c.prepareStatement("UPDATE users SET username = ? WHERE id = ?");
             PreparedStatement setPhone = c.prepareStatement("UPDATE users SET phone = ? WHERE id = ?");
             PreparedStatement audit = c.prepareStatement(
                     "INSERT INTO audit_logs (action, entity_type, entity_id, summary, details, created_at) VALUES (?, ?, ?, ?, ?, ?)")) {
            for (Row r : rows) {
                if (r.username() == null) {
                    String base = UsernameRules.baseFor(r.firstName(), r.lastName());
                    String username = UsernameRules.firstAvailable(base, usernames);
                    usernames.add(username);
                    setUsername.setString(1, username);
                    setUsername.setLong(2, r.id());
                    setUsername.executeUpdate();
                }

                if (r.phone() == null) continue;
                String raw = r.phone().trim();
                String e164 = PhoneNumbers.toE164(raw, region);
                // Unreadable numbers are kept as typed; readable ones are compared in E.164 form,
                // so "71 123 456" and "+961 71 123456" count as the same number.
                String next = raw.isEmpty() ? null : e164 != null ? e164 : raw;
                if (next != null && phones.contains(next)) {
                    // Same number already on an earlier account: clear it here, keep it in the audit trail.
                    next = null;
                    audit.setString(1, "PHONE_CLEARED_BY_MIGRATION");
                    audit.setString(2, "USER");
                    audit.setLong(3, r.id());
                    audit.setString(4, "Phone number removed during the upgrade: it was also used by another account");
                    audit.setString(5, "{\"phone\":\"" + raw.replace("\\", "").replace("\"", "") + "\"}");
                    audit.setTimestamp(6, Timestamp.valueOf(LocalDateTime.now()));
                    audit.executeUpdate();
                }
                if (next != null) phones.add(next);
                if (!java.util.Objects.equals(next, r.phone())) {
                    setPhone.setString(1, next);
                    setPhone.setLong(2, r.id());
                    setPhone.executeUpdate();
                }
            }
        }
    }
}
