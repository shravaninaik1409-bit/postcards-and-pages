-- ============================================================================
-- Postcards & Pages — MySQL / MariaDB Schema
-- Target database: postcards_pages (pre-created in XAMPP / phpMyAdmin)
-- Engine: InnoDB | Charset: utf8mb4 | Collation: utf8mb4_unicode_ci
-- ============================================================================

SET NAMES utf8mb4;

-- ----------------------------------------------------------------------------
-- 1. users
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NULL DEFAULT NULL,
  google_sub VARCHAR(255) NULL DEFAULT NULL,
  email_verified TINYINT(1) NOT NULL DEFAULT 0,
  email_verified_at DATETIME NULL DEFAULT NULL,
  verification_token_hash CHAR(64) NULL DEFAULT NULL,
  verification_token_expires_at DATETIME NULL DEFAULT NULL,
  verification_sent_at DATETIME NULL DEFAULT NULL,
  bio TEXT NULL,
  avatar_path VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_google_sub (google_sub),
  KEY idx_users_verification_token_hash (verification_token_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. user_preferences (1:1 with users)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id INT UNSIGNED NOT NULL,
  date_format ENUM('dmy-long', 'mdy-long', 'dmy-slash', 'iso') NOT NULL DEFAULT 'dmy-long',
  default_view ENUM('grid', 'timeline') NOT NULL DEFAULT 'grid',
  memories_per_page TINYINT UNSIGNED NOT NULL DEFAULT 9,
  show_location TINYINT(1) NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_preferences_user
    FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_preferences_per_page
    CHECK (memories_per_page IN (6, 9, 12, 18))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. journeys (albums owned by users; coordinates optional & nullable)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS journeys (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  destination VARCHAR(150) NOT NULL,
  state VARCHAR(100) NULL,
  country VARCHAR(100) NOT NULL,
  start_date DATE NULL,
  end_date DATE NULL,
  description TEXT NULL,
  cover_image_path VARCHAR(255) NULL,
  latitude DECIMAL(9, 6) NULL,
  longitude DECIMAL(9, 6) NULL,
  is_favourite TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_journeys_id_user (id, user_id),
  KEY idx_journeys_user_date (user_id, start_date DESC, created_at DESC),
  KEY idx_journeys_user_fav (user_id, is_favourite),
  KEY idx_journeys_user_geo (user_id, country, state),
  CONSTRAINT fk_journeys_user
    FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_journeys_dates
    CHECK (end_date IS NULL OR (start_date IS NOT NULL AND end_date >= start_date))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 4. memories (scoped to journey + owner via composite FK)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS memories (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  journey_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  memory_date DATE NOT NULL,
  location_name VARCHAR(180) NOT NULL,
  mood VARCHAR(40) NULL,
  short_caption VARCHAR(140) NOT NULL,
  story TEXT NULL,
  latitude DECIMAL(9, 6) NULL,
  longitude DECIMAL(9, 6) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_memories_id_user (id, user_id),
  KEY idx_memories_user_date (user_id, memory_date DESC, id DESC),
  KEY idx_memories_journey_date (journey_id, memory_date ASC, id ASC),
  KEY idx_memories_user_mood (user_id, mood),
  CONSTRAINT fk_memories_journey_user
    FOREIGN KEY (journey_id, user_id) REFERENCES journeys (id, user_id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 5. memory_photos
-- Backend contract: assign display_order = 0 to exactly one photo per memory
-- and select the primary photo using ORDER BY display_order ASC, id ASC.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS memory_photos (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  memory_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  file_path VARCHAR(255) NOT NULL,
  original_name VARCHAR(255) NULL,
  mime_type VARCHAR(50) NOT NULL,
  file_size INT UNSIGNED NULL,
  display_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_photos_memory_order (memory_id, display_order, id),
  KEY idx_photos_user (user_id),
  CONSTRAINT fk_photos_memory_user
    FOREIGN KEY (memory_id, user_id) REFERENCES memories (id, user_id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 6. tags
-- Backend contract: normalize tag names and generate canonical slugs before
-- upserting tags.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tags (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(50) NOT NULL,
  slug VARCHAR(60) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tags_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 7. memory_tags (many-to-many junction between memories and tags)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS memory_tags (
  memory_id INT UNSIGNED NOT NULL,
  tag_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (memory_id, tag_id),
  KEY idx_memory_tags_tag (tag_id, memory_id),
  CONSTRAINT fk_memory_tags_memory
    FOREIGN KEY (memory_id) REFERENCES memories (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_memory_tags_tag
    FOREIGN KEY (tag_id) REFERENCES tags (id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 8. favourites (starred individual memories, independent from journeys.is_favourite)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS favourites (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT UNSIGNED NOT NULL,
  memory_id INT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_fav_user_memory (user_id, memory_id),
  KEY idx_fav_user_created (user_id, created_at DESC),
  CONSTRAINT fk_favourites_memory_user
    FOREIGN KEY (memory_id, user_id) REFERENCES memories (id, user_id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 9. sessions (persistent express-session storage via express-mysql-session)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
  session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  expires INT UNSIGNED NOT NULL,
  data MEDIUMTEXT COLLATE utf8mb4_bin,
  PRIMARY KEY (session_id),
  KEY idx_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
