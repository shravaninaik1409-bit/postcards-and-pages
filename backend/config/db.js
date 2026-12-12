const fs = require('node:fs');
const mysql = require('mysql2/promise');

function parseBooleanFlag(rawValue, defaultValue = false) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return defaultValue;
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (['true', '1', 'yes', 'required'].includes(normalized)) return true;
  if (['false', '0', 'no', 'disabled'].includes(normalized)) return false;
  return defaultValue;
}

function resolveSslCa(rawCa) {
  const trimmed = String(rawCa || '').trim();
  if (!trimmed) return undefined;
  if (trimmed.includes('-----BEGIN')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  if (fs.existsSync(trimmed)) {
    return fs.readFileSync(trimmed, 'utf8');
  }
  return trimmed;
}

/**
 * Builds mysql2 pool options from environment variables.
 * Supports managed DB connection URIs (DATABASE_URL / MYSQL_URL) and optional TLS/SSL,
 * while preserving individual DB_* variables for local XAMPP MySQL / MariaDB.
 *
 * @param {Record<string, string|undefined>} [env=process.env]
 * @returns {import('mysql2/promise').PoolOptions}
 */
function buildDbConfig(env = process.env) {
  const source = env || {};
  const rawUri = String(source.DATABASE_URL || source.MYSQL_URL || '').trim();

  let host = source.DB_HOST;
  let port = Number(source.DB_PORT) || 3306;
  let user = source.DB_USER;
  let password = source.DB_PASSWORD;
  let database = source.DB_NAME;
  let uriSslEnabled = false;

  if (rawUri) {
    const parsed = new URL(rawUri);
    if (parsed.hostname) host = parsed.hostname;
    if (parsed.port) port = Number(parsed.port) || 3306;
    if (parsed.username) user = decodeURIComponent(parsed.username);
    if (parsed.password !== undefined) password = decodeURIComponent(parsed.password);
    const dbPath = parsed.pathname.replace(/^\/+/, '');
    if (dbPath) database = decodeURIComponent(dbPath);

    const sslParam = parsed.searchParams.get('ssl') || parsed.searchParams.get('ssl-mode') || '';
    if (['true', '1', 'required', 'verify_ca', 'verify_identity'].includes(sslParam.toLowerCase())) {
      uriSslEnabled = true;
    }
  }

  const parsedLimit = Number(source.DB_CONNECTION_LIMIT);
  const connectionLimit =
    Number.isInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 100 ? parsedLimit : 10;

  const config = {
    host,
    port,
    user,
    password,
    database,
    waitForConnections: true,
    connectionLimit,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
  };

  const sslEnabled = parseBooleanFlag(source.DB_SSL, uriSslEnabled);
  if (sslEnabled) {
    const sslConfig = {
      rejectUnauthorized: parseBooleanFlag(source.DB_SSL_REJECT_UNAUTHORIZED, true),
    };
    const ca = resolveSslCa(source.DB_SSL_CA);
    if (ca) {
      sslConfig.ca = ca;
    }
    config.ssl = sslConfig;
  }

  return config;
}

/**
 * MySQL connection pool configured via environment variables.
 * Uses local XAMPP MySQL / phpMyAdmin settings or managed MySQL settings defined in env.
 */
const pool = mysql.createPool(buildDbConfig(process.env));

/**
 * Verifies connectivity to the configured MySQL database.
 * @returns {Promise<void>}
 */
async function testConnection() {
  const connection = await pool.getConnection();
  try {
    await connection.ping();
  } finally {
    connection.release();
  }
}

module.exports = {
  pool,
  testConnection,
  buildDbConfig,
};
