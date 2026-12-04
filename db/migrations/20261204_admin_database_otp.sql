CREATE TABLE IF NOT EXISTS admin_database_access (
  admin_user_id BIGINT UNSIGNED NOT NULL,
  otp_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  otp_expires_at DATETIME DEFAULT NULL,
  failed_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  resend_available_at DATETIME DEFAULT NULL,
  access_expires_at DATETIME DEFAULT NULL,
  PRIMARY KEY (admin_user_id),
  KEY idx_admin_database_access_expiry (access_expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
