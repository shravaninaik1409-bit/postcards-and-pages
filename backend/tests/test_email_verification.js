const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const session = require('express-session');

const backendRoot = path.resolve(__dirname, '..');
require(path.join(backendRoot, 'node_modules/dotenv')).config({
  path: path.join(backendRoot, '.env'),
  quiet: true,
});

const { pool } = require(path.join(backendRoot, 'config/db'));
const { createEmailService, EmailServiceError } = require(
  path.join(backendRoot, 'services/emailService')
);
const { createAuthController, hashVerificationToken } = require(
  path.join(backendRoot, 'controllers/authController')
);
const { createAuthRouter } = require(path.join(backendRoot, 'routes/authRoutes'));
const { createAuthRateLimiters } = require(
  path.join(backendRoot, 'middleware/rateLimitMiddleware')
);

const TEST_PORT = 5074;
const BASE_URL = `http://localhost:${TEST_PORT}`;

const EMAIL_NEW = 'temp.verify.new@example.com';
const EMAIL_EXPIRED = 'temp.verify.expired@example.com';
const EMAIL_DELIVERY_FAIL = 'temp.verify.fail@example.com';
const EMAIL_GOOGLE_NULL = 'temp.verify.googlenull@example.com';
const ALL_TEMP_EMAILS = [EMAIL_NEW, EMAIL_EXPIRED, EMAIL_DELIVERY_FAIL, EMAIL_GOOGLE_NULL];

function createCookieClient() {
  const jar = new Map();

  async function request(method, urlPath, body) {
    const headers = { Accept: 'application/json' };
    if (jar.size > 0) {
      headers.Cookie = Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }
    const opts = { method, headers };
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
    } catch (_e) {
      data = text;
    }

    return { status: res.status, data, setCookies, hasSessionCookie: jar.has('postcards.sid') };
  }

  return {
    jar,
    get: (p) => request('GET', p),
    post: (p, b) => request('POST', p, b),
  };
}

function extractTokenFromEmail(emailRecord) {
  const match = /verify-email\.html\?token=([a-f0-9]{64})/i.exec(emailRecord.text || '');
  assert.ok(match, 'Verification email plain-text must include fallback URL with 64-hex token');
  return match[1];
}

async function cleanupTempUsers() {
  const placeholders = ALL_TEMP_EMAILS.map(() => '?').join(', ');
  await pool.execute(`DELETE FROM users WHERE email IN (${placeholders})`, ALL_TEMP_EMAILS);
}

async function main() {
  const [preUserRows] = await pool.query(
    `SELECT id, email, email_verified, SHA2(password_hash, 256) AS pwd_fp
     FROM users
     WHERE email NOT IN (?, ?, ?, ?)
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

  const sentEmails = [];
  const capturedLogs = [];
  let failNextDelivery = false;

  const mockEmailService = createEmailService({
    env: {
      RESEND_API_KEY: 're_mock_api_key_never_logged',
      EMAIL_FROM: 'Postcards & Pages <noreply@postcards.example.com>',
      FRONTEND_BASE_URL: 'http://localhost:5500',
      EMAIL_VERIFICATION_TTL_MINUTES: '1440',
    },
    logger: { error: (m) => capturedLogs.push(String(m)) },
    resendClient: {
      emails: {
        async send(mail) {
          if (failNextDelivery) {
            failNextDelivery = false;
            return {
              data: null,
              error: {
                name: 'rate_limit_exceeded',
                statusCode: 429,
                message: 'Mock Resend rate limit',
              },
            };
          }
          sentEmails.push(mail);
          return { data: { id: `re_mock_${sentEmails.length}` }, error: null };
        },
      },
      domains: {
        async list() {
          return { data: { data: [] }, error: null };
        },
      },
    },
  });

  const authController = createAuthController({ emailService: mockEmailService, dbPool: pool });
  const authRouter = createAuthRouter({
    controller: authController,
    limiters: createAuthRateLimiters(),
  });

  const app = express();
  app.use(express.json());
  app.use(
    session({
      name: 'postcards.sid',
      secret: process.env.SESSION_SECRET || 'test-session-secret',
      resave: false,
      saveUninitialized: false,
      cookie: { path: '/', httpOnly: true, sameSite: 'lax', secure: false },
    })
  );
  app.use('/api/auth', authRouter);

  const server = await new Promise((resolve) => {
    const s = app.listen(TEST_PORT, () => resolve(s));
  });

  let passCount = 0;
  const pass = (label) => {
    passCount += 1;
    console.log(`PASS [${passCount}]: ${label}`);
  };

  try {
    // 1-3. Registration creates unverified account, stores SHA-256 hash, sends branded HTML+text email, creates NO session
    const cNew = createCookieClient();
    const regRes = await cNew.post('/api/auth/register', {
      fullName: 'Verification Tester',
      email: EMAIL_NEW,
      password: 'Password123!',
      confirmPassword: 'Password123!',
      terms: true,
    });

    assert.equal(regRes.status, 201);
    assert.equal(regRes.data.status, 'ok');
    assert.equal(regRes.data.requiresVerification, true);
    assert.equal(regRes.data.emailDelivered, true);
    assert.equal(regRes.data.user.emailVerified, false);
    assert.equal(regRes.hasSessionCookie, false, 'Registration must not issue session cookie');
    assert.equal(regRes.setCookies.length, 0);

    const meBeforeVerify = await cNew.get('/api/auth/me');
    assert.equal(meBeforeVerify.status, 401);

    assert.equal(sentEmails.length, 1);
    const firstEmail = sentEmails[0];
    assert.equal(firstEmail.to, EMAIL_NEW);
    assert.match(firstEmail.html, /#F5F0E7/i);
    assert.match(firstEmail.html, /#34483F/i);
    assert.match(firstEmail.html, /Verify Email/);
    assert.match(firstEmail.html, /http:\/\/localhost:5500\/frontend\/pages\/verify-email\.html\?token=/);
    assert.match(firstEmail.html, /1 day|24 hours/i);
    assert.match(firstEmail.text, /http:\/\/localhost:5500\/frontend\/pages\/verify-email\.html\?token=/);

    const rawToken1 = extractTokenFromEmail(firstEmail);
    assert.equal(
      JSON.stringify(regRes.data).includes(rawToken1),
      false,
      'Raw verification token must never be returned in registration API response'
    );

    const [dbNewRows] = await pool.query(
      `SELECT id, email_verified, email_verified_at, verification_token_hash,
              verification_token_expires_at, verification_sent_at
       FROM users WHERE email = ?`,
      [EMAIL_NEW]
    );
    assert.equal(dbNewRows.length, 1);
    const userNewId = dbNewRows[0].id;
    assert.equal(dbNewRows[0].email_verified, 0);
    assert.equal(dbNewRows[0].email_verified_at, null);
    assert.equal(dbNewRows[0].verification_token_hash, hashVerificationToken(rawToken1));
    assert.notEqual(dbNewRows[0].verification_token_hash, rawToken1);
    assert.ok(dbNewRows[0].verification_token_expires_at instanceof Date);
    assert.ok(dbNewRows[0].verification_sent_at instanceof Date);
    pass('Registration creates unverified account, stores SHA-256 hash, dispatches HTML+text email, and creates no session');

    // 4. Unverified user cannot log in (403 after valid password, 401 on wrong password)
    {
      const badPwdLogin = await cNew.post('/api/auth/login', {
        email: EMAIL_NEW,
        password: 'WrongPassword123!',
      });
      assert.equal(badPwdLogin.status, 401);

      const unverifiedLogin = await cNew.post('/api/auth/login', {
        email: EMAIL_NEW,
        password: 'Password123!',
      });
      assert.equal(unverifiedLogin.status, 403);
      assert.equal(unverifiedLogin.data.code, 'EMAIL_NOT_VERIFIED');
      assert.equal(unverifiedLogin.hasSessionCookie, false);
    }
    pass('Blocks login for unverified email account with 403 EMAIL_NOT_VERIFIED and zero session');

    // 5-6. Invalid tokens rejected safely & Expired token rejected cleanly
    {
      const anon = createCookieClient();
      const missingRes = await anon.get('/api/auth/verify-email');
      assert.equal(missingRes.status, 400);

      const shortRes = await anon.get('/api/auth/verify-email?token=abc123');
      assert.equal(shortRes.status, 400);

      const nonHexRes = await anon.get(
        `/api/auth/verify-email?token=${'z'.repeat(64)}`
      );
      assert.equal(nonHexRes.status, 400);

      const unknownHexRes = await anon.get(
        `/api/auth/verify-email?token=${crypto.randomBytes(32).toString('hex')}`
      );
      assert.equal(unknownHexRes.status, 400);

      // Register separate user and force token expiry in DB
      const cExp = createCookieClient();
      const regExp = await cExp.post('/api/auth/register', {
        fullName: 'Expired Token User',
        email: EMAIL_EXPIRED,
        password: 'Password123!',
        confirmPassword: 'Password123!',
        terms: true,
      });
      assert.equal(regExp.status, 201);
      const expiredToken = extractTokenFromEmail(sentEmails[sentEmails.length - 1]);

      await pool.execute(
        'UPDATE users SET verification_token_expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 5 MINUTE) WHERE email = ?',
        [EMAIL_EXPIRED]
      );

      const expRes = await anon.get(`/api/auth/verify-email?token=${expiredToken}`);
      assert.equal(expRes.status, 400);
      assert.equal(expRes.data.code, 'VERIFICATION_TOKEN_EXPIRED');

      const [expDb] = await pool.query('SELECT email_verified FROM users WHERE email = ?', [
        EMAIL_EXPIRED,
      ]);
      assert.equal(expDb[0].email_verified, 0);
    }
    pass('Rejects missing, malformed, unknown, and expired verification tokens without verifying');

    // 7-8. Resend generates fresh token, invalidates old token, enforces 60s cooldown, and avoids enumeration
    {
      const anon = createCookieClient();
      // Move verification_sent_at back 65 seconds to clear initial registration cooldown
      await pool.execute(
        'UPDATE users SET verification_sent_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 65 SECOND) WHERE id = ?',
        [userNewId]
      );

      const emailsBeforeResend = sentEmails.length;
      const resend1 = await anon.post('/api/auth/resend-verification', { email: EMAIL_NEW });
      assert.equal(resend1.status, 200);
      assert.equal(sentEmails.length, emailsBeforeResend + 1);
      const rawToken2 = extractTokenFromEmail(sentEmails[sentEmails.length - 1]);
      assert.notEqual(rawToken2, rawToken1);

      // Immediate second resend within 60s cooldown returns identical 200 without sending email or rotating token
      const resendCooldown = await anon.post('/api/auth/resend-verification', { email: EMAIL_NEW });
      assert.equal(resendCooldown.status, 200);
      assert.deepEqual(resendCooldown.data, resend1.data);
      assert.equal(sentEmails.length, emailsBeforeResend + 1, '60s cooldown must prevent duplicate send');

      // Unknown email returns identical generic response with zero email sent
      const resendUnknown = await anon.post('/api/auth/resend-verification', {
        email: 'nobody.never.registered@example.com',
      });
      assert.equal(resendUnknown.status, 200);
      assert.deepEqual(resendUnknown.data, resend1.data);
      assert.equal(sentEmails.length, emailsBeforeResend + 1);

      // Old token rawToken1 is now invalidated
      const oldTokenVerify = await anon.get(`/api/auth/verify-email?token=${rawToken1}`);
      assert.equal(oldTokenVerify.status, 400);
      assert.equal(oldTokenVerify.data.code, 'INVALID_OR_USED_TOKEN');

      // 9. Valid new token verifies atomically (concurrent race allows exactly 1 success), creates NO session, clears token fields
      const [race1, race2] = await Promise.all([
        anon.get(`/api/auth/verify-email?token=${rawToken2}`),
        anon.get(`/api/auth/verify-email?token=${rawToken2}`),
      ]);
      const statuses = [race1.status, race2.status].sort();
      assert.deepEqual(statuses, [200, 400], 'Concurrent verification must succeed once and fail once');
      assert.equal(race1.hasSessionCookie, false, 'Verification must not auto-create login session');
      assert.equal(race2.hasSessionCookie, false, 'Verification must not auto-create login session');

      // Reusing token again is rejected
      const reuseRes = await anon.get(`/api/auth/verify-email?token=${rawToken2}`);
      assert.equal(reuseRes.status, 400);
      assert.equal(reuseRes.data.code, 'INVALID_OR_USED_TOKEN');

      const [verifiedRow] = await pool.query(
        `SELECT email_verified, email_verified_at, verification_token_hash,
                verification_token_expires_at, verification_sent_at
         FROM users WHERE id = ?`,
        [userNewId]
      );
      assert.equal(verifiedRow[0].email_verified, 1);
      assert.ok(verifiedRow[0].email_verified_at instanceof Date);
      assert.equal(verifiedRow[0].verification_token_hash, null);
      assert.equal(verifiedRow[0].verification_token_expires_at, null);
      assert.equal(verifiedRow[0].verification_sent_at, null);

      // Resending for an already-verified email returns identical generic 200 and sends NO email
      const resendVerified = await anon.post('/api/auth/resend-verification', { email: EMAIL_NEW });
      assert.equal(resendVerified.status, 200);
      assert.deepEqual(resendVerified.data, resend1.data);
      assert.equal(sentEmails.length, emailsBeforeResend + 1);
    }
    pass('Resend rotates token cleanly, enforces 60s cooldown without enumeration, and verifies atomically once');

    // 10. Verified user can log in normally, access /api/auth/me, and log out
    {
      const loginOk = await cNew.post('/api/auth/login', {
        email: EMAIL_NEW,
        password: 'Password123!',
        remember: true,
      });
      assert.equal(loginOk.status, 200);
      assert.equal(loginOk.data.user.emailVerified, true);
      assert.equal(loginOk.hasSessionCookie, true);

      const meOk = await cNew.get('/api/auth/me');
      assert.equal(meOk.status, 200);
      assert.equal(meOk.data.user.email, EMAIL_NEW);
      assert.equal(meOk.data.user.emailVerified, true);

      const logoutRes = await cNew.post('/api/auth/logout', {});
      assert.equal(logoutRes.status, 200);
      const meAfterLogout = await cNew.get('/api/auth/me');
      assert.equal(meAfterLogout.status, 401);
    }
    pass('Verified user logs in cleanly, loads /api/auth/me, and logs out');

    // 11. NULL password_hash (Google-only account) handled safely without crashing bcrypt
    {
      await pool.execute(
        `INSERT INTO users (full_name, email, password_hash, google_sub, email_verified, email_verified_at)
         VALUES ('Google Only Tester', ?, NULL, 'google-sub-test-null-guard', 1, UTC_TIMESTAMP())`,
        [EMAIL_GOOGLE_NULL]
      );

      const cNull = createCookieClient();
      const nullLoginRes = await cNull.post('/api/auth/login', {
        email: EMAIL_GOOGLE_NULL,
        password: 'AnyAttemptedPassword1!',
      });
      assert.equal(nullLoginRes.status, 401);
      assert.equal(nullLoginRes.data.message, 'Invalid email or password.');

      const emailsBefore = sentEmails.length;
      const resendGoogle = await cNull.post('/api/auth/resend-verification', {
        email: EMAIL_GOOGLE_NULL,
      });
      assert.equal(resendGoogle.status, 200);
      assert.equal(sentEmails.length, emailsBefore);
    }
    pass('Handles NULL password_hash accounts safely on login and resend without crashing bcrypt');

    // 12. Email delivery failure during registration keeps user unverified with no session and allows immediate resend
    {
      failNextDelivery = true;
      const cFail = createCookieClient();
      const regFail = await cFail.post('/api/auth/register', {
        fullName: 'Delivery Fail Tester',
        email: EMAIL_DELIVERY_FAIL,
        password: 'Password123!',
        confirmPassword: 'Password123!',
        terms: true,
      });
      assert.equal(regFail.status, 201);
      assert.equal(regFail.data.requiresVerification, true);
      assert.equal(regFail.data.emailDelivered, false);
      assert.equal(regFail.hasSessionCookie, false);

      const [failRow] = await pool.query(
        'SELECT email_verified, verification_sent_at FROM users WHERE email = ?',
        [EMAIL_DELIVERY_FAIL]
      );
      assert.equal(failRow[0].email_verified, 0);
      assert.equal(failRow[0].verification_sent_at, null, 'Cooldown cleared so user can immediately resend');

      const emailsBefore = sentEmails.length;
      const immediateResend = await cFail.post('/api/auth/resend-verification', {
        email: EMAIL_DELIVERY_FAIL,
      });
      assert.equal(immediateResend.status, 200);
      assert.equal(sentEmails.length, emailsBefore + 1);

      const recoveredToken = extractTokenFromEmail(sentEmails[sentEmails.length - 1]);
      const verifyRecovered = await cFail.get(`/api/auth/verify-email?token=${recoveredToken}`);
      assert.equal(verifyRecovered.status, 200);
    }
    pass('Handles Resend API failure safely during signup and allows immediate verification resend');

    // 12b. Resend service config validation & error mapping unit checks
    {
      const unconfigured = createEmailService({
        env: { RESEND_API_KEY: '', EMAIL_FROM: '' },
      });
      await assert.rejects(
        () => unconfigured.sendEmail({ to: 'user@example.com', subject: 'Hi', text: 'Body' }),
        (err) => err instanceof EmailServiceError && err.code === 'EMAIL_CONFIG_INVALID'
      );

      const badKeyLogs = [];
      const badKeyService = createEmailService({
        env: {
          RESEND_API_KEY: 're_secret_bad_key_123',
          EMAIL_FROM: 'Postcards & Pages <noreply@postcards.example.com>',
        },
        logger: { error: (m) => badKeyLogs.push(String(m)) },
        resendClient: {
          emails: {
            async send() {
              return {
                data: null,
                error: { name: 'invalid_api_key', statusCode: 401, message: 'API key is invalid' },
              };
            },
          },
        },
      });
      await assert.rejects(
        () => badKeyService.sendEmail({ to: 'user@example.com', subject: 'Hi', text: 'Body' }),
        (err) => err instanceof EmailServiceError && err.code === 'RESEND_AUTH_FAILED'
      );
      assert.equal(badKeyLogs.some((l) => l.includes('re_secret_bad_key_123')), false);

      const restrictedKeyService = createEmailService({
        env: {
          RESEND_API_KEY: 're_sending_only_key',
          EMAIL_FROM: 'Postcards & Pages <noreply@postcards.example.com>',
        },
        resendClient: {
          domains: {
            async list() {
              return {
                data: null,
                error: { name: 'restricted_api_key', statusCode: 401, message: 'Restricted to send' },
              };
            },
          },
        },
      });
      const verifyRestricted = await restrictedKeyService.verifyEmailTransport();
      assert.equal(verifyRestricted.ok, true);
      assert.equal(verifyRestricted.restrictedToSending, true);
    }
    pass('Validates Resend config, maps Resend API errors safely, and handles restricted sending keys');

    // 13. Express rate-limit enforces 429 on repeated resend requests
    {
      const cRate = createCookieClient();
      let got429 = false;
      for (let i = 0; i < 12; i += 1) {
        const r = await cRate.post('/api/auth/resend-verification', {
          email: 'ratelimit.check@example.com',
        });
        if (r.status === 429) {
          got429 = true;
          assert.equal(r.data.code, 'RATE_LIMIT_EXCEEDED');
          break;
        }
        assert.equal(r.status, 200);
      }
      assert.equal(got429, true, 'Expected express-rate-limit to return HTTP 429 on repeated resend calls');
    }
    pass('Rate limiter returns HTTP 429 cleanly after threshold on /api/auth/resend-verification');

    // 14. Existing verified users, password hash fingerprints, and child tables untouched
    const [postUserRows] = await pool.query(
      `SELECT id, email, email_verified, SHA2(password_hash, 256) AS pwd_fp
       FROM users
       WHERE email NOT IN (?, ?, ?, ?)
       ORDER BY id ASC`,
      ALL_TEMP_EMAILS
    );
    assert.deepEqual(postUserRows, preUserRows);

    const [postCounts] = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM journeys) AS journeys_cnt,
        (SELECT COUNT(*) FROM memories) AS memories_cnt,
        (SELECT COUNT(*) FROM memory_photos) AS photos_cnt,
        (SELECT COUNT(*) FROM favourites) AS favs_cnt
    `);
    assert.deepEqual(postCounts, preCounts);

    // Ensure no raw API key or verification token leaked into captured error logs
    assert.equal(
      capturedLogs.some((l) => l.includes('re_mock_api_key_never_logged') || l.includes('token=')),
      false
    );
    pass('Preserves all pre-existing verified users, password hashes, and related database records');

    console.log(`ALL_EMAIL_VERIFICATION_TESTS_PASSED (${passCount}/${passCount})`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await cleanupTempUsers();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('EMAIL_VERIFICATION_TEST_FAILED:', err);
  process.exit(1);
});
