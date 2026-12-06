-- Step 3 of 3 (after the V6_1 backfill): database-level guarantees. The application checks
-- availability first for friendly messages, but these constraints are what make concurrent
-- account creation safe. Keep in sync with mysql/V6_2 and h2/V6_2.

ALTER TABLE users ALTER COLUMN username SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT uq_users_username UNIQUE (username);
-- Usernames are stored lowercase so uniqueness is effectively case-insensitive.
ALTER TABLE users ADD CONSTRAINT chk_users_username_lower CHECK (username = LOWER(username));
-- NULL phones (accounts created before phone numbers were required) do not conflict.
ALTER TABLE users ADD CONSTRAINT uq_users_phone UNIQUE (phone);
