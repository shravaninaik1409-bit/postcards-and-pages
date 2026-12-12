-- ============================================================================
-- Migration 002: Persistent Express Sessions Table (MySQL / MariaDB)
-- Compatible with express-mysql-session v3+
-- Target Engine: InnoDB | Charset: utf8mb4 | Collation: utf8mb4_bin
-- Safe to run on both local XAMPP MariaDB/MySQL and managed production MySQL.
-- ============================================================================

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS sessions (
  session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  expires INT UNSIGNED NOT NULL,
  data MEDIUMTEXT COLLATE utf8mb4_bin,
  PRIMARY KEY (session_id),
  KEY idx_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
