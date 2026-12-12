const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const bcrypt = require('bcrypt');

const backendRoot = path.resolve(__dirname, '..');
require(path.join(backendRoot, 'node_modules/dotenv')).config({
  path: path.join(backendRoot, '.env'),
});

const { pool, buildDbConfig } = require(path.join(backendRoot, 'config/db'));
const {
  SESSION_COOKIE_NAME,
  getSessionCookieOptions,
  getSessionClearCookieOptions,
  createSessionStore,
  waitForSessionStoreReady,
} = require(path.join(backendRoot, 'config/session'));

const TEST_USER_EMAIL = 'temp.stage1.session@example.com';
const TEST_USER_PASSWORD = 'Stage1Test!Password';

function extractCookieValue(setCookieHeaders, cookieName) {
  for (const header of setCookieHeaders) {
    const firstSegment = String(header || '').split(';')[0];
    const eqIndex = firstSegment.indexOf('=');
    if (eqIndex > 0) {
      const name = firstSegment.slice(0, eqIndex).trim();
      const value = firstSegment.slice(eqIndex + 1).trim();
      if (name === cookieName) {
        return { value, rawHeader: header };
      }
    }
  }
  return null;
}

function getSetCookies(res) {
  if (typeof res.headers.getSetCookie === 'function') {
    return res.headers.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

async function waitForHealth(port) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health/db`);
      if (res.ok) {
        const data = await res.json();
        if (data.database === 'connected') return;
      }
    } catch (_err) {
      // Retry until server binds
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for backend health on port ${port}`);
}

function spawnBackendServer(extraEnv = {}) {
  const proc = spawn(process.execPath, [path.join(backendRoot, 'server.js')], {
    env: Object.assign({}, process.env, extraEnv),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  proc.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  proc.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });
  return {
    proc,
    getLogs: () => logs,
    stop: async () => {
      if (proc.exitCode === null && !proc.killed) {
        proc.kill('SIGTERM');
        await new Promise((resolve) => {
          proc.once('exit', resolve);
          setTimeout(resolve, 2000);
        });
      }
    },
  };
}

async function runImportDoesNotBindPortTest() {
  const script = `
    const assert = require('node:assert/strict');
    const net = require('node:net');
    const app = require(${JSON.stringify(path.join(backendRoot, 'server.js'))});
    assert.equal(typeof app, 'function');
    assert.equal(typeof app.use, 'function');
    assert.equal(typeof app.startServer, 'function');
    assert.equal(typeof app.closeResources, 'function');
    const probe = net.createServer();
    probe.listen(Number(process.env.PORT), '127.0.0.1', async () => {
      probe.close(async () => {
        await app.closeResources();
        console.log('IMPORT_NO_LISTEN_OK');
      });
    });
  `;

  const result = await new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['-e', script], {
      env: Object.assign({}, process.env, {
        PORT: '5091',
        NODE_ENV: 'test',
        SESSION_SECRET: process.env.SESSION_SECRET || 'stage1-test-secret',
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    proc.stdout.on('data', (c) => { out += c.toString(); });
    proc.stderr.on('data', (c) => { err += c.toString(); });
    proc.once('exit', (code) => {
      if (code === 0 && out.includes('IMPORT_NO_LISTEN_OK')) {
        resolve();
      } else {
        reject(new Error(`Import check failed (code=${code}): ${out}\n${err}`));
      }
    });
  });

  return result;
}

function runConfigUnitTests() {
  // 1. db.js config builder (XAMPP default vs managed URI + SSL)
  const localCfg = buildDbConfig({
    DB_HOST: 'localhost',
    DB_PORT: '3306',
    DB_USER: 'root',
    DB_PASSWORD: '',
    DB_NAME: 'postcards_pages',
  });
  assert.equal(localCfg.host, 'localhost');
  assert.equal(localCfg.port, 3306);
  assert.equal(localCfg.user, 'root');
  assert.equal(localCfg.database, 'postcards_pages');
  assert.equal(localCfg.connectionLimit, 10);
  assert.equal(localCfg.enableKeepAlive, true);
  assert.equal(localCfg.ssl, undefined);

  const managedCfg = buildDbConfig({
    DATABASE_URL: 'mysql://appuser:s%40cret@db.railway.internal:3307/postcards_prod?ssl-mode=REQUIRED',
    DB_CONNECTION_LIMIT: '15',
    DB_SSL_REJECT_UNAUTHORIZED: 'true',
    DB_SSL_CA: '-----BEGIN CERTIFICATE-----\\nABC\\n-----END CERTIFICATE-----',
  });
  assert.equal(managedCfg.host, 'db.railway.internal');
  assert.equal(managedCfg.port, 3307);
  assert.equal(managedCfg.user, 'appuser');
  assert.equal(managedCfg.password, 's@cret');
  assert.equal(managedCfg.database, 'postcards_prod');
  assert.equal(managedCfg.connectionLimit, 15);
  assert.equal(managedCfg.ssl.rejectUnauthorized, true);
  assert.equal(managedCfg.ssl.ca, '-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----');

  // 2. Session cookie config
  const devCookies = getSessionCookieOptions({ NODE_ENV: 'development' });
  assert.equal(devCookies.secure, false);
  assert.equal(devCookies.sameSite, 'lax');
  assert.equal(devCookies.httpOnly, true);

  const testCookies = getSessionCookieOptions({ NODE_ENV: 'test' });
  assert.equal(testCookies.secure, false);

  const prodCookies = getSessionCookieOptions({ NODE_ENV: 'production' });
  assert.equal(prodCookies.secure, true);
  assert.equal(prodCookies.sameSite, 'lax');
  assert.deepEqual(getSessionClearCookieOptions({ NODE_ENV: 'production' }), prodCookies);

  const sameSiteNoneCookies = getSessionCookieOptions({
    NODE_ENV: 'development',
    COOKIE_SAMESITE: 'none',
    COOKIE_SECURE: 'false',
  });
  assert.equal(sameSiteNoneCookies.sameSite, 'none');
  assert.equal(sameSiteNoneCookies.secure, true);

  // 3. Trust proxy & CORS origin helpers from server.js
  const app = require(path.join(backendRoot, 'server.js'));
  assert.equal(app.resolveTrustProxy({ NODE_ENV: 'development' }), false);
  assert.equal(app.resolveTrustProxy({ NODE_ENV: 'production' }), 1);
  assert.equal(app.resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: 'true' }), 1);
  assert.equal(app.resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: '2' }), 2);

  const devOrigins = app.resolveAllowedOrigins({ NODE_ENV: 'development' });
  assert.ok(devOrigins.includes('http://localhost:5500'));
  assert.ok(devOrigins.includes('http://127.0.0.1:5500'));

  const prodOrigins = app.resolveAllowedOrigins({
    NODE_ENV: 'production',
    CLIENT_ORIGIN: 'https://postcards.vercel.app/, https://custom.postcards.example',
  });
  assert.deepEqual(prodOrigins, [
    'https://postcards.vercel.app',
    'https://custom.postcards.example',
  ]);
}

async function seedVerifiedUser() {
  await pool.execute('DELETE FROM users WHERE email = ?', [TEST_USER_EMAIL]);
  const hash = await bcrypt.hash(TEST_USER_PASSWORD, 10);
  const [res] = await pool.execute(
    `INSERT INTO users (full_name, email, password_hash, email_verified, email_verified_at)
     VALUES (?, ?, ?, 1, UTC_TIMESTAMP())`,
    ['Stage 1 Tester', TEST_USER_EMAIL, hash]
  );
  await pool.execute('INSERT INTO user_preferences (user_id) VALUES (?)', [res.insertId]);
  return res.insertId;
}

async function cleanupTestUserAndSessions(sessionIdValue) {
  await pool.execute('DELETE FROM users WHERE email = ?', [TEST_USER_EMAIL]);
  if (sessionIdValue) {
    await pool.execute('DELETE FROM sessions WHERE session_id LIKE ?', [`%${sessionIdValue.slice(2, 20)}%`]).catch(() => {});
  }
}

async function runNpmStartAndSessionPersistenceTest() {
  const userId = await seedVerifiedUser();
  let capturedCookie = null;

  // Test `npm start` on port 5092
  const npmProc =
    process.platform === 'win32'
      ? spawn(process.env.ComSpec || 'cmd.exe', ['/c', 'npm', 'start'], {
          cwd: backendRoot,
          env: Object.assign({}, process.env, { PORT: '5092', NODE_ENV: 'development' }),
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : spawn('npm', ['start'], {
          cwd: backendRoot,
          env: Object.assign({}, process.env, { PORT: '5092', NODE_ENV: 'development' }),
          stdio: ['ignore', 'pipe', 'pipe'],
        });

  try {
    await waitForHealth(5092);

    const healthRes = await fetch('http://127.0.0.1:5092/api/health');
    assert.equal(healthRes.status, 200);
    const dbHealthRes = await fetch('http://127.0.0.1:5092/api/health/db');
    assert.equal(dbHealthRes.status, 200);
    const dbHealth = await dbHealthRes.json();
    assert.equal(dbHealth.database, 'connected');

    // Login against instance #1
    const loginRes = await fetch('http://127.0.0.1:5092/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5500',
      },
      body: JSON.stringify({
        email: TEST_USER_EMAIL,
        password: TEST_USER_PASSWORD,
      }),
    });
    assert.equal(loginRes.status, 200);
    capturedCookie = extractCookieValue(getSetCookies(loginRes), SESSION_COOKIE_NAME);
    assert.ok(capturedCookie && capturedCookie.value, 'Login should set postcards.sid');
    assert.ok(/HttpOnly/i.test(capturedCookie.rawHeader));
    assert.ok(!/;\s*Secure/i.test(capturedCookie.rawHeader), 'Dev HTTP cookie should not have Secure flag');

    // Verify row exists in MySQL sessions table
    const [sessionRows] = await pool.query(
      'SELECT session_id, data FROM sessions WHERE data LIKE ?',
      [`%"userId":${userId}%`]
    );
    assert.ok(sessionRows.length >= 1, 'Session must be persisted in MySQL sessions table');
  } finally {
    if (npmProc.exitCode === null && !npmProc.killed) {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(npmProc.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        npmProc.kill('SIGTERM');
      }
      await new Promise((resolve) => {
        npmProc.once('exit', resolve);
        setTimeout(resolve, 2000);
      });
    }
  }

  // Start a completely new backend instance on port 5093 and reuse the same session cookie
  const server2 = spawnBackendServer({ PORT: '5093', NODE_ENV: 'development' });
  try {
    await waitForHealth(5093);

    const meRes = await fetch('http://127.0.0.1:5093/api/auth/me', {
      headers: {
        Origin: 'http://localhost:5500',
        Cookie: `${SESSION_COOKIE_NAME}=${capturedCookie.value}`,
      },
    });
    assert.equal(meRes.status, 200, 'Session must persist across server restarts via MySQL store');
    const meData = await meRes.json();
    assert.equal(meData.user.email, TEST_USER_EMAIL);

    // Logout clears session from store and cookie
    const logoutRes = await fetch('http://127.0.0.1:5093/api/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5500',
        Cookie: `${SESSION_COOKIE_NAME}=${capturedCookie.value}`,
      },
    });
    assert.equal(logoutRes.status, 200);
    const cleared = extractCookieValue(getSetCookies(logoutRes), SESSION_COOKIE_NAME);
    assert.ok(cleared, 'Logout should send Set-Cookie clearing postcards.sid');

    const afterLogoutMe = await fetch('http://127.0.0.1:5093/api/auth/me', {
      headers: {
        Origin: 'http://localhost:5500',
        Cookie: `${SESSION_COOKIE_NAME}=${capturedCookie.value}`,
      },
    });
    assert.equal(afterLogoutMe.status, 401);
  } finally {
    await server2.stop();
    await cleanupTestUserAndSessions(capturedCookie ? capturedCookie.value : null);
  }
}

async function runProductionCorsProxyAndRateLimitTest() {
  await seedVerifiedUser();
  const prodServer = spawnBackendServer({
    PORT: '5094',
    NODE_ENV: 'production',
    CLIENT_ORIGIN: 'https://postcards.vercel.app,https://custom.postcards.example',
    TRUST_PROXY: '1',
    EMAIL_TEST_TRANSPORT: 'json',
  });

  try {
    await waitForHealth(5094);

    // Allowed production origin
    const allowedRes = await fetch('http://127.0.0.1:5094/api/health', {
      headers: { Origin: 'https://postcards.vercel.app' },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'https://postcards.vercel.app');
    assert.equal(allowedRes.headers.get('access-control-allow-credentials'), 'true');

    // Localhost dev origin blocked in production when not in CLIENT_ORIGIN
    const blockedDevRes = await fetch('http://127.0.0.1:5094/api/health', {
      headers: { Origin: 'http://localhost:5500' },
    });
    assert.equal(blockedDevRes.status, 403);

    // Arbitrary external origin blocked
    const blockedEvilRes = await fetch('http://127.0.0.1:5094/api/health', {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedEvilRes.status, 403);

    // Secure cookie behind HTTPS reverse proxy
    const loginRes = await fetch('http://127.0.0.1:5094/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://postcards.vercel.app',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '203.0.113.10',
      },
      body: JSON.stringify({
        email: TEST_USER_EMAIL,
        password: TEST_USER_PASSWORD,
      }),
    });
    assert.equal(loginRes.status, 200);
    const prodCookie = extractCookieValue(getSetCookies(loginRes), SESSION_COOKIE_NAME);
    assert.ok(prodCookie && prodCookie.value, 'Production login behind HTTPS proxy must set Secure cookie');
    assert.ok(/;\s*Secure/i.test(prodCookie.rawHeader));
    assert.ok(/SameSite=Lax/i.test(prodCookie.rawHeader));
    assert.ok(/HttpOnly/i.test(prodCookie.rawHeader));

    // Logout must clear with matching Secure & SameSite=Lax attributes
    const logoutRes = await fetch('http://127.0.0.1:5094/api/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'https://postcards.vercel.app',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '203.0.113.10',
        Cookie: `${SESSION_COOKIE_NAME}=${prodCookie.value}`,
      },
    });
    assert.equal(logoutRes.status, 200);
    const cleared = extractCookieValue(getSetCookies(logoutRes), SESSION_COOKIE_NAME);
    assert.ok(cleared);
    assert.ok(/;\s*Secure/i.test(cleared.rawHeader));
    assert.ok(/SameSite=Lax/i.test(cleared.rawHeader));

    // Proxy-aware rate limiter: 8 requests from IP A trigger 429 on 9th, while IP B still gets 200
    for (let i = 0; i < 8; i += 1) {
      const r = await fetch('http://127.0.0.1:5094/api/auth/resend-verification', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://postcards.vercel.app',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-For': '203.0.113.11',
        },
        body: JSON.stringify({ email: 'nobody.stage1@example.com' }),
      });
      assert.equal(r.status, 200);
    }

    const limitedRes = await fetch('http://127.0.0.1:5094/api/auth/resend-verification', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://postcards.vercel.app',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '203.0.113.11',
      },
      body: JSON.stringify({ email: 'nobody.stage1@example.com' }),
    });
    assert.equal(limitedRes.status, 429);

    const otherIpRes = await fetch('http://127.0.0.1:5094/api/auth/resend-verification', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://postcards.vercel.app',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '203.0.113.12',
      },
      body: JSON.stringify({ email: 'nobody.stage1@example.com' }),
    });
    assert.equal(otherIpRes.status, 200);
  } finally {
    await prodServer.stop();
    await cleanupTestUserAndSessions();
  }
}

async function runStartupReadinessAndShutdownTests() {
  const serverModule = require(path.join(backendRoot, 'server.js'));
  const sessionSrc = fs.readFileSync(path.join(backendRoot, 'config/session.js'), 'utf8');
  assert.equal(
    sessionSrc.includes('_expirationInterval'),
    false,
    'session.js must not access private _expirationInterval property'
  );

  // 1. Server must not begin listening until sessionStore.onReady() resolves
  {
    const events = [];
    let poolEndCount = 0;
    let storeCloseCount = 0;
    const mockPool = {
      async query() {
        return [[{ ok: 1 }]];
      },
      async end() {
        poolEndCount += 1;
      },
    };
    const mockStoreFactory = () => ({
      on(evt, fn) {},
      get(sid, cb) { cb && cb(null, null); },
      set(sid, sess, cb) { cb && cb(null); },
      destroy(sid, cb) { cb && cb(null); },
      onReady() {
        return new Promise((resolve) => {
          setTimeout(() => {
            events.push('store_ready');
            resolve();
          }, 40);
        });
      },
      async close() {
        storeCloseCount += 1;
        // Must not close shared pool
        assert.equal(poolEndCount, 0);
      },
    });

    const app = serverModule.createServerApp({
      env: {
        NODE_ENV: 'production',
        SESSION_SECRET: 'stage1-readiness-secret',
        CLIENT_ORIGIN: 'https://postcards.vercel.app',
      },
      dbPool: mockPool,
      testDbConnection: async () => {
        events.push('db_verified');
      },
      sessionStoreFactory: mockStoreFactory,
      logger: { log() {}, warn() {}, error() {} },
    });

    const origListen = app.listen.bind(app);
    app.listen = (...args) => {
      events.push('listen_called');
      return origListen(...args);
    };

    const srv = await app.startServer(0);
    assert.ok(srv.listening, 'Server should be listening after readiness resolves');
    assert.deepEqual(events, ['db_verified', 'store_ready', 'listen_called']);

    // Graceful shutdown: closes HTTP server, calls store.close(), calls pool.end() once
    await app.closeResources();
    await app.closeResources();
    assert.equal(srv.listening, false);
    assert.equal(storeCloseCount, 1);
    assert.equal(poolEndCount, 1, 'pool.end() must be called exactly once');
  }

  // 2. Session store initialization failure must prevent server from starting
  {
    let listenCalled = false;
    let poolEndCount = 0;
    const loggedErrors = [];
    const mockPool = {
      async end() {
        poolEndCount += 1;
      },
    };
    const failingStoreFactory = () => ({
      on() {},
      get(_s, cb) { cb && cb(null, null); },
      set(_s, _d, cb) { cb && cb(null); },
      destroy(_s, cb) { cb && cb(null); },
      onReady() {
        return Promise.reject(Object.assign(new Error('CREATE command denied'), { code: 'ER_TABLEACCESS_DENIED_ERROR' }));
      },
      async close() {},
    });

    const app = serverModule.createServerApp({
      env: {
        NODE_ENV: 'production',
        SESSION_SECRET: 'stage1-fail-store-secret',
        CLIENT_ORIGIN: 'https://postcards.vercel.app',
      },
      dbPool: mockPool,
      testDbConnection: async () => {},
      sessionStoreFactory: failingStoreFactory,
      logger: {
        log() {},
        warn() {},
        error: (...args) => loggedErrors.push(args.join(' ')),
      },
    });
    app.listen = () => {
      listenCalled = true;
      throw new Error('listen() must not be called when sessionStore.onReady() fails');
    };

    await assert.rejects(() => app.startServer(0), /CREATE command denied/);
    assert.equal(listenCalled, false);
    assert.ok(loggedErrors.some((msg) => msg.includes('ER_TABLEACCESS_DENIED_ERROR')));
    await app.closeResources();
    assert.equal(poolEndCount, 1);
  }

  // 3. Database connection failure in production prevents server from starting & exits non-zero in real process
  {
    let listenCalled = false;
    const app = serverModule.createServerApp({
      env: {
        NODE_ENV: 'production',
        SESSION_SECRET: 'stage1-db-fail-secret',
        CLIENT_ORIGIN: 'https://postcards.vercel.app',
      },
      dbPool: { async end() {} },
      testDbConnection: async () => {
        const err = new Error('Connection refused');
        err.code = 'ECONNREFUSED';
        throw err;
      },
      sessionStoreFactory: () => ({
        on() {},
        get(_s, cb) { cb && cb(null, null); },
        set(_s, _d, cb) { cb && cb(null); },
        destroy(_s, cb) { cb && cb(null); },
        onReady: () => Promise.resolve(),
        async close() {},
      }),
      logger: { log() {}, warn() {}, error() {} },
    });
    app.listen = () => {
      listenCalled = true;
      throw new Error('listen() must not be called when DB check fails');
    };
    await assert.rejects(() => app.startServer(0), /Connection refused/);
    assert.equal(listenCalled, false);
    await app.closeResources();

    // Real child process test with unreachable MySQL port in production mode
    const childResult = await new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(backendRoot, 'server.js')], {
        env: Object.assign({}, process.env, {
          NODE_ENV: 'production',
          PORT: '5096',
          DB_HOST: '127.0.0.1',
          DB_PORT: '59999',
          DB_PASSWORD: 'do_not_leak_this_db_password',
          SESSION_SECRET: 'do_not_leak_this_session_secret',
          CLIENT_ORIGIN: 'https://postcards.vercel.app',
          DATABASE_URL: '',
          MYSQL_URL: '',
        }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (c) => { output += c.toString(); });
      child.stderr.on('data', (c) => { output += c.toString(); });
      child.once('exit', (code) => resolve({ code, output }));
    });

    assert.notEqual(childResult.code, 0, 'Production server must exit non-zero when DB is unreachable');
    assert.equal(childResult.output.includes('Server listening'), false);
    assert.equal(childResult.output.includes('do_not_leak_this_db_password'), false);
    assert.equal(childResult.output.includes('do_not_leak_this_session_secret'), false);
  }

  // 4. Shared MySQL pool stays open after sessionStore.close() (endConnectionOnClose=false)
  {
    const store = createSessionStore(pool, { NODE_ENV: 'test' });
    await waitForSessionStoreReady(store);
    await store.close();
    const [rows] = await pool.query('SELECT 1 AS ok');
    assert.equal(rows[0].ok, 1, 'Shared pool must remain open after sessionStore.close()');
  }
}

async function main() {
  try {
    await runImportDoesNotBindPortTest();
    console.log('PASS [1]: Importing backend/server.js exports app without binding a listening port');

    runConfigUnitTests();
    console.log('PASS [2]: DB config (URI/SSL/XAMPP), session cookie flags, trust proxy, and CORS origin helpers verified');

    await runStartupReadinessAndShutdownTests();
    console.log('PASS [3]: Startup readiness order, store/DB failure exit behavior, and shared pool close semantics verified');

    await runNpmStartAndSessionPersistenceTest();
    console.log('PASS [4]: npm start, XAMPP DB health, MySQL session persistence across restarts, and cookie clearing verified');

    await runProductionCorsProxyAndRateLimitTest();
    console.log('PASS [5]: Production CORS, trust proxy, Secure cookies, and proxy-aware rate limiting verified');

    console.log('ALL_STAGE1_BACKEND_PREP_TESTS_PASSED (5/5)');
  } finally {
    const app = require(path.join(backendRoot, 'server.js'));
    await app.closeResources();
  }
}

main().catch((err) => {
  console.error('STAGE1_TEST_FAILED:', err);
  process.exit(1);
});
