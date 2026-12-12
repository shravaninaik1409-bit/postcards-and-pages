const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);

const SESSION_COOKIE_NAME = 'postcards.sid';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ALLOWED_SAME_SITE = new Set(['lax', 'strict', 'none']);

function parseOptionalBoolean(rawValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return null;
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (['true', '1', 'yes'].includes(normalized)) return true;
  if (['false', '0', 'no'].includes(normalized)) return false;
  return null;
}

/**
 * Resolves session cookie options from environment variables.
 * Uses Secure cookies in production (or when COOKIE_SECURE=true) while
 * keeping local HTTP development and tests working with secure=false.
 *
 * @param {Record<string, string|undefined>} [env=process.env]
 * @returns {{ path: string, httpOnly: boolean, sameSite: 'lax'|'strict'|'none', secure: boolean }}
 */
function getSessionCookieOptions(env = process.env) {
  const source = env || {};
  const isProduction = String(source.NODE_ENV || '').trim().toLowerCase() === 'production';

  const rawSameSite = String(source.COOKIE_SAMESITE || '').trim().toLowerCase();
  const sameSite = ALLOWED_SAME_SITE.has(rawSameSite) ? rawSameSite : 'lax';

  const explicitSecure = parseOptionalBoolean(source.COOKIE_SECURE);
  let secure = explicitSecure !== null ? explicitSecure : isProduction;

  // Browsers reject SameSite=None cookies unless Secure is also true
  if (sameSite === 'none') {
    secure = true;
  }

  return {
    path: '/',
    httpOnly: true,
    sameSite,
    secure,
  };
}

/**
 * Returns cookie attributes to pass to res.clearCookie() so production
 * Secure/SameSite cookies are cleared reliably across browsers.
 *
 * @param {Record<string, string|undefined>} [env=process.env]
 */
function getSessionClearCookieOptions(env = process.env) {
  return getSessionCookieOptions(env);
}

const storeReadyPromises = new WeakMap();

/**
 * Creates a persistent MySQL-backed express-session store reusing the shared pool.
 *
 * @param {import('mysql2/promise').Pool} dbPool
 * @param {Record<string, string|undefined>} [env=process.env]
 */
function createSessionStore(dbPool, env = process.env) {
  const source = env || {};
  const autoCreateSetting = parseOptionalBoolean(source.SESSION_AUTO_CREATE_TABLE);
  const createDatabaseTable = autoCreateSetting !== null ? autoCreateSetting : true;

  const store = new MySQLStore(
    {
      clearExpired: true,
      checkExpirationInterval: FIFTEEN_MINUTES_MS,
      expiration: SEVEN_DAYS_MS,
      createDatabaseTable,
      endConnectionOnClose: false,
      schema: {
        tableName: 'sessions',
        columnNames: {
          session_id: 'session_id',
          expires: 'expires',
          data: 'data',
        },
      },
    },
    dbPool
  );

  // Capture onReady() synchronously before initialization microtasks settle so
  // callers always observe success or rejection (and import-only callers do not
  // trigger an unhandled rejection if the database is unreachable).
  const readyPromise = store.onReady();
  readyPromise.catch(() => {});
  storeReadyPromises.set(store, readyPromise);

  return store;
}

/**
 * Waits for the session store initialization promise captured at creation time.
 */
function waitForSessionStoreReady(store) {
  if (!store) return Promise.resolve();
  const trackedPromise = storeReadyPromises.get(store);
  if (trackedPromise) {
    return trackedPromise;
  }
  if (typeof store.onReady === 'function') {
    return store.onReady();
  }
  return Promise.resolve();
}

/**
 * Builds express-session middleware configuration.
 */
function buildSessionMiddlewareOptions({ store, env = process.env, proxy = false } = {}) {
  const source = env || {};
  return {
    name: SESSION_COOKIE_NAME,
    secret: source.SESSION_SECRET,
    store,
    resave: false,
    saveUninitialized: false,
    proxy: Boolean(proxy),
    cookie: getSessionCookieOptions(source),
  };
}

module.exports = {
  SESSION_COOKIE_NAME,
  SEVEN_DAYS_MS,
  getSessionCookieOptions,
  getSessionClearCookieOptions,
  createSessionStore,
  waitForSessionStoreReady,
  buildSessionMiddlewareOptions,
};
