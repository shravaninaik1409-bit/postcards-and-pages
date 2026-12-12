const path = require('path');
const express = require('express');
const cors = require('cors');
const session = require('express-session');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const { pool, testConnection } = require('./config/db');
const {
  createSessionStore,
  waitForSessionStoreReady,
  buildSessionMiddlewareOptions,
} = require('./config/session');
const authRoutes = require('./routes/authRoutes');
const journeysRoutes = require('./routes/journeysRoutes');
const memoriesRoutes = require('./routes/memoriesRoutes');
const memoriesController = require('./controllers/memoriesController');
const { requireAuth } = require('./middleware/authMiddleware');

const DEFAULT_DEV_ORIGINS = ['http://localhost:5500', 'http://127.0.0.1:5500'];

function normalizeOrigin(rawOrigin) {
  const trimmed = String(rawOrigin || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    return new URL(trimmed).origin;
  } catch (_err) {
    return trimmed;
  }
}

/**
 * Builds the CORS origin allowlist from CLIENT_ORIGIN (comma-separated),
 * preserving local dev origins when NODE_ENV !== 'production'.
 */
function resolveAllowedOrigins(env = process.env) {
  const source = env || {};
  const isProduction = String(source.NODE_ENV || '').trim().toLowerCase() === 'production';
  const origins = new Set();

  if (!isProduction) {
    DEFAULT_DEV_ORIGINS.forEach((origin) => origins.add(origin));
  }

  const rawClientOrigin = String(source.CLIENT_ORIGIN || '').trim();
  if (rawClientOrigin) {
    rawClientOrigin.split(',').forEach((entry) => {
      const normalized = normalizeOrigin(entry);
      if (normalized) {
        origins.add(normalized);
      }
    });
  }

  return Array.from(origins);
}

/**
 * Resolves Express `trust proxy` from TRUST_PROXY.
 * Maps 'true' to 1 hop so express-rate-limit never flags permissive trust-proxy=true.
 */
function resolveTrustProxy(env = process.env) {
  const source = env || {};
  const raw = String(source.TRUST_PROXY || '').trim();
  const isProduction = String(source.NODE_ENV || '').trim().toLowerCase() === 'production';

  if (!raw) {
    return isProduction ? 1 : false;
  }

  const lower = raw.toLowerCase();
  if (['false', '0', 'no', 'off'].includes(lower)) {
    return false;
  }
  if (['true', 'yes', 'on'].includes(lower)) {
    return 1;
  }
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    return hops > 0 ? hops : false;
  }
  if (raw.includes(',')) {
    return raw
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return raw;
}

function formatSafeErrorReason(error, fallback) {
  if (!error || typeof error !== 'object') return fallback;
  return error.code || error.message || fallback;
}

function createServerApp({
  env = process.env,
  dbPool = pool,
  testDbConnection = testConnection,
  sessionStoreFactory = createSessionStore,
  logger = console,
  exitOnMissingSecret = false,
} = {}) {
  const sourceEnv = env || {};
  const isProduction = String(sourceEnv.NODE_ENV || '').trim().toLowerCase() === 'production';

  if (!sourceEnv.SESSION_SECRET) {
    const message =
      'Missing required environment variable: SESSION_SECRET. Copy backend/.env.example to backend/.env and configure it.';
    logger.error(message);
    if (exitOnMissingSecret) {
      process.exit(1);
    }
    throw new Error(message);
  }

  const app = express();
  const defaultPort = Number(sourceEnv.PORT) || 5000;

  const trustProxySetting = resolveTrustProxy(sourceEnv);
  app.set('trust proxy', trustProxySetting);

  const allowedOrigins = resolveAllowedOrigins(sourceEnv);

  // Core middleware
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        const corsError = new Error('Origin not allowed by CORS');
        corsError.status = 403;
        return callback(corsError);
      },
      credentials: true,
    })
  );
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  const sessionStore = sessionStoreFactory(dbPool, sourceEnv);
  app.locals.sessionStore = sessionStore;

  app.use(
    session(
      buildSessionMiddlewareOptions({
        store: sessionStore,
        env: sourceEnv,
        proxy: Boolean(trustProxySetting),
      })
    )
  );

  // Serve uploaded photographs safely from backend/uploads only
  const UPLOADS_DIR = path.join(__dirname, 'uploads');
  app.use(
    '/uploads',
    express.static(UPLOADS_DIR, {
      dotfiles: 'deny',
      index: false,
      fallthrough: true,
      setHeaders(res) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  // Authentication & workspace routes
  app.use('/api/auth', authRoutes);
  app.use('/api/journeys', journeysRoutes);
  app.use('/api/memories', memoriesRoutes);
  app.get('/api/favourites', requireAuth, memoriesController.listFavourites);

  // Basic health check endpoint
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      message: 'Postcards & Pages backend is running.',
    });
  });

  // MySQL connection verification endpoint
  app.get('/api/health/db', async (req, res) => {
    try {
      await dbPool.query('SELECT 1 AS ok');
      res.json({
        status: 'ok',
        database: 'connected',
      });
    } catch (error) {
      res.status(500).json({
        status: 'error',
        database: 'disconnected',
        message: error.message || error.code || 'Unable to connect to MySQL.',
      });
    }
  });

  // Handle CORS and malformed JSON errors cleanly
  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    res.status(status).json({
      status: 'error',
      message: status === 403 ? 'CORS origin not allowed.' : 'Internal server error.',
    });
  });

  let activeServer = null;
  let isShuttingDown = false;
  let poolClosed = false;
  let storeClosed = false;
  let sigtermListener = null;
  let sigintListener = null;

  function removeShutdownHandlers() {
    if (sigtermListener) {
      process.removeListener('SIGTERM', sigtermListener);
      sigtermListener = null;
    }
    if (sigintListener) {
      process.removeListener('SIGINT', sigintListener);
      sigintListener = null;
    }
  }

  async function closeResources(serverToClose = activeServer) {
    removeShutdownHandlers();

    if (serverToClose && serverToClose.listening) {
      await new Promise((resolve) => {
        serverToClose.close(() => resolve());
        if (typeof serverToClose.closeIdleConnections === 'function') {
          serverToClose.closeIdleConnections();
        }
      });
    }
    if (serverToClose === activeServer) {
      activeServer = null;
    }

    if (!storeClosed && sessionStore && typeof sessionStore.close === 'function') {
      storeClosed = true;
      await sessionStore.close().catch(() => {});
    }

    if (!poolClosed && dbPool && typeof dbPool.end === 'function') {
      poolClosed = true;
      await dbPool.end().catch(() => {});
    }
  }

  function registerShutdownHandlers(serverInstance) {
    removeShutdownHandlers();

    const handleSignal = (signal) => {
      if (isShuttingDown) return;
      isShuttingDown = true;
      logger.log(`Received ${signal}. Shutting down server gracefully...`);
      closeResources(serverInstance)
        .then(() => {
          process.exit(0);
        })
        .catch((err) => {
          logger.error('Error during graceful shutdown:', formatSafeErrorReason(err, 'SHUTDOWN_ERROR'));
          process.exit(1);
        });
    };

    sigtermListener = () => handleSignal('SIGTERM');
    sigintListener = () => handleSignal('SIGINT');
    process.once('SIGTERM', sigtermListener);
    process.once('SIGINT', sigintListener);
  }

  async function verifyStartupDependencies() {
    try {
      await testDbConnection();
      logger.log('MySQL connection verified successfully.');
    } catch (error) {
      const reason = formatSafeErrorReason(error, 'Unable to connect to MySQL.');
      if (isProduction) {
        logger.error(`Database connection verification failed: ${reason}`);
        throw error;
      }
      logger.warn(`MySQL connection check failed: ${reason}`);
    }

    try {
      await waitForSessionStoreReady(sessionStore);
    } catch (error) {
      const reason = formatSafeErrorReason(error, 'Unable to initialize session store.');
      logger.error(`Session store initialization failed: ${reason}`);
      throw error;
    }
  }

  async function startServer(port = defaultPort) {
    await verifyStartupDependencies();

    const server = await new Promise((resolve, reject) => {
      const srv = app.listen(port);
      const onError = (err) => {
        srv.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        srv.removeListener('error', onError);
        const boundAddress = srv.address();
        const boundPort =
          boundAddress && typeof boundAddress === 'object' ? boundAddress.port : port;
        logger.log(`Server listening on http://localhost:${boundPort}`);
        resolve(srv);
      };
      srv.once('error', onError);
      srv.once('listening', onListening);
    });

    activeServer = server;
    registerShutdownHandlers(server);
    return server;
  }

  app.startServer = startServer;
  app.closeResources = closeResources;
  app.resolveAllowedOrigins = resolveAllowedOrigins;
  app.resolveTrustProxy = resolveTrustProxy;

  return app;
}

const app = createServerApp({
  exitOnMissingSecret: require.main === module,
});

if (require.main === module) {
  app.startServer().catch((err) => {
    const reason = formatSafeErrorReason(err, 'Startup failed.');
    console.error(`Backend startup aborted: ${reason}`);
    app
      .closeResources()
      .catch(() => {})
      .finally(() => {
        process.exit(1);
      });
  });
}

app.createServerApp = createServerApp;
app.resolveAllowedOrigins = resolveAllowedOrigins;
app.resolveTrustProxy = resolveTrustProxy;

module.exports = app;
