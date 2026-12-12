const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const defaultEmailService = require('../services/emailService');
const defaultGoogleAuthService = require('../services/googleAuthService');
const {
  GOOGLE_OAUTH_STATE_TTL_MS,
  GoogleAuthServiceError,
  timingSafeStringEqual,
} = defaultGoogleAuthService;

const BCRYPT_ROUNDS = 12;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const VERIFICATION_TOKEN_BYTES = 32;
const VERIFICATION_TOKEN_REGEX = /^[a-f0-9]{64}$/i;
const RESEND_COOLDOWN_SECONDS = 60;
const SESSION_COOKIE_NAME = 'postcards.sid';
const SESSION_COOKIE_CLEAR_OPTIONS = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  secure: false,
};

let cachedDummyHashPromise = null;

function getDummyPasswordHash() {
  if (!cachedDummyHashPromise) {
    cachedDummyHashPromise = bcrypt.hash('__postcards_timing_guard__', BCRYPT_ROUNDS);
  }
  return cachedDummyHashPromise;
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isStrongPassword(password) {
  return (
    typeof password === 'string' &&
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password)
  );
}

function hashVerificationToken(rawToken) {
  return crypto
    .createHash('sha256')
    .update(String(rawToken || '').trim().toLowerCase())
    .digest('hex');
}

function generateVerificationToken() {
  const rawToken = crypto.randomBytes(VERIFICATION_TOKEN_BYTES).toString('hex');
  const tokenHash = hashVerificationToken(rawToken);
  return { rawToken, tokenHash };
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((err) => (err ? reject(err) : resolve()));
  });
}

function destroySession(req) {
  return new Promise((resolve, reject) => {
    if (!req.session) return resolve();
    req.session.destroy((err) => (err ? reject(err) : resolve()));
  });
}

function formatSafeUser(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    bio: row.bio,
    avatarPath: row.avatar_path,
    emailVerified: Boolean(row.email_verified),
    createdAt: row.created_at,
  };
}

function formatPreferences(row) {
  if (!row) return null;
  return {
    dateFormat: row.date_format,
    defaultView: row.default_view,
    memoriesPerPage: row.memories_per_page,
    showLocation: Boolean(row.show_location),
    updatedAt: row.updated_at,
  };
}

function createAuthController({
  emailService = defaultEmailService,
  googleAuthService = defaultGoogleAuthService,
  dbPool = pool,
} = {}) {
  /**
   * POST /api/auth/register
   * Validates inputs, hashes password, creates unverified user + default
   * preferences + hashed verification token in a transaction, and sends a
   * verification email without creating an authenticated session.
   */
  async function register(req, res) {
    const { fullName, email, password, confirmPassword, terms } = req.body || {};
    const trimmedName = typeof fullName === 'string' ? fullName.trim() : '';
    const normalizedEmail = normalizeEmail(email);
    const errors = {};

    if (!trimmedName) {
      errors.fullName = 'Full name is required.';
    } else if (trimmedName.length > 120) {
      errors.fullName = 'Full name must be 120 characters or fewer.';
    }

    if (!normalizedEmail) {
      errors.email = 'Email address is required.';
    } else if (!isValidEmail(normalizedEmail) || normalizedEmail.length > 255) {
      errors.email = 'Please enter a valid email address.';
    }

    if (typeof password !== 'string' || !password) {
      errors.password = 'Password is required.';
    } else if (!isStrongPassword(password)) {
      errors.password =
        'Password must be at least 8 characters and include uppercase, lowercase, and a number.';
    }

    if (typeof confirmPassword !== 'string' || !confirmPassword) {
      errors.confirmPassword = 'Please confirm your password.';
    } else if (confirmPassword !== password) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    const termsAccepted = terms === true || terms === 'true' || terms === 'on';
    if (!termsAccepted) {
      errors.terms = 'You must acknowledge the Terms & Privacy notice.';
    }

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Please fix the highlighted validation errors.',
        errors,
      });
    }

    let connection;
    let newUserId = null;
    let createdUserRow = null;
    let rawToken = null;

    try {
      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      const tokenPair = generateVerificationToken();
      rawToken = tokenPair.rawToken;
      const tokenHash = tokenPair.tokenHash;
      const ttlMinutes = emailService.getVerificationTtlMinutes();

      connection = await dbPool.getConnection();
      await connection.beginTransaction();

      const [insertResult] = await connection.query(
        `INSERT INTO users (
           full_name,
           email,
           password_hash,
           email_verified,
           verification_token_hash,
           verification_token_expires_at,
           verification_sent_at
         )
         VALUES (?, ?, ?, 0, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE), UTC_TIMESTAMP())`,
        [trimmedName, normalizedEmail, passwordHash, tokenHash, ttlMinutes]
      );
      newUserId = insertResult.insertId;

      await connection.query('INSERT INTO user_preferences (user_id) VALUES (?)', [newUserId]);

      const [userRows] = await connection.query(
        `SELECT id, full_name, email, bio, avatar_path, email_verified, created_at
         FROM users
         WHERE id = ?
         LIMIT 1`,
        [newUserId]
      );
      createdUserRow = userRows[0];

      await connection.commit();
    } catch (error) {
      if (connection) {
        try {
          await connection.rollback();
        } catch (_rollbackErr) {
          // Ignore rollback failure when connection already closed
        }
      }

      if (error && error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          status: 'error',
          message: 'An account with this email address already exists.',
        });
      }

      console.error('Registration error:', error.code || error.message);
      return res.status(500).json({
        status: 'error',
        message: 'Unable to create account right now. Please try again later.',
      });
    } finally {
      if (connection) connection.release();
    }

    let emailDelivered = true;
    try {
      await emailService.sendVerificationEmail({
        to: normalizedEmail,
        fullName: trimmedName,
        verificationToken: rawToken,
      });
    } catch (mailError) {
      emailDelivered = false;
      console.error('Verification email dispatch error:', mailError.code || 'EMAIL_DELIVERY_FAILED');
      try {
        await dbPool.query(
          'UPDATE users SET verification_sent_at = NULL WHERE id = ? AND email_verified = 0',
          [newUserId]
        );
      } catch (_resetErr) {
        // Non-fatal; user still remains unverified with no session
      }
    }

    return res.status(201).json({
      status: 'ok',
      requiresVerification: true,
      emailDelivered,
      message: emailDelivered
        ? 'Account created. Please check your email and verify your address before signing in.'
        : 'Account created, but we could not send the verification email right now. Please use Resend Verification to try again.',
      user: formatSafeUser(createdUserRow),
    });
  }

  /**
   * GET /api/auth/verify-email?token=...
   * Atomically verifies a single-use hexadecimal token without creating a login session.
   */
  async function verifyEmail(req, res) {
    const rawToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';

    if (!VERIFICATION_TOKEN_REGEX.test(rawToken)) {
      return res.status(400).json({
        status: 'error',
        code: 'INVALID_VERIFICATION_TOKEN',
        message: 'Invalid or missing email verification token.',
      });
    }

    try {
      const tokenHash = hashVerificationToken(rawToken);
      const [updateResult] = await dbPool.query(
        `UPDATE users
         SET email_verified = 1,
             email_verified_at = UTC_TIMESTAMP(),
             verification_token_hash = NULL,
             verification_token_expires_at = NULL,
             verification_sent_at = NULL
         WHERE verification_token_hash = ?
           AND email_verified = 0
           AND verification_token_expires_at IS NOT NULL
           AND verification_token_expires_at > UTC_TIMESTAMP()`,
        [tokenHash]
      );

      if (updateResult.affectedRows === 1) {
        return res.json({
          status: 'ok',
          verified: true,
          message: 'Email address verified successfully. You can now sign in.',
        });
      }

      const [existingRows] = await dbPool.query(
        `SELECT
           id,
           email_verified,
           (verification_token_expires_at IS NOT NULL AND verification_token_expires_at <= UTC_TIMESTAMP()) AS is_expired
         FROM users
         WHERE verification_token_hash = ?
         LIMIT 1`,
        [tokenHash]
      );

      if (existingRows[0] && existingRows[0].is_expired) {
        return res.status(400).json({
          status: 'error',
          code: 'VERIFICATION_TOKEN_EXPIRED',
          message: 'This verification link has expired. Please request a new verification email.',
        });
      }

      return res.status(400).json({
        status: 'error',
        code: 'INVALID_OR_USED_TOKEN',
        message: 'This verification link is invalid or has already been used.',
      });
    } catch (error) {
      console.error('Email verification error:', error.code || error.message);
      return res.status(500).json({
        status: 'error',
        message: 'Unable to verify email address right now. Please try again later.',
      });
    }
  }

  /**
   * POST /api/auth/resend-verification
   * Rotates verification token for unverified password accounts (60s cooldown),
   * returning a constant generic response to prevent account enumeration.
   */
  async function resendVerification(req, res) {
    const normalizedEmail = normalizeEmail(req.body && req.body.email);

    if (!normalizedEmail || !isValidEmail(normalizedEmail) || normalizedEmail.length > 255) {
      return res.status(400).json({
        status: 'error',
        message: 'Please enter a valid email address.',
      });
    }

    const genericResponse = {
      status: 'ok',
      message:
        'If an unverified account exists for that email address, a new verification link has been sent.',
    };

    try {
      const [userRows] = await dbPool.query(
        `SELECT
           id,
           full_name,
           email,
           password_hash,
           email_verified,
           verification_sent_at,
           TIMESTAMPDIFF(SECOND, verification_sent_at, UTC_TIMESTAMP()) AS seconds_since_sent
         FROM users
         WHERE email = ?
         LIMIT 1`,
        [normalizedEmail]
      );

      const user = userRows[0];
      if (!user || Boolean(user.email_verified) || !user.password_hash) {
        return res.json(genericResponse);
      }

      if (
        user.verification_sent_at !== null &&
        user.seconds_since_sent !== null &&
        Number(user.seconds_since_sent) < RESEND_COOLDOWN_SECONDS
      ) {
        return res.json(genericResponse);
      }

      const { rawToken, tokenHash } = generateVerificationToken();
      const ttlMinutes = emailService.getVerificationTtlMinutes();

      const [updateResult] = await dbPool.query(
        `UPDATE users
         SET verification_token_hash = ?,
             verification_token_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE),
             verification_sent_at = UTC_TIMESTAMP()
         WHERE id = ?
           AND email_verified = 0
           AND (
             verification_sent_at IS NULL
             OR TIMESTAMPDIFF(SECOND, verification_sent_at, UTC_TIMESTAMP()) >= ?
           )`,
        [tokenHash, ttlMinutes, user.id, RESEND_COOLDOWN_SECONDS]
      );

      if (updateResult.affectedRows !== 1) {
        return res.json(genericResponse);
      }

      try {
        await emailService.sendVerificationEmail({
          to: user.email,
          fullName: user.full_name,
          verificationToken: rawToken,
        });
      } catch (mailError) {
        console.error('Resend verification dispatch error:', mailError.code || 'EMAIL_DELIVERY_FAILED');
        try {
          await dbPool.query(
            'UPDATE users SET verification_sent_at = NULL WHERE id = ? AND email_verified = 0',
            [user.id]
          );
        } catch (_resetErr) {
          // Ignore non-fatal cooldown reset error
        }
      }

      return res.json(genericResponse);
    } catch (error) {
      console.error('Resend verification error:', error.code || error.message);
      return res.status(500).json({
        status: 'error',
        message: 'Unable to process verification request right now. Please try again later.',
      });
    }
  }

  /**
   * POST /api/auth/login
   * Safely validates password (guarding NULL password_hash with dummy bcrypt),
   * rejects unverified accounts with HTTP 403 EMAIL_NOT_VERIFIED, and creates
   * an authenticated Express session only for verified accounts.
   */
  async function login(req, res) {
    const { email, password, remember } = req.body || {};
    const normalizedEmail = normalizeEmail(email);

    if (
      !normalizedEmail ||
      !isValidEmail(normalizedEmail) ||
      typeof password !== 'string' ||
      !password
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Please provide a valid email address and password.',
      });
    }

    try {
      const [userRows] = await dbPool.query(
        `SELECT id, full_name, email, password_hash, email_verified, bio, avatar_path, created_at
         FROM users
         WHERE email = ?
         LIMIT 1`,
        [normalizedEmail]
      );

      const user = userRows[0];
      if (!user || typeof user.password_hash !== 'string' || !user.password_hash) {
        await bcrypt.compare(password, await getDummyPasswordHash());
        return res.status(401).json({
          status: 'error',
          message: 'Invalid email or password.',
        });
      }

      const passwordMatches = await bcrypt.compare(password, user.password_hash);
      if (!passwordMatches) {
        return res.status(401).json({
          status: 'error',
          message: 'Invalid email or password.',
        });
      }

      if (!user.email_verified) {
        return res.status(403).json({
          status: 'error',
          code: 'EMAIL_NOT_VERIFIED',
          message: 'Please verify your email address before signing in.',
        });
      }

      await regenerateSession(req);
      req.session.userId = user.id;

      const rememberMe = remember === true || remember === 'true' || remember === 'on';
      if (rememberMe) {
        req.session.cookie.maxAge = SEVEN_DAYS_MS;
      } else {
        req.session.cookie.expires = false;
        req.session.cookie.maxAge = null;
      }

      await saveSession(req);

      const [prefRows] = await dbPool.query(
        'SELECT date_format, default_view, memories_per_page, show_location, updated_at FROM user_preferences WHERE user_id = ? LIMIT 1',
        [user.id]
      );

      return res.json({
        status: 'ok',
        message: 'Signed in successfully.',
        user: formatSafeUser(user),
        preferences: formatPreferences(prefRows[0]),
      });
    } catch (error) {
      console.error('Login error:', error.code || error.message);
      return res.status(500).json({
        status: 'error',
        message: 'Unable to sign in right now. Please try again later.',
      });
    }
  }

  /**
   * POST /api/auth/logout
   * Destroys the active Express session and clears the session cookie.
   */
  async function logout(req, res) {
    try {
      await destroySession(req);
      res.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_CLEAR_OPTIONS);
      return res.json({
        status: 'ok',
        message: 'Signed out successfully.',
      });
    } catch (error) {
      console.error('Logout error:', error.code || error.message);
      return res.status(500).json({
        status: 'error',
        message: 'Unable to sign out right now.',
      });
    }
  }

  /**
   * GET /api/auth/me
   * Returns the authenticated verified user's safe profile and preferences.
   */
  async function getCurrentUser(req, res) {
    try {
      const [userRows] = await dbPool.query(
        'SELECT id, full_name, email, bio, avatar_path, email_verified, created_at FROM users WHERE id = ? LIMIT 1',
        [req.session.userId]
      );

      if (!userRows[0] || !userRows[0].email_verified) {
        await destroySession(req);
        res.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_CLEAR_OPTIONS);
        return res.status(401).json({
          status: 'error',
          message: 'Session is no longer valid. Please sign in again.',
        });
      }

      const [prefRows] = await dbPool.query(
        'SELECT date_format, default_view, memories_per_page, show_location, updated_at FROM user_preferences WHERE user_id = ? LIMIT 1',
        [req.session.userId]
      );

      return res.json({
        status: 'ok',
        user: formatSafeUser(userRows[0]),
        preferences: formatPreferences(prefRows[0]),
      });
    } catch (error) {
      console.error('Current user lookup error:', error.code || error.message);
      return res.status(500).json({
        status: 'error',
        message: 'Unable to load current user.',
      });
    }
  }

  /**
   * Resolves, safely links, or inserts a Google-authenticated user inside a DB transaction.
   * Retries once on ER_DUP_ENTRY to handle concurrent first-time sign-in races cleanly.
   */
  async function resolveGoogleAccountInTransaction(googleProfile) {
    const maxAttempts = 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let connection;
      try {
        connection = await dbPool.getConnection();
        await connection.beginTransaction();

        const [subRows] = await connection.query(
          `SELECT id, full_name, email, password_hash, google_sub, email_verified, bio, avatar_path, created_at
           FROM users
           WHERE google_sub = ?
           LIMIT 1
           FOR UPDATE`,
          [googleProfile.googleSub]
        );

        if (subRows[0]) {
          if (!subRows[0].email_verified) {
            await connection.rollback();
            throw new GoogleAuthServiceError(
              'Account email address is not verified.',
              'GOOGLE_EXISTING_UNVERIFIED',
              403
            );
          }
          await connection.commit();
          return subRows[0];
        }

        const [emailRows] = await connection.query(
          `SELECT id, full_name, email, password_hash, google_sub, email_verified, bio, avatar_path, created_at
           FROM users
           WHERE email = ?
           LIMIT 1
           FOR UPDATE`,
          [googleProfile.email]
        );

        if (emailRows[0]) {
          const existing = emailRows[0];

          if (existing.google_sub && existing.google_sub !== googleProfile.googleSub) {
            await connection.rollback();
            throw new GoogleAuthServiceError(
              'This email is already linked to a different Google account.',
              'GOOGLE_ACCOUNT_CONFLICT',
              409
            );
          }

          if (!existing.email_verified) {
            await connection.rollback();
            throw new GoogleAuthServiceError(
              'Existing email account must be verified before linking Google Sign-In.',
              'GOOGLE_EXISTING_UNVERIFIED',
              403
            );
          }

          if (!existing.google_sub) {
            const [linkResult] = await connection.query(
              `UPDATE users
               SET google_sub = ?
               WHERE id = ?
                 AND google_sub IS NULL
                 AND email_verified = 1`,
              [googleProfile.googleSub, existing.id]
            );

            if (linkResult.affectedRows !== 1) {
              await connection.rollback();
              throw new GoogleAuthServiceError(
                'Unable to link Google account cleanly.',
                'GOOGLE_ACCOUNT_CONFLICT',
                409
              );
            }
          }

          await connection.commit();
          return { ...existing, google_sub: googleProfile.googleSub };
        }

        const [insertResult] = await connection.query(
          `INSERT INTO users (
             full_name,
             email,
             password_hash,
             google_sub,
             email_verified,
             email_verified_at
           )
           VALUES (?, ?, NULL, ?, 1, UTC_TIMESTAMP())`,
          [googleProfile.fullName, googleProfile.email, googleProfile.googleSub]
        );
        const newUserId = insertResult.insertId;

        await connection.query('INSERT INTO user_preferences (user_id) VALUES (?)', [newUserId]);

        const [createdRows] = await connection.query(
          `SELECT id, full_name, email, password_hash, google_sub, email_verified, bio, avatar_path, created_at
           FROM users
           WHERE id = ?
           LIMIT 1`,
          [newUserId]
        );

        await connection.commit();
        return createdRows[0];
      } catch (error) {
        if (connection) {
          try {
            await connection.rollback();
          } catch (_rollbackErr) {
            // Ignore rollback failure on closed connection
          }
        }

        if (error && error.code === 'ER_DUP_ENTRY' && attempt < maxAttempts) {
          continue;
        }
        throw error;
      } finally {
        if (connection) connection.release();
      }
    }

    throw new GoogleAuthServiceError(
      'Unable to resolve Google account.',
      'GOOGLE_AUTH_FAILED',
      500
    );
  }

  function mapGoogleErrorToRedirectCode(error) {
    if (!error || !error.code) return 'google_auth_failed';
    switch (error.code) {
      case 'GOOGLE_NOT_CONFIGURED':
        return 'google_not_configured';
      case 'GOOGLE_INVALID_STATE':
        return 'google_invalid_state';
      case 'GOOGLE_EXPIRED':
        return 'google_expired';
      case 'GOOGLE_EMAIL_UNVERIFIED':
        return 'google_email_unverified';
      case 'GOOGLE_EXISTING_UNVERIFIED':
        return 'google_existing_unverified';
      case 'GOOGLE_ACCOUNT_CONFLICT':
        return 'google_account_conflict';
      default:
        return 'google_auth_failed';
    }
  }

  /**
   * GET /api/auth/google
   * Initializes PKCE, state, and nonce in session, saves session, and redirects to Google consent.
   */
  async function googleAuthStart(req, res) {
    try {
      const { authUrl, oauthSessionData } = await googleAuthService.createAuthorizationRequest();
      req.session.googleOAuth = oauthSessionData;
      await saveSession(req);
      return res.redirect(authUrl);
    } catch (error) {
      const errorCode = mapGoogleErrorToRedirectCode(error);
      console.error('Google OAuth start error:', error.code || 'GOOGLE_AUTH_START_FAILED');
      return res.redirect(googleAuthService.buildLoginErrorUrl(errorCode));
    }
  }

  /**
   * GET /api/auth/google/callback
   * Validates single-use OAuth state/expiry, exchanges code with PKCE verifier,
   * verifies ID token + nonce, resolves/links user in transaction, regenerates
   * session, and redirects to dashboard or safe login error page.
   */
  async function googleAuthCallback(req, res) {
    const redirectWithError = (code) => res.redirect(googleAuthService.buildLoginErrorUrl(code));

    const storedOAuth =
      req.session && req.session.googleOAuth && typeof req.session.googleOAuth === 'object'
        ? { ...req.session.googleOAuth }
        : null;

    if (req.session && req.session.googleOAuth) {
      delete req.session.googleOAuth;
      try {
        await saveSession(req);
      } catch (_saveErr) {
        return redirectWithError('google_auth_failed');
      }
    }

    try {
      googleAuthService.getConfig();
    } catch (configError) {
      console.error('Google OAuth callback config error:', configError.code || 'GOOGLE_NOT_CONFIGURED');
      return redirectWithError('google_not_configured');
    }

    if (typeof req.query.error === 'string' && req.query.error.trim()) {
      const oauthError = req.query.error.trim();
      return redirectWithError(oauthError === 'access_denied' ? 'google_cancelled' : 'google_auth_failed');
    }

    const queryState = typeof req.query.state === 'string' ? req.query.state : '';
    if (!storedOAuth || !queryState || !timingSafeStringEqual(queryState, storedOAuth.state)) {
      return redirectWithError('google_invalid_state');
    }

    if (
      typeof storedOAuth.createdAt !== 'number' ||
      Date.now() - storedOAuth.createdAt > GOOGLE_OAUTH_STATE_TTL_MS
    ) {
      return redirectWithError('google_expired');
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code.trim()) {
      return redirectWithError('google_auth_failed');
    }

    try {
      const googleProfile = await googleAuthService.exchangeCodeAndVerify({
        code,
        codeVerifier: storedOAuth.codeVerifier,
        expectedNonce: storedOAuth.nonce,
      });

      const user = await resolveGoogleAccountInTransaction(googleProfile);

      await regenerateSession(req);
      req.session.userId = user.id;
      req.session.cookie.expires = false;
      req.session.cookie.maxAge = null;
      await saveSession(req);

      return res.redirect(googleAuthService.buildDashboardUrl());
    } catch (error) {
      const redirectCode =
        error && error.code === 'ER_DUP_ENTRY'
          ? 'google_account_conflict'
          : mapGoogleErrorToRedirectCode(error);
      const safeCode = (error && typeof error.code === 'string' && error.code) || 'GOOGLE_AUTH_FAILED';
      const safeStage = error && typeof error.stage === 'string' && error.stage ? error.stage : null;
      const safeDetail =
        error && typeof error.safeDetail === 'string' && error.safeDetail ? error.safeDetail : null;
      const diagnosticParts = [safeCode];
      if (safeStage) diagnosticParts.push(`stage=${safeStage}`);
      if (safeDetail) diagnosticParts.push(`detail=${safeDetail}`);
      console.error('Google OAuth callback error:', diagnosticParts.join(' '));
      return redirectWithError(redirectCode);
    }
  }

  return {
    register,
    verifyEmail,
    resendVerification,
    login,
    googleAuthStart,
    googleAuthCallback,
    logout,
    getCurrentUser,
  };
}

const defaultController = createAuthController();

module.exports = {
  createAuthController,
  hashVerificationToken,
  generateVerificationToken,
  ...defaultController,
};
