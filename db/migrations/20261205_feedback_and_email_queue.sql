CREATE TABLE user_feedback (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  kind ENUM('suggestion', 'criticism', 'bug') NOT NULL,
  title VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  attachments JSON NOT NULL,
  status ENUM('new', 'reviewing', 'resolved') NOT NULL DEFAULT 'new',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_user_feedback_status_created (status, created_at),
  KEY idx_user_feedback_user_created (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE admin_email_jobs (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  subject VARCHAR(160) NOT NULL,
  html LONGTEXT NOT NULL,
  text LONGTEXT NOT NULL,
  status ENUM('queued', 'processing', 'completed') NOT NULL DEFAULT 'queued',
  lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_until DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_admin_email_jobs_creator_created (created_by, created_at),
  KEY idx_admin_email_jobs_lease (status, lease_until)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE admin_email_job_recipients (
  job_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_uuid CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  username VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL,
  status ENUM('pending', 'sending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  last_error VARCHAR(255) NULL,
  sent_at DATETIME(3) NULL,
  PRIMARY KEY (job_id, account_uuid),
  KEY idx_admin_email_recipients_queue (job_id, status),
  CONSTRAINT fk_admin_email_recipients_job
    FOREIGN KEY (job_id) REFERENCES admin_email_jobs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
