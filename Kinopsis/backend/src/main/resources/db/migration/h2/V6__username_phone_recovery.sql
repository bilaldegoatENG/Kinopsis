-- H2 equivalent of mysql/V6 (keep in sync). See postgresql/V6 for the three-step plan.

ALTER TABLE users ADD COLUMN username VARCHAR(50) NULL;
ALTER TABLE users ADD COLUMN password_changed_at TIMESTAMP NULL;
ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ALTER COLUMN email SET NULL;

CREATE TABLE password_reset_codes (
    id                  BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id             BIGINT NOT NULL,
    channel             VARCHAR(10) NOT NULL,
    code_hash           VARCHAR(64) NOT NULL,
    attempts            INT NOT NULL DEFAULT 0,
    expires_at          TIMESTAMP NOT NULL,
    verified_at         TIMESTAMP NULL,
    reset_token_hash    VARCHAR(64) NULL UNIQUE,
    reset_expires_at    TIMESTAMP NULL,
    consumed_at         TIMESTAMP NULL,
    request_ip          VARCHAR(64) NULL,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_reset_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT chk_reset_channel CHECK (channel IN ('SMS', 'EMAIL'))
);
CREATE INDEX idx_reset_codes_user ON password_reset_codes (user_id, created_at);
