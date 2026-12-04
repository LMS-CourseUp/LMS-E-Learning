ALTER TABLE users
  MODIFY COLUMN role VARCHAR(32) NOT NULL DEFAULT 'student';

UPDATE users
SET role = 'developer_admin'
WHERE role = 'admin';
