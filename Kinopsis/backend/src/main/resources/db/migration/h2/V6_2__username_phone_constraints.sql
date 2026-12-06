-- H2 equivalent of mysql/V6_2 (keep in sync).

ALTER TABLE users ALTER COLUMN username SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT uq_users_username UNIQUE (username);
ALTER TABLE users ADD CONSTRAINT chk_users_username_lower CHECK (username = LOWER(username));
ALTER TABLE users ADD CONSTRAINT uq_users_phone UNIQUE (phone);
