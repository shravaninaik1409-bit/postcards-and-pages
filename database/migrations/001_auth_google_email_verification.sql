-- ============================================================================
-- Migration 001: Email Verification & Google OAuth 2.0 Support
-- Target Engine: MariaDB 10.4.32 (InnoDB, utf8mb4_unicode_ci)
--
-- EXPECTED PRE-MIGRATION DATABASE STATE:
--   - Active database : `postcards_pages` (must match your Postcards & Pages DB)
--   - MariaDB version : 10.4.32 (minimum 10.1.4+ required for IF NOT EXISTS DDL)
--   - Existing tables : users, user_preferences, journeys, memories,
--                       memory_photos, tags, memory_tags, favourites
--                       (all InnoDB, utf8mb4_unicode_ci)
--   - Existing `users` columns (8):
--       id, full_name, email, password_hash (NOT NULL), bio, avatar_path,
--       created_at, updated_at
--   - Existing `users` indexes (2):
--       PRIMARY (id), uq_users_email (email)
--
-- MANDATORY STAGED EXECUTION PROTOCOL:
--   WARNING: SQL comments do NOT pause execution. Running or importing this
--   entire file at once (for example, in phpMyAdmin or `mysql < file.sql`)
--   WILL execute Sections 1, 2, and 3 straight through without stopping at any
--   checkpoint comment. Execute each stage separately:
--     * STAGE A: Run SECTION 1 ONLY (read-only preflight queries 1.1 - 1.6).
--                Stop, inspect every result manually, export baselines and
--                password-hash fingerprints, stop the Node.js backend, and take
--                plus verify a full `mysqldump` backup.
--     * STAGE B: Run SECTION 2 ONLY after Stage A checks pass and approval is
--                confirmed (while the Node.js backend remains stopped).
--     * STAGE C: Run SECTION 3 ONLY after Section 2 completes, compare all
--                results against Stage A baselines, and keep the backend
--                stopped until every check passes cleanly.
--
-- CRITICAL SAFETY WARNINGS:
--   1. DO NOT run this script against an unexpected database (such as `test`,
--      `mysql`, `phpmyadmin`, or `NULL`/unselected schema).
--   2. STOP the Node.js backend before running Stage B (Section 2) and keep it
--      stopped until Stage C (Section 3) post-migration verification passes.
--      Otherwise, old registration handlers could create new accounts during
--      migration with `email_verified = 0` and no verification email, or mutate
--      row counts between baseline and verification checks.
--   3. Take and verify a full `mysqldump` backup BEFORE executing Stage B.
--   4. MariaDB DDL (`ALTER TABLE`) statements commit implicitly and cannot be
--      rolled back together as a single transaction. If execution stops partway
--      through, DO NOT blindly rerun the entire script—use Section 4 to inspect
--      and resume safely.
--   5. Apply this migration immediately before deploying the updated backend.
-- ============================================================================

SET NAMES utf8mb4;

-- ============================================================================
-- STAGE A — SECTION 1: Database Identity & Pre-Migration Checks (Read-Only)
-- Execute ONLY Queries 1.1 through 1.6 in Stage A, then STOP.
-- ============================================================================

-- 1.1 Explicit active database identity, version, and timestamp mode check
SELECT
  DATABASE() AS active_database,
  'postcards_pages' AS expected_database,
  CASE
    WHEN DATABASE() IS NULL THEN 'STOP: No active database selected (run USE postcards_pages; first)'
    WHEN DATABASE() <> 'postcards_pages' THEN CONCAT('STOP: Unexpected database `', DATABASE(), '` — DO NOT RUN migration here')
    ELSE 'OK: Expected database selected'
  END AS database_identity_status,
  VERSION() AS mariadb_version,
  CASE
    WHEN VERSION() LIKE '10.4.%' THEN 'OK: MariaDB 10.4.x verified'
    ELSE 'CHECK: Verify MariaDB >= 10.1.4 compatibility before continuing'
  END AS version_status,
  @@explicit_defaults_for_timestamp AS explicit_defaults_for_timestamp;

-- 1.2 Verify all 8 expected tables exist with InnoDB & utf8mb4_unicode_ci
SELECT
  TABLE_NAME,
  ENGINE,
  ROW_FORMAT,
  TABLE_COLLATION
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN (
    'users',
    'user_preferences',
    'journeys',
    'memories',
    'memory_photos',
    'tags',
    'memory_tags',
    'favourites'
  )
ORDER BY TABLE_NAME;

-- 1.3 Verify existing `users` columns (confirming expected 8 columns prior to change)
SELECT
  ORDINAL_POSITION,
  COLUMN_NAME,
  COLUMN_TYPE,
  IS_NULLABLE,
  COLUMN_DEFAULT,
  EXTRA
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'users'
ORDER BY ORDINAL_POSITION;

-- 1.4 Verify existing `users` indexes (expect PRIMARY on `id` and uq_users_email on `email`)
SELECT
  INDEX_NAME,
  NON_UNIQUE,
  SEQ_IN_INDEX,
  COLUMN_NAME
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'users'
ORDER BY INDEX_NAME, SEQ_IN_INDEX;

-- 1.5 Baseline user counts, password-hash aggregate metrics, and child-table row counts
SELECT
  COUNT(*) AS baseline_total_users,
  SUM(CASE WHEN password_hash IS NOT NULL THEN 1 ELSE 0 END) AS baseline_users_with_password,
  SUM(CASE WHEN password_hash LIKE '$2%' THEN 1 ELSE 0 END) AS baseline_bcrypt_hashes,
  COALESCE(SUM(CHAR_LENGTH(password_hash)), 0) AS baseline_password_hash_total_chars,
  SUM(CASE WHEN password_hash IS NULL THEN 1 ELSE 0 END) AS baseline_null_password_count
FROM users;

SELECT
  (SELECT COUNT(*) FROM user_preferences) AS baseline_preferences_count,
  (SELECT COUNT(*) FROM journeys) AS baseline_journeys_count,
  (SELECT COUNT(*) FROM memories) AS baseline_memories_count,
  (SELECT COUNT(*) FROM memory_photos) AS baseline_memory_photos_count,
  (SELECT COUNT(*) FROM tags) AS baseline_tags_count,
  (SELECT COUNT(*) FROM memory_tags) AS baseline_memory_tags_count,
  (SELECT COUNT(*) FROM favourites) AS baseline_favourites_count;

-- 1.6 Export per-user SHA-256 fingerprints of existing non-NULL password hashes
--     (Does NOT export raw password hashes. Save output to compare 1:1 with Query 3.4.)
SELECT
  id AS user_id,
  SHA2(password_hash, 256) AS password_hash_sha256
FROM users
WHERE password_hash IS NOT NULL
ORDER BY id ASC;

-- ============================================================================
-- MANUAL APPROVAL CHECKPOINT BETWEEN STAGE A AND STAGE B
-- ============================================================================
-- NOTE: Comments do NOT halt SQL execution. If running in phpMyAdmin or CLI,
-- execute ONLY Section 1 above in Stage A, then stop manually and confirm:
--   [ ] `database_identity_status` = 'OK: Expected database selected'
--   [ ] `mariadb_version` starts with `10.4.` (10.4.32)
--   [ ] All 8 tables appear in query 1.2 (ENGINE = InnoDB, utf8mb4_unicode_ci)
--   [ ] `users` contains `id`, `email`, `password_hash` (`IS_NULLABLE = NO`), `created_at`
--   [ ] `users` indexes include `PRIMARY` and `uq_users_email`
--   [ ] Baseline counts (`baseline_total_users`, child tables) & Query 1.6
--       per-user SHA-256 fingerprints exported and saved
--   [ ] Node.js backend (`server.js`) is STOPPED and will stay stopped through Stage C
--   [ ] Full `mysqldump` backup created and verified non-empty
-- Only after manual approval of every item above, execute Stage B (Section 2).
-- ============================================================================

-- ============================================================================
-- STAGE B — SECTION 2: Migration Statements on `users`
-- Pre-condition: Node.js backend is STOPPED and Stage A backup is verified.
-- NOTE: In MariaDB/InnoDB, each `ALTER TABLE` performs an implicit commit and
-- executes independently. Record progress and inspect Section 4 if any step fails.
-- ============================================================================

-- Step 2.1: Allow NULL password_hash for Google-only accounts.
--           Existing bcrypt password hashes remain untouched.
ALTER TABLE users
  MODIFY COLUMN password_hash VARCHAR(255) NULL DEFAULT NULL;

-- Step 2.2: Add Google OAuth and email verification columns idempotently.
--           `email_verified` uses DEFAULT 1 temporarily ONLY at initial column
--           creation so pre-existing users start verified. When the column
--           already exists, `IF NOT EXISTS` skips modification, leaving any `0`
--           (unverified) accounts untouched.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS google_sub VARCHAR(255) NULL DEFAULT NULL AFTER password_hash,
  ADD COLUMN IF NOT EXISTS email_verified TINYINT(1) NOT NULL DEFAULT 1 AFTER google_sub,
  ADD COLUMN IF NOT EXISTS email_verified_at DATETIME NULL DEFAULT NULL AFTER email_verified,
  ADD COLUMN IF NOT EXISTS verification_token_hash CHAR(64) NULL DEFAULT NULL AFTER email_verified_at,
  ADD COLUMN IF NOT EXISTS verification_token_expires_at DATETIME NULL DEFAULT NULL AFTER verification_token_hash,
  ADD COLUMN IF NOT EXISTS verification_sent_at DATETIME NULL DEFAULT NULL AFTER verification_token_expires_at;

-- Step 2.3: Backfill `email_verified_at` strictly for already-verified rows missing it.
--           Rows with `email_verified = 0` are never updated.
UPDATE users
SET email_verified_at = COALESCE(email_verified_at, created_at, CURRENT_TIMESTAMP)
WHERE email_verified = 1
  AND email_verified_at IS NULL;

-- Step 2.4: Lock default for all future inserts to unverified (`0`).
ALTER TABLE users
  ALTER COLUMN email_verified SET DEFAULT 0;

-- Step 2.5: Add unique Google identity index and verification token lookup index.
ALTER TABLE users
  ADD UNIQUE INDEX IF NOT EXISTS uq_users_google_sub (google_sub),
  ADD INDEX IF NOT EXISTS idx_users_verification_token_hash (verification_token_hash);

-- ============================================================================
-- STAGE C — SECTION 3: Post-Migration Verification Queries (Read-Only)
-- Execute ONLY Section 3 after Stage B completes (while backend stays STOPPED).
-- Compare all results against Stage A (Section 1) baselines.
--
-- HOW TO INTERPRET FAILED CHECKS:
--   - Missing column(s) or `password_hash` IS_NULLABLE != 'YES' or
--     `email_verified` default != '0':
--       A DDL step failed or was skipped. Do NOT blindly rerun the entire file;
--       follow Section 4 to apply only the missing step(s).
--   - Missing `uq_users_google_sub` or `idx_users_verification_token_hash`:
--       Run only Step 2.5 (check for duplicate non-null `google_sub` values first).
--   - `post_total_users <> baseline_total_users`:
--       CRITICAL MISMATCH — STOP deployment immediately and investigate why user
--       rows changed before proceeding (verify backend was stopped and inspect
--       `users`; restore from backup if unexpected or corrupt changes occurred).
--   - Query 3.4 `(user_id, password_hash_sha256)` rows do NOT match Query 1.6
--     identically, or `post_users_with_password`, `post_bcrypt_hashes`, or
--     `post_password_hash_total_chars` differ from Section 1 baseline:
--       CRITICAL PASSWORD-HASH MISMATCH — halt deployment immediately and
--       restore from the pre-migration `mysqldump` backup.
--   - `post_verified_users <> post_total_users` or `post_unverified_users > 0`
--     or `invalid_missing_verified_at > 0` (while backend is still stopped):
--       Existing users were not cleanly marked verified. Halt backend rollout
--       and inspect affected rows by `id, email, created_at, email_verified`.
--   - Any child table (`user_preferences`, `journeys`, `memories`, `memory_photos`,
--     `tags`, `memory_tags`, `favourites`) count differs from Section 1 baseline:
--       Unexpected database activity occurred during migration—keep backend
--       stopped and investigate immediately before allowing traffic.
-- ============================================================================

-- 3.1 Confirm all 14 expected columns exist with expected nullability & defaults
SELECT
  COLUMN_NAME,
  COLUMN_TYPE,
  IS_NULLABLE,
  COLUMN_DEFAULT
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'users'
ORDER BY ORDINAL_POSITION;

SELECT
  SUM(CASE WHEN COLUMN_NAME = 'password_hash' AND IS_NULLABLE = 'YES' THEN 1 ELSE 0 END) AS ok_password_hash_nullable,
  SUM(CASE WHEN COLUMN_NAME = 'google_sub' AND IS_NULLABLE = 'YES' THEN 1 ELSE 0 END) AS ok_google_sub,
  SUM(CASE WHEN COLUMN_NAME = 'email_verified' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0' THEN 1 ELSE 0 END) AS ok_email_verified_default_0,
  SUM(CASE WHEN COLUMN_NAME = 'email_verified_at' AND IS_NULLABLE = 'YES' THEN 1 ELSE 0 END) AS ok_email_verified_at,
  SUM(CASE WHEN COLUMN_NAME = 'verification_token_hash' AND COLUMN_TYPE = 'char(64)' THEN 1 ELSE 0 END) AS ok_token_hash,
  SUM(CASE WHEN COLUMN_NAME = 'verification_token_expires_at' AND COLUMN_TYPE = 'datetime' THEN 1 ELSE 0 END) AS ok_token_expires_at,
  SUM(CASE WHEN COLUMN_NAME = 'verification_sent_at' AND COLUMN_TYPE = 'datetime' THEN 1 ELSE 0 END) AS ok_verification_sent_at
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'users';

-- 3.2 Confirm all expected indexes exist (`PRIMARY`, `uq_users_email`, `uq_users_google_sub`, `idx_users_verification_token_hash`)
SELECT
  INDEX_NAME,
  NON_UNIQUE,
  SEQ_IN_INDEX,
  COLUMN_NAME
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'users'
ORDER BY INDEX_NAME, SEQ_IN_INDEX;

SELECT
  SUM(CASE WHEN INDEX_NAME = 'PRIMARY' AND COLUMN_NAME = 'id' THEN 1 ELSE 0 END) AS ok_pk_id,
  SUM(CASE WHEN INDEX_NAME = 'uq_users_email' AND NON_UNIQUE = 0 THEN 1 ELSE 0 END) AS ok_uq_email,
  SUM(CASE WHEN INDEX_NAME = 'uq_users_google_sub' AND NON_UNIQUE = 0 THEN 1 ELSE 0 END) AS ok_uq_google_sub,
  SUM(CASE WHEN INDEX_NAME = 'idx_users_verification_token_hash' AND NON_UNIQUE = 1 THEN 1 ELSE 0 END) AS ok_idx_token_hash
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'users';

-- 3.3 Confirm `post_total_users = baseline_total_users`, existing users remain verified,
--     and aggregate password-hash metrics match Query 1.5
SELECT
  COUNT(*) AS post_total_users,
  SUM(CASE WHEN email_verified = 1 THEN 1 ELSE 0 END) AS post_verified_users,
  SUM(CASE WHEN email_verified = 0 THEN 1 ELSE 0 END) AS post_unverified_users,
  SUM(CASE WHEN email_verified = 1 AND email_verified_at IS NULL THEN 1 ELSE 0 END) AS invalid_missing_verified_at,
  SUM(CASE WHEN password_hash IS NOT NULL THEN 1 ELSE 0 END) AS post_users_with_password,
  SUM(CASE WHEN password_hash LIKE '$2%' THEN 1 ELSE 0 END) AS post_bcrypt_hashes,
  COALESCE(SUM(CHAR_LENGTH(password_hash)), 0) AS post_password_hash_total_chars,
  SUM(CASE WHEN google_sub IS NOT NULL THEN 1 ELSE 0 END) AS post_users_with_google_sub
FROM users;

-- 3.4 Post-migration per-user SHA-256 password-hash fingerprints
--     MUST match Stage A Query 1.6 exported rows `(user_id, password_hash_sha256)` exactly.
SELECT
  id AS user_id,
  SHA2(password_hash, 256) AS password_hash_sha256
FROM users
WHERE password_hash IS NOT NULL
ORDER BY id ASC;

-- 3.5 Confirm related tables remain untouched (must match Stage A Query 1.5 baseline counts)
SELECT
  (SELECT COUNT(*) FROM user_preferences) AS post_preferences_count,
  (SELECT COUNT(*) FROM journeys) AS post_journeys_count,
  (SELECT COUNT(*) FROM memories) AS post_memories_count,
  (SELECT COUNT(*) FROM memory_photos) AS post_memory_photos_count,
  (SELECT COUNT(*) FROM tags) AS post_tags_count,
  (SELECT COUNT(*) FROM memory_tags) AS post_memory_tags_count,
  (SELECT COUNT(*) FROM favourites) AS post_favourites_count;

-- ============================================================================
-- STAGE C EXIT GATE:
--   Only AFTER all Stage C checks (3.1 - 3.5) match Stage A baselines cleanly:
--     1. Deploy/update the new authentication backend code.
--     2. Start the updated Node.js backend.
-- ============================================================================

-- ============================================================================
-- SECTION 4: Partial Migration Recovery Guide (Reference Only — Read Before Acting)
-- ============================================================================
-- Because MariaDB DDL (`ALTER TABLE`) statements commit implicitly and
-- independently, a failure mid-script leaves earlier statements committed.
--
-- DO NOT blindly rerun the entire script after a partial failure.
-- Instead:
--   1. Keep the Node.js backend STOPPED and run Section 3 queries 3.1, 3.2,
--      and 3.3 to see exactly which steps succeeded:
--        - Check `password_hash` IS_NULLABLE ('YES' => Step 2.1 committed).
--        - Check which of the 6 new columns exist in `COLUMNS` (Step 2.2).
--        - Check `email_verified` COLUMN_DEFAULT ('1' => stopped before Step 2.4;
--          '0' => Step 2.4 committed).
--        - Check `email_verified_at IS NULL` where `email_verified = 1` (Step 2.3).
--        - Check `uq_users_google_sub` & `idx_users_verification_token_hash` (Step 2.5).
--   2. Resume ONLY from the first incomplete step without altering rows that
--      already reflect real post-migration state:
--        - If Step 2.2 stopped partway (some new columns missing):
--            Run `ALTER TABLE users ADD COLUMN IF NOT EXISTS ...` ONLY for the
--            missing columns. NEVER drop/re-add `email_verified` if it already
--            exists, and NEVER run a blanket `UPDATE users SET email_verified = 1`.
--        - If Step 2.2 committed (`email_verified` exists) but Step 2.3 did not run:
--            Run Step 2.3 (`UPDATE users SET email_verified_at = COALESCE(...)
--            WHERE email_verified = 1 AND email_verified_at IS NULL;`), then 2.4, 2.5.
--        - If Step 2.4 (`ALTER COLUMN email_verified SET DEFAULT 0`) was missed:
--            Run Step 2.4 and Step 2.5 (`ADD ... INDEX IF NOT EXISTS`).
--        - If only Step 2.5 failed:
--            Run only Step 2.5.
--   3. Re-run all Stage C verification queries (3.1 - 3.5) to confirm every
--      check passes cleanly before starting the updated authentication backend.
-- ============================================================================
