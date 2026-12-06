-- Step 3 of 3 (after the V6_1 backfill). Keep in sync with postgresql/V6_2 and h2/V6_2.

ALTER TABLE users
    MODIFY username VARCHAR(50) NOT NULL,
    ADD CONSTRAINT uq_users_username UNIQUE (username),
    ADD CONSTRAINT chk_users_username_lower CHECK (username = LOWER(username)),
    ADD CONSTRAINT uq_users_phone UNIQUE (phone);
