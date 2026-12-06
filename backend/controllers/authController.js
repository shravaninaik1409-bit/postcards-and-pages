const bcrypt = require('bcrypt');
const { pool } = require('../config/db');

const BCRYPT_ROUNDS = 12;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE_NAME = 'postcards.sid';
const SESSION_COOKIE_CLEAR_OPTIONS = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  secure: false,
};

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

/**
 * POST /api/auth/register
 * Validates inputs, hashes password, creates user + default preferences in a
 * transaction, regenerates session, and returns a safe user payload.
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
  try {
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [insertResult] = await connection.query(
      'INSERT INTO users (full_name, email, password_hash) VALUES (?, ?, ?)',
      [trimmedName, normalizedEmail, passwordHash]
    );
    const newUserId = insertResult.insertId;

    await connection.query(
      'INSERT INTO user_preferences (user_id) VALUES (?)',
      [newUserId]
    );

    const [userRows] = await connection.query(
      'SELECT id, full_name, email, bio, avatar_path, created_at FROM users WHERE id = ? LIMIT 1',
      [newUserId]
    );
    const [prefRows] = await connection.query(
      'SELECT date_format, default_view, memories_per_page, show_location, updated_at FROM user_preferences WHERE user_id = ? LIMIT 1',
      [newUserId]
    );

    await connection.commit();

    await regenerateSession(req);
    req.session.userId = newUserId;
    await saveSession(req);

    return res.status(201).json({
      status: 'ok',
      message: 'Account created successfully.',
      user: formatSafeUser(userRows[0]),
      preferences: formatPreferences(prefRows[0]),
    });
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
}

/**
 * POST /api/auth/login
 * Authenticates email/password with bcrypt, regenerates session, applies
 * optional 7-day Remember Me expiry, and returns a safe user payload.
 */
async function login(req, res) {
  const { email, password, remember } = req.body || {};
  const normalizedEmail = normalizeEmail(email);

  if (!normalizedEmail || !isValidEmail(normalizedEmail) || typeof password !== 'string' || !password) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide a valid email address and password.',
    });
  }

  try {
    const [userRows] = await pool.query(
      'SELECT id, full_name, email, password_hash, bio, avatar_path, created_at FROM users WHERE email = ? LIMIT 1',
      [normalizedEmail]
    );

    const user = userRows[0];
    if (!user) {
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

    const [prefRows] = await pool.query(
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
 * Returns the authenticated user's safe profile and preferences.
 */
async function getCurrentUser(req, res) {
  try {
    const [userRows] = await pool.query(
      'SELECT id, full_name, email, bio, avatar_path, created_at FROM users WHERE id = ? LIMIT 1',
      [req.session.userId]
    );

    if (!userRows[0]) {
      await destroySession(req);
      res.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_CLEAR_OPTIONS);
      return res.status(401).json({
        status: 'error',
        message: 'Session is no longer valid. Please sign in again.',
      });
    }

    const [prefRows] = await pool.query(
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

module.exports = {
  register,
  login,
  logout,
  getCurrentUser,
};
