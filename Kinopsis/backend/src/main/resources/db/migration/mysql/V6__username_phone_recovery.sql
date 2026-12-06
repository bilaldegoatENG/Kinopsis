-- Username sign-in, phone required / email optional, password recovery codes.
-- Keep in sync with postgresql/V6 and h2/V6. See postgresql/V6 for the three-step plan.

ALTER TABLE users
    ADD COLUMN username VARCHAR(50) NULL,
    ADD COLUMN password_changed_at DATETIME(3) NULL,
    ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    MODIFY email VARCHAR(255) NULL;

CREATE TABLE password_reset_codes (
    id                  BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id             BIGINT NOT NULL,
    channel             VARCHAR(10) NOT NULL,
    code_hash           VARCHAR(64) NOT NULL,
    attempts            INT NOT NULL DEFAULT 0,
    expires_at          DATETIME NOT NULL,
    verified_at         DATETIME NULL,
    reset_token_hash    VARCHAR(64) NULL UNIQUE,
    reset_expires_at    DATETIME NULL,
    consumed_at         DATETIME NULL,
    request_ip          VARCHAR(64) NULL,
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_reset_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT chk_reset_channel CHECK (channel IN ('SMS', 'EMAIL')),
    INDEX idx_reset_codes_user (user_id, created_at)
) ENGINE=InnoDB;
