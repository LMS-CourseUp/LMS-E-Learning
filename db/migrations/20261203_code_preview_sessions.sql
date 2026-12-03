CREATE TABLE code_preview_sessions (
  id CHAR(36) NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  document LONGTEXT NOT NULL,
  status ENUM('active', 'stopped') NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_code_preview_owner_status_expiry (owner_user_id, status, expires_at),
  KEY idx_code_preview_owner_created (owner_user_id, created_at),
  KEY idx_code_preview_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
