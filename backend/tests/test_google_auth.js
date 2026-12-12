const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const { OAuth2Client } = require('google-auth-library');

const backendRoot = path.resolve(__dirname, '..');
require(path.join(backendRoot, 'node_modules/dotenv')).config({
  path: path.join(backendRoot, '.env'),
  quiet: true,
});

const { pool } = require(path.join(backendRoot, 'config/db'));
const { createEmailService } = require(path.join(backendRoot, 'services/emailService'));
const {
  createGoogleAuthService,
  GoogleAuthServiceError,
  resolveGoogleConfig,
  GOOGLE_OAUTH_STATE_TTL_MS,
} = require(path.join(backendRoot, 'services/googleAuthService'));
const { createAuthController } = require(path.join(backendRoot, 'controllers/authController'));
const { createAuthRouter } = require(path.join(backendRoot, 'routes/authRoutes'));
const { createAuthRateLimiters } = require(
  path.join(backendRoot, 'middleware/rateLimitMiddleware')
);

const TEST_PORT = 5075;
const BASE_URL = `http://localhost:${TEST_PORT}`;

const TEST_CLIENT_ID = 'mock-google-client-id-12345.apps.googleusercontent.com';
const TEST_CLIENT_SECRET = 'mock-google-client-secret-never-logged';
const TEST_CALLBACK_URL = 'http://localhost:5000/api/auth/google/callback';

const EMAIL_GOOGLE_NEW = 'temp.google.new@example.com';
const EMAIL_GOOGLE_FALLBACK_NAME = 'temp.google.noname@example.com';
const EMAIL_VERIFIED_LINK = 'temp.google.linkverified@example.com';
const EMAIL_UNVERIFIED_BLOCK = 'temp.google.unverified@example.com';
const EMAIL_CONFLICT = 'temp.google.conflict@example.com';
const EMAIL_RACE = 'temp.google.race@example.com';
const EMAIL_PWD_REGRESSION = 'temp.google.pwdreg@example.com';

const ALL_TEMP_EMAILS = [
  EMAIL_GOOGLE_NEW,
  EMAIL_GOOGLE_FALLBACK_NAME,
  EMAIL_VERIFIED_LINK,
  EMAIL_UNVERIFIED_BLOCK,
  EMAIL_CONFLICT,
  EMAIL_RACE,
  EMAIL_PWD_REGRESSION,
];

function createCookieClient() {
  const jar = new Map();

  async function request(method, urlPath, body, { redirect = 'manual' } = {}) {
    const headers = { Accept: 'application/json' };
    if (jar.size > 0) {
      headers.Cookie = Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }
    const opts = { method, headers, redirect };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }

    const res = await fetch(`${BASE_URL}${urlPath}`, opts);
    const setCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie')]
          : [];

    for (const sc of setCookies) {
      const first = sc.split(';')[0];
      const eq = first.indexOf('=');
      if (eq > 0) {
        const k = first.slice(0, eq).trim();
        const v = first.slice(eq + 1).trim();
        if (!v || /Expires=Thu, 01 Jan 1970/i.test(sc) || /Max-Age=0/i.test(sc)) {
          jar.delete(k);
        } else {
          jar.set(k, v);
        }
      }
    }

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_err) {
      data = text;
    }

    return {
      status: res.status,
      location: res.headers.get('location') || '',
      data,
      setCookies,
      sid: jar.get('postcards.sid') || '',
      hasSessionCookie: jar.has('postcards.sid'),
    };
  }

  return {
    jar,
    get: (p, opts) => request('GET', p, undefined, opts),
    post: (p, b, opts) => request('POST', p, b, opts),
  };
}

async function cleanupTempUsers() {
  const placeholders = ALL_TEMP_EMAILS.map(() => '?').join(', ');
  await pool.execute(`DELETE FROM users WHERE email IN (${placeholders})`, ALL_TEMP_EMAILS);
}

async function main() {
  const [preUserRows] = await pool.query(
    `SELECT id, email, google_sub, email_verified, SHA2(password_hash, 256) AS pwd_fp
     FROM users
     WHERE email NOT IN (${ALL_TEMP_EMAILS.map(() => '?').join(', ')})
     ORDER BY id ASC`,
    ALL_TEMP_EMAILS
  );
  const [preCounts] = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM journeys) AS journeys_cnt,
      (SELECT COUNT(*) FROM memories) AS memories_cnt,
      (SELECT COUNT(*) FROM memory_photos) AS photos_cnt,
      (SELECT COUNT(*) FROM favourites) AS favs_cnt
  `);

  await cleanupTempUsers();

  // Map auth codes issued in tests -> mock behavior for getToken / verifyIdToken
  const codeScenarios = new Map();
  const capturedTokenCalls = [];
  const capturedLogs = [];
  const originalConsoleError = console.error;
  console.error = (...args) => {
    capturedLogs.push(args.map((a) => String(a)).join(' '));
  };

  function makeMockOAuthClient({ clientId, clientSecret, redirectUri }) {
    const realClient = new OAuth2Client({ clientId, clientSecret, redirectUri });

    return {
      generateCodeVerifierAsync: () => realClient.generateCodeVerifierAsync(),
      generateAuthUrl: (opts) => realClient.generateAuthUrl(opts),
      async getToken(opts) {
        capturedTokenCalls.push({
          code: opts.code,
          codeVerifier: opts.codeVerifier,
          redirect_uri: opts.redirect_uri,
        });
        const scenario = codeScenarios.get(opts.code);
        if (!scenario) {
          throw new Error('Invalid authorization code');
        }
        if (scenario.throwOnGetToken) {
          throw new Error('Simulated Google token exchange failure');
        }
        if (scenario.expectedCodeVerifier && opts.codeVerifier !== scenario.expectedCodeVerifier) {
          throw new Error('PKCE verifier mismatch');
        }
        if (scenario.omitIdToken) {
          return { tokens: { access_token: 'mock-access-only' }, res: null };
        }
        return {
          tokens: {
            id_token: scenario.idToken || `mock-id-token-for-${opts.code}`,
            access_token: 'mock-access-token-never-logged',
          },
          res: null,
        };
      },
      async verifyIdToken({ idToken, audience }) {
        assert.equal(audience, TEST_CLIENT_ID);
        const scenario = Array.from(codeScenarios.values()).find(
          (item) => (item.idToken || '') === idToken || idToken.endsWith(item.codeKey || '__none__')
        );
        if (!scenario || scenario.throwOnVerifyIdToken) {
          throw new Error('Invalid ID token signature');
        }
        return {
          getPayload() {
            return scenario.payload;
          },
        };
      },
    };
  }

  const sentEmails = [];
  const mockEmailService = createEmailService({
    env: {
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: '465',
      SMTP_SECURE: 'true',
      SMTP_USER: 'mock@gmail.com',
      SMTP_APP_PASSWORD: 'mock-smtp-password',
      EMAIL_FROM: 'Postcards & Pages <mock@gmail.com>',
      FRONTEND_BASE_URL: 'http://localhost:5500',
      EMAIL_VERIFICATION_TTL_MINUTES: '1440',
    },
    nodemailerLib: {
      createTransport() {
        return {
          async sendMail(mail) {
            sentEmails.push(mail);
            return { messageId: `<mock-mail-${sentEmails.length}@test>` };
          },
          close() {},
        };
      },
    },
  });

  const mockGoogleAuthService = createGoogleAuthService({
    env: {
      GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: TEST_CLIENT_SECRET,
      GOOGLE_CALLBACK_URL: TEST_CALLBACK_URL,
      FRONTEND_BASE_URL: 'http://localhost:5500',
      BACKEND_BASE_URL: 'http://localhost:5000',
    },
    oauthClientFactory: makeMockOAuthClient,
  });

  const controller = createAuthController({
    emailService: mockEmailService,
    googleAuthService: mockGoogleAuthService,
    dbPool: pool,
  });

  const app = express();
  app.use(express.json());
  app.use(
    session({
      name: 'postcards.sid',
      secret: 'test-google-oauth-session-secret',
      resave: false,
      saveUninitialized: false,
      cookie: {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
      },
    })
  );

  // Test-only endpoint strictly on ephemeral in-memory server to inspect/backdate OAuth session state
  let lastCreatedSessionRef = null;
  app.use((req, _res, next) => {
    if (req.session) {
      lastCreatedSessionRef = req.session;
    }
    next();
  });

  app.use(
    '/api/auth',
    createAuthRouter({
      controller,
      limiters: createAuthRateLimiters(),
    })
  );

  // Unconfigured service test server setup (shared mount checks)
  const unconfiguredGoogleService = createGoogleAuthService({
    env: {
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_CALLBACK_URL: TEST_CALLBACK_URL,
      FRONTEND_BASE_URL: 'http://localhost:5500',
    },
  });
  const unconfiguredController = createAuthController({
    emailService: mockEmailService,
    googleAuthService: unconfiguredGoogleService,
    dbPool: pool,
  });
  app.get('/api/auth-unconfigured/google', unconfiguredController.googleAuthStart);

  const server = await new Promise((resolve) => {
    const s = app.listen(TEST_PORT, () => resolve(s));
  });

  let passed = 0;
  function pass(label) {
    passed += 1;
    console.log(`PASS [${passed}]: ${label}`);
  }

  try {
    // 1. Google configuration missing or invalid checks
    assert.throws(
      () => resolveGoogleConfig({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: 'sec' }),
      (err) => err instanceof GoogleAuthServiceError && err.code === 'GOOGLE_NOT_CONFIGURED'
    );
    assert.throws(
      () =>
        resolveGoogleConfig({
          GOOGLE_CLIENT_ID: 'id',
          GOOGLE_CLIENT_SECRET: 'sec',
          GOOGLE_CALLBACK_URL: 'ftp://invalid-scheme/callback',
        }),
      (err) => err instanceof GoogleAuthServiceError && err.code === 'GOOGLE_NOT_CONFIGURED'
    );
    const unconfClient = createCookieClient();
    const unconfRes = await unconfClient.get('/api/auth-unconfigured/google');
    assert.equal(unconfRes.status, 302);
    assert.equal(
      unconfRes.location,
      'http://localhost:5500/frontend/pages/login.html?googleError=google_not_configured'
    );
    pass('Missing/invalid Google OAuth config safely errors & redirects with google_not_configured');

    // 2. OAuth initiation, authorization URL params, state/nonce/PKCE generation
    const clientA = createCookieClient();
    const startA = await clientA.get('/api/auth/google');
    assert.equal(startA.status, 302);
    assert.ok(startA.hasSessionCookie, 'GET /api/auth/google must set postcards.sid session cookie');
    assert.ok(
      startA.setCookies.some((c) => /HttpOnly/i.test(c) && /SameSite=Lax/i.test(c)),
      'Session cookie must preserve httpOnly and sameSite=lax'
    );
    const urlA = new URL(startA.location);
    assert.equal(`${urlA.origin}${urlA.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(urlA.searchParams.get('client_id'), TEST_CLIENT_ID);
    assert.equal(urlA.searchParams.get('redirect_uri'), TEST_CALLBACK_URL);
    assert.equal(urlA.searchParams.get('response_type'), 'code');
    assert.equal(urlA.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(urlA.searchParams.get('scope'), 'openid email profile');

    const stateA = urlA.searchParams.get('state');
    const nonceA = urlA.searchParams.get('nonce');
    const challengeA = urlA.searchParams.get('code_challenge');
    assert.ok(stateA && stateA.length >= 32, 'state must be cryptographically random');
    assert.ok(nonceA && nonceA.length >= 32, 'nonce must be cryptographically random');
    assert.ok(challengeA && challengeA.length >= 40, 'PKCE code_challenge must be present');

    const storedOAuthA = { ...lastCreatedSessionRef.googleOAuth };
    assert.equal(storedOAuthA.state, stateA);
    assert.equal(storedOAuthA.nonce, nonceA);
    assert.ok(storedOAuthA.codeVerifier && storedOAuthA.codeVerifier !== challengeA);
    const expectedS256 = crypto
      .createHash('sha256')
      .update(storedOAuthA.codeVerifier)
      .digest('base64url');
    assert.equal(challengeA, expectedS256, 'code_challenge must equal SHA-256 base64url of codeVerifier');

    const clientB = createCookieClient();
    const startB = await clientB.get('/api/auth/google');
    const urlB = new URL(startB.location);
    assert.notEqual(urlB.searchParams.get('state'), stateA);
    assert.notEqual(urlB.searchParams.get('nonce'), nonceA);
    assert.notEqual(urlB.searchParams.get('code_challenge'), challengeA);
    pass('OAuth initiation generates unique state, nonce, S256 PKCE, and exact scope/redirect_uri');

    // 3. Missing & mismatched state
    const noSessionClient = createCookieClient();
    const missingStateRes = await noSessionClient.get('/api/auth/google/callback?code=any');
    assert.equal(missingStateRes.status, 302);
    assert.equal(
      missingStateRes.location,
      'http://localhost:5500/frontend/pages/login.html?googleError=google_invalid_state'
    );
    assert.equal(missingStateRes.hasSessionCookie, false);

    const mismatchRes = await clientB.get(
      '/api/auth/google/callback?code=any&state=totally_wrong_state'
    );
    assert.equal(mismatchRes.status, 302);
    assert.equal(
      mismatchRes.location,
      'http://localhost:5500/frontend/pages/login.html?googleError=google_invalid_state'
    );
    pass('Missing and mismatched state reject with google_invalid_state and no session');

    // 4. Cancellation error from Google
    const cancelClient = createCookieClient();
    await cancelClient.get('/api/auth/google');
    const cancelRes = await cancelClient.get('/api/auth/google/callback?error=access_denied');
    assert.equal(cancelRes.status, 302);
    assert.equal(
      cancelRes.location,
      'http://localhost:5500/frontend/pages/login.html?googleError=google_cancelled'
    );
    assert.equal((await cancelClient.get('/api/auth/me')).status, 401);
    pass('Google cancellation redirects safely with google_cancelled and creates no session');

    // 5. Expired OAuth state
    const expiredClient = createCookieClient();
    const expiredStart = await expiredClient.get('/api/auth/google');
    const expiredState = new URL(expiredStart.location).searchParams.get('state');
    lastCreatedSessionRef.googleOAuth.createdAt = Date.now() - GOOGLE_OAUTH_STATE_TTL_MS - 5000;
    await new Promise((r) => lastCreatedSessionRef.save(r));
    const expiredRes = await expiredClient.get(
      `/api/auth/google/callback?code=any&state=${encodeURIComponent(expiredState)}`
    );
    assert.equal(expiredRes.status, 302);
    assert.equal(
      expiredRes.location,
      'http://localhost:5500/frontend/pages/login.html?googleError=google_expired'
    );
    pass('Expired OAuth state rejects with google_expired');

    // 6. Invalid ID token, invalid iss/aud, and wrong nonce
    const badTokenCases = [
      { name: 'failed verifyIdToken', throwOnVerifyIdToken: true },
      { name: 'missing id_token', omitIdToken: true },
      {
        name: 'invalid issuer',
        makePayload: (nonce) => ({
          iss: 'https://evil.example.com',
          aud: TEST_CLIENT_ID,
          sub: 'sub-bad-iss',
          nonce,
          email: 'bad@example.com',
          email_verified: true,
        }),
      },
      {
        name: 'invalid audience',
        makePayload: (nonce) => ({
          iss: 'https://accounts.google.com',
          aud: 'wrong-client-id.apps.googleusercontent.com',
          sub: 'sub-bad-aud',
          nonce,
          email: 'badaud@example.com',
          email_verified: true,
        }),
      },
      {
        name: 'missing subject',
        makePayload: (nonce) => ({
          iss: 'https://accounts.google.com',
          aud: TEST_CLIENT_ID,
          sub: '',
          nonce,
          email: 'nosub@example.com',
          email_verified: true,
        }),
      },
      {
        name: 'wrong nonce',
        makePayload: () => ({
          iss: 'https://accounts.google.com',
          aud: TEST_CLIENT_ID,
          sub: 'sub-bad-nonce',
          nonce: 'wrong-nonce-value',
          email: 'badnonce@example.com',
          email_verified: true,
        }),
      },
    ];

    for (let i = 0; i < badTokenCases.length; i += 1) {
      const tc = badTokenCases[i];
      const c = createCookieClient();
      const s = await c.get('/api/auth/google');
      const u = new URL(s.location);
      const st = u.searchParams.get('state');
      const nn = u.searchParams.get('nonce');
      const code = `code-bad-${i}`;
      codeScenarios.set(code, {
        codeKey: code,
        idToken: `tok-${code}`,
        throwOnVerifyIdToken: Boolean(tc.throwOnVerifyIdToken),
        omitIdToken: Boolean(tc.omitIdToken),
        payload: tc.makePayload ? tc.makePayload(nn) : null,
      });
      const r = await c.get(`/api/auth/google/callback?code=${code}&state=${encodeURIComponent(st)}`);
      assert.equal(r.status, 302, `${tc.name} must redirect`);
      assert.equal(
        r.location,
        'http://localhost:5500/frontend/pages/login.html?googleError=google_auth_failed',
        `${tc.name} failed`
      );
      assert.equal((await c.get('/api/auth/me')).status, 401);
    }
    pass('Invalid ID token, bad issuer, and mismatched nonce redirect with google_auth_failed');

    // 7. Unverified Google email rejection
    const unverifiedGoogleClient = createCookieClient();
    const sUnvG = await unverifiedGoogleClient.get('/api/auth/google');
    const uUnvG = new URL(sUnvG.location);
    codeScenarios.set('code-unverified-google', {
      codeKey: 'code-unverified-google',
      idToken: 'tok-unverified-google',
      payload: {
        iss: 'https://accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: 'google-sub-unverified-1',
        nonce: uUnvG.searchParams.get('nonce'),
        email: 'unverified.google@example.com',
        email_verified: false,
        name: 'Unverified Google User',
      },
    });
    const rUnvG = await unverifiedGoogleClient.get(
      `/api/auth/google/callback?code=code-unverified-google&state=${encodeURIComponent(
        uUnvG.searchParams.get('state')
      )}`
    );
    assert.equal(
      rUnvG.location,
      'http://localhost:5500/frontend/pages/login.html?googleError=google_email_unverified'
    );
    assert.equal((await unverifiedGoogleClient.get('/api/auth/me')).status, 401);
    pass('Unverified Google email is rejected with google_email_unverified');

    // 8. Creating a new Google-only account + user_preferences + session regeneration + state reuse rejection
    const newGoogleClient = createCookieClient();
    const sNewG = await newGoogleClient.get('/api/auth/google');
    const preAuthSid = sNewG.sid;
    const uNewG = new URL(sNewG.location);
    const newGState = uNewG.searchParams.get('state');
    const newGNonce = uNewG.searchParams.get('nonce');
    const newGVerifier = lastCreatedSessionRef.googleOAuth.codeVerifier;

    codeScenarios.set('code-new-google', {
      codeKey: 'code-new-google',
      idToken: 'tok-new-google',
      expectedCodeVerifier: newGVerifier,
      payload: {
        iss: 'https://accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: 'google-sub-new-user-001',
        nonce: newGNonce,
        email: '  TEMP.Google.New@Example.com ',
        email_verified: true,
        name: '  Elena   Rostova  ',
        picture: 'https://lh3.googleusercontent.com/a/fake-avatar-must-not-store',
      },
    });

    const rNewG = await newGoogleClient.get(
      `/api/auth/google/callback?code=code-new-google&state=${encodeURIComponent(newGState)}`
    );
    assert.equal(rNewG.status, 302);
    assert.equal(rNewG.location, 'http://localhost:5500/frontend/pages/dashboard.html');
    assert.ok(rNewG.sid && rNewG.sid !== preAuthSid, 'Session ID must be regenerated');

    const stalePreAuthCheck = createCookieClient();
    stalePreAuthCheck.jar.set('postcards.sid', preAuthSid);
    assert.equal(
      (await stalePreAuthCheck.get('/api/auth/me')).status,
      401,
      'Old pre-auth session ID must not be authenticated after regeneration'
    );

    const meNewG = await newGoogleClient.get('/api/auth/me');
    assert.equal(meNewG.status, 200);
    assert.equal(meNewG.data.user.email, EMAIL_GOOGLE_NEW);
    assert.equal(meNewG.data.user.fullName, 'Elena Rostova');
    assert.equal(meNewG.data.user.emailVerified, true);
    assert.equal(meNewG.data.user.avatarPath, null);
    assert.ok(meNewG.data.preferences, 'Default user_preferences must be created');

    const [newUserDbRows] = await pool.query(
      'SELECT id, password_hash, google_sub, email_verified, email_verified_at, avatar_path FROM users WHERE email = ?',
      [EMAIL_GOOGLE_NEW]
    );
    assert.equal(newUserDbRows.length, 1);
    assert.equal(newUserDbRows[0].password_hash, null);
    assert.equal(newUserDbRows[0].google_sub, 'google-sub-new-user-001');
    assert.equal(newUserDbRows[0].email_verified, 1);
    assert.ok(newUserDbRows[0].email_verified_at !== null);
    assert.equal(newUserDbRows[0].avatar_path, null);

    const [prefRows] = await pool.query(
      'SELECT user_id FROM user_preferences WHERE user_id = ?',
      [newUserDbRows[0].id]
    );
    assert.equal(prefRows.length, 1);

    // State reuse check on the same authenticated session
    const reuseRes = await newGoogleClient.get(
      `/api/auth/google/callback?code=code-new-google&state=${encodeURIComponent(newGState)}`
    );
    assert.equal(
      reuseRes.location,
      'http://localhost:5500/frontend/pages/login.html?googleError=google_invalid_state'
    );

    // Google-only user attempting password login gets 401 safely
    const googlePwdLogin = await createCookieClient().post('/api/auth/login', {
      email: EMAIL_GOOGLE_NEW,
      password: 'AnyPassword123',
    });
    assert.equal(googlePwdLogin.status, 401);
    pass('New Google account creates verified NULL-password user + preferences, regenerates session, and blocks state reuse');

    // Display name fallback check when Google omits name
    const fallbackClient = createCookieClient();
    const sFallback = await fallbackClient.get('/api/auth/google');
    const uFallback = new URL(sFallback.location);
    codeScenarios.set('code-fallback-name', {
      codeKey: 'code-fallback-name',
      idToken: 'tok-fallback-name',
      payload: {
        iss: 'accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: 'google-sub-fallback-002',
        nonce: uFallback.searchParams.get('nonce'),
        email: EMAIL_GOOGLE_FALLBACK_NAME,
        email_verified: true,
      },
    });
    const rFallback = await fallbackClient.get(
      `/api/auth/google/callback?code=code-fallback-name&state=${encodeURIComponent(
        uFallback.searchParams.get('state')
      )}`
    );
    assert.equal(rFallback.location, 'http://localhost:5500/frontend/pages/dashboard.html');
    const meFallback = await fallbackClient.get('/api/auth/me');
    assert.equal(meFallback.data.user.fullName, 'temp google noname');
    pass('Display name fallback safely populates full_name when Google omits name');

    // 9. Existing Google account sign-in preserves custom email/profile/password
    await pool.execute(
      `UPDATE users
       SET full_name = 'Custom Edited Journaler', bio = 'Preserved bio text', avatar_path = '/uploads/avatars/custom.jpg'
       WHERE google_sub = 'google-sub-new-user-001'`
    );
    const repeatGoogleClient = createCookieClient();
    const sRepeat = await repeatGoogleClient.get('/api/auth/google');
    const uRepeat = new URL(sRepeat.location);
    codeScenarios.set('code-repeat-google', {
      codeKey: 'code-repeat-google',
      idToken: 'tok-repeat-google',
      payload: {
        iss: 'https://accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: 'google-sub-new-user-001',
        nonce: uRepeat.searchParams.get('nonce'),
        email: 'changed.google.alias@example.com',
        email_verified: true,
        name: 'Different Google Name',
      },
    });
    const rRepeat = await repeatGoogleClient.get(
      `/api/auth/google/callback?code=code-repeat-google&state=${encodeURIComponent(
        uRepeat.searchParams.get('state')
      )}`
    );
    assert.equal(rRepeat.location, 'http://localhost:5500/frontend/pages/dashboard.html');
    const meRepeat = await repeatGoogleClient.get('/api/auth/me');
    assert.equal(meRepeat.data.user.email, EMAIL_GOOGLE_NEW);
    assert.equal(meRepeat.data.user.fullName, 'Custom Edited Journaler');
    assert.equal(meRepeat.data.user.bio, 'Preserved bio text');
    assert.equal(meRepeat.data.user.avatarPath, '/uploads/avatars/custom.jpg');
    pass('Existing Google account sign-in preserves email, full_name, bio, and avatar_path');

    // 10. Linking existing verified password account preserves password hash & profile
    const existingPwdHash = await bcrypt.hash('VerifiedPass123!', 10);
    const [verIns] = await pool.execute(
      `INSERT INTO users (full_name, email, password_hash, bio, avatar_path, email_verified, email_verified_at)
       VALUES (?, ?, ?, ?, ?, 1, UTC_TIMESTAMP())`,
      [
        'Existing Verified Traveler',
        EMAIL_VERIFIED_LINK,
        existingPwdHash,
        'Keep my bio',
        '/uploads/avatars/existing.jpg',
      ]
    );
    await pool.execute('INSERT INTO user_preferences (user_id) VALUES (?)', [verIns.insertId]);

    const linkClient = createCookieClient();
    const sLink = await linkClient.get('/api/auth/google');
    const uLink = new URL(sLink.location);
    codeScenarios.set('code-link-verified', {
      codeKey: 'code-link-verified',
      idToken: 'tok-link-verified',
      payload: {
        iss: 'https://accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: 'google-sub-linked-003',
        nonce: uLink.searchParams.get('nonce'),
        email: EMAIL_VERIFIED_LINK,
        email_verified: true,
        name: 'Google Override Name Attempt',
      },
    });
    const rLink = await linkClient.get(
      `/api/auth/google/callback?code=code-link-verified&state=${encodeURIComponent(
        uLink.searchParams.get('state')
      )}`
    );
    assert.equal(rLink.location, 'http://localhost:5500/frontend/pages/dashboard.html');

    const [linkedRows] = await pool.query(
      'SELECT id, password_hash, google_sub, full_name, bio, avatar_path FROM users WHERE email = ?',
      [EMAIL_VERIFIED_LINK]
    );
    assert.equal(linkedRows.length, 1);
    assert.equal(linkedRows[0].id, verIns.insertId);
    assert.equal(linkedRows[0].google_sub, 'google-sub-linked-003');
    assert.equal(linkedRows[0].password_hash, existingPwdHash);
    assert.equal(linkedRows[0].full_name, 'Existing Verified Traveler');
    assert.equal(linkedRows[0].bio, 'Keep my bio');
    assert.equal(linkedRows[0].avatar_path, '/uploads/avatars/existing.jpg');

    const pwdLoginStillWorks = await createCookieClient().post('/api/auth/login', {
      email: EMAIL_VERIFIED_LINK,
      password: 'VerifiedPass123!',
    });
    assert.equal(pwdLoginStillWorks.status, 200);
    pass('Linking verified password account sets google_sub and preserves password_hash + profile fields');

    // 11. Rejecting conflicting Google subject on already-linked email
    const conflictClient = createCookieClient();
    const sConflict = await conflictClient.get('/api/auth/google');
    const uConflict = new URL(sConflict.location);
    codeScenarios.set('code-conflict-sub', {
      codeKey: 'code-conflict-sub',
      idToken: 'tok-conflict-sub',
      payload: {
        iss: 'https://accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: 'google-sub-attacker-999',
        nonce: uConflict.searchParams.get('nonce'),
        email: EMAIL_VERIFIED_LINK,
        email_verified: true,
        name: 'Different Subject',
      },
    });
    const rConflict = await conflictClient.get(
      `/api/auth/google/callback?code=code-conflict-sub&state=${encodeURIComponent(
        uConflict.searchParams.get('state')
      )}`
    );
    assert.equal(
      rConflict.location,
      'http://localhost:5500/frontend/pages/login.html?googleError=google_account_conflict'
    );
    const [afterConflictRows] = await pool.query(
      'SELECT google_sub FROM users WHERE id = ?',
      [verIns.insertId]
    );
    assert.equal(afterConflictRows[0].google_sub, 'google-sub-linked-003');
    assert.equal((await conflictClient.get('/api/auth/me')).status, 401);
    pass('Conflicting Google subject is rejected with google_account_conflict without overwriting google_sub');

    // 12. Blocking automatic linking for unverified existing account
    const unvPwdHash = await bcrypt.hash('UnverifiedPass123!', 10);
    const [unvIns] = await pool.execute(
      `INSERT INTO users (full_name, email, password_hash, email_verified)
       VALUES (?, ?, ?, 0)`,
      ['Unverified Account Owner', EMAIL_UNVERIFIED_BLOCK, unvPwdHash]
    );
    await pool.execute('INSERT INTO user_preferences (user_id) VALUES (?)', [unvIns.insertId]);

    const blockUnvClient = createCookieClient();
    const sBlockUnv = await blockUnvClient.get('/api/auth/google');
    const uBlockUnv = new URL(sBlockUnv.location);
    codeScenarios.set('code-block-unverified', {
      codeKey: 'code-block-unverified',
      idToken: 'tok-block-unverified',
      payload: {
        iss: 'https://accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: 'google-sub-for-unverified-email',
        nonce: uBlockUnv.searchParams.get('nonce'),
        email: EMAIL_UNVERIFIED_BLOCK,
        email_verified: true,
        name: 'Should Not Link',
      },
    });
    const rBlockUnv = await blockUnvClient.get(
      `/api/auth/google/callback?code=code-block-unverified&state=${encodeURIComponent(
        uBlockUnv.searchParams.get('state')
      )}`
    );
    assert.equal(
      rBlockUnv.location,
      'http://localhost:5500/frontend/pages/login.html?googleError=google_existing_unverified'
    );
    const [unvRowsAfter] = await pool.query(
      'SELECT google_sub, email_verified, password_hash FROM users WHERE id = ?',
      [unvIns.insertId]
    );
    assert.equal(unvRowsAfter[0].google_sub, null);
    assert.equal(unvRowsAfter[0].email_verified, 0);
    assert.equal(unvRowsAfter[0].password_hash, unvPwdHash);
    assert.equal((await blockUnvClient.get('/api/auth/me')).status, 401);
    pass('Unverified existing password account blocks automatic linking with google_existing_unverified');

    // 13. Duplicate account race handling (concurrent first-time Google sign-in callbacks)
    const raceClient1 = createCookieClient();
    const raceClient2 = createCookieClient();
    const sRace1 = await raceClient1.get('/api/auth/google');
    const sRace2 = await raceClient2.get('/api/auth/google');
    const uRace1 = new URL(sRace1.location);
    const uRace2 = new URL(sRace2.location);

    codeScenarios.set('code-race-1', {
      codeKey: 'code-race-1',
      idToken: 'tok-race-1',
      payload: {
        iss: 'https://accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: 'google-sub-race-004',
        nonce: uRace1.searchParams.get('nonce'),
        email: EMAIL_RACE,
        email_verified: true,
        name: 'Race Traveler',
      },
    });
    codeScenarios.set('code-race-2', {
      codeKey: 'code-race-2',
      idToken: 'tok-race-2',
      payload: {
        iss: 'https://accounts.google.com',
        aud: TEST_CLIENT_ID,
        sub: 'google-sub-race-004',
        nonce: uRace2.searchParams.get('nonce'),
        email: EMAIL_RACE,
        email_verified: true,
        name: 'Race Traveler',
      },
    });

    const [resRace1, resRace2] = await Promise.all([
      raceClient1.get(
        `/api/auth/google/callback?code=code-race-1&state=${encodeURIComponent(
          uRace1.searchParams.get('state')
        )}`
      ),
      raceClient2.get(
        `/api/auth/google/callback?code=code-race-2&state=${encodeURIComponent(
          uRace2.searchParams.get('state')
        )}`
      ),
    ]);

    assert.equal(resRace1.location, 'http://localhost:5500/frontend/pages/dashboard.html');
    assert.equal(resRace2.location, 'http://localhost:5500/frontend/pages/dashboard.html');
    const [raceDbRows] = await pool.query('SELECT id FROM users WHERE email = ?', [EMAIL_RACE]);
    assert.equal(raceDbRows.length, 1, 'Concurrent race must produce exactly one user record');
    assert.equal((await raceClient1.get('/api/auth/me')).data.user.id, raceDbRows[0].id);
    assert.equal((await raceClient2.get('/api/auth/me')).data.user.id, raceDbRows[0].id);
    pass('Concurrent duplicate Google callback race resolves cleanly to a single account');

    // 14. Existing password registration, email verification, and login regression check
    const pwdClient = createCookieClient();
    const regRes = await pwdClient.post('/api/auth/register', {
      fullName: 'Password Regression User',
      email: EMAIL_PWD_REGRESSION,
      password: 'Password123',
      confirmPassword: 'Password123',
      terms: true,
    });
    assert.equal(regRes.status, 201);
    assert.equal(regRes.data.requiresVerification, true);
    assert.equal(regRes.hasSessionCookie, false);

    const unvLogin = await pwdClient.post('/api/auth/login', {
      email: EMAIL_PWD_REGRESSION,
      password: 'Password123',
    });
    assert.equal(unvLogin.status, 403);
    assert.equal(unvLogin.data.code, 'EMAIL_NOT_VERIFIED');

    const latestMail = sentEmails[sentEmails.length - 1];
    const tokenMatch = /verify-email\.html\?token=([a-f0-9]{64})/i.exec(latestMail.text || '');
    assert.ok(tokenMatch, 'Verification email must contain 64-hex token');
    const verifyRes = await pwdClient.get(`/api/auth/verify-email?token=${tokenMatch[1]}`);
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.data.verified, true);

    const okLogin = await pwdClient.post('/api/auth/login', {
      email: EMAIL_PWD_REGRESSION,
      password: 'Password123',
    });
    assert.equal(okLogin.status, 200);
    assert.equal((await pwdClient.get('/api/auth/me')).status, 200);
    pass('Existing password registration, email verification, and login flow remain intact');

    // 15. Verify zero sensitive values appeared in logs
    const joinedLogs = capturedLogs.join('\n');
    assert.ok(!joinedLogs.includes(TEST_CLIENT_SECRET), 'Logs must never expose client secret');
    assert.ok(!joinedLogs.includes('code-new-google'), 'Logs must never expose auth codes');
    assert.ok(!joinedLogs.includes('tok-new-google'), 'Logs must never expose ID tokens');
    assert.ok(!joinedLogs.includes(newGVerifier), 'Logs must never expose PKCE verifiers');
    pass('No OAuth secrets, codes, tokens, or PKCE verifiers appear in logs');
  } finally {
    console.error = originalConsoleError;
    await cleanupTempUsers();

    const [postUserRows] = await pool.query(
      `SELECT id, email, google_sub, email_verified, SHA2(password_hash, 256) AS pwd_fp
       FROM users
       WHERE email NOT IN (${ALL_TEMP_EMAILS.map(() => '?').join(', ')})
       ORDER BY id ASC`,
      ALL_TEMP_EMAILS
    );
    const [postCounts] = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM journeys) AS journeys_cnt,
        (SELECT COUNT(*) FROM memories) AS memories_cnt,
        (SELECT COUNT(*) FROM memory_photos) AS photos_cnt,
        (SELECT COUNT(*) FROM favourites) AS favs_cnt
    `);

    assert.deepEqual(postUserRows, preUserRows, 'Pre-existing users and hashes must remain unchanged');
    assert.deepEqual(postCounts, preCounts, 'Pre-existing content counts must remain unchanged');

    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }

  console.log(`\nALL GOOGLE OAUTH TESTS PASSED (${passed}/${passed}).`);
}

main().catch((err) => {
  console.error('Google OAuth test suite failed:', err);
  process.exitCode = 1;
});
