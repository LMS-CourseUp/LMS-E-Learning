ALTER TABLE users
  ADD COLUMN google_subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD UNIQUE KEY uq_users_google_subject (google_subject),
  ADD COLUMN gender VARCHAR(20) NULL,
  ADD COLUMN birth_place VARCHAR(150) NULL,
  ADD COLUMN birth_date DATE NULL,
  ADD COLUMN address TEXT NULL,
  ADD COLUMN phone VARCHAR(30) NULL;

CREATE TABLE auth_password_reset_challenges (
  user_id BIGINT UNSIGNED NOT NULL,
  otp_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  otp_expires_at DATETIME NOT NULL,
  failed_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  resend_available_at DATETIME NOT NULL,
  PRIMARY KEY (user_id),
  KEY idx_auth_password_reset_expiry (otp_expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
