const crypto = require('node:crypto');
const { OAuth2Client, CodeChallengeMethod } = require('google-auth-library');

const DEFAULT_FRONTEND_BASE_URL = 'http://localhost:5500';
const DEFAULT_BACKEND_BASE_URL = 'http://localhost:5000';
const GOOGLE_OAUTH_SCOPES = Object.freeze(['openid', 'email', 'profile']);
const GOOGLE_ALLOWED_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const GOOGLE_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const ALLOWED_GOOGLE_ERROR_CODES = new Set([
  'google_cancelled',
  'google_invalid_state',
  'google_expired',
  'google_email_unverified',
  'google_existing_unverified',
  'google_account_conflict',
  'google_auth_failed',
  'google_not_configured',
]);

/**
 * Safe application error for Google OAuth configuration and verification failures.
 * Never embeds client secrets, authorization codes, tokens, or PKCE verifiers.
 */
class GoogleAuthServiceError extends Error {
  constructor(
    message,
    code = 'GOOGLE_AUTH_FAILED',
    statusCode = 400,
    { stage = null, safeDetail = null } = {}
  ) {
    super(message);
    this.name = 'GoogleAuthServiceError';
    this.code = code;
    this.statusCode = statusCode;
    if (stage) this.stage = stage;
    if (safeDetail) this.safeDetail = safeDetail;
  }
}

const KNOWN_SAFE_OAUTH_ERRORS = new Set([
  'invalid_request',
  'invalid_client',
  'invalid_grant',
  'unauthorized_client',
  'unsupported_grant_type',
  'redirect_uri_mismatch',
  'access_denied',
  'invalid_scope',
]);

function extractSafeTokenExchangeDiagnostic(err) {
  if (!err || typeof err !== 'object') {
    return 'token_exchange_error';
  }

  const rawStatus =
    err.status || (err.response && typeof err.response.status === 'number' ? err.response.status : null);
  const httpStatus =
    Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : null;

  const rawOAuthError =
    err.response && err.response.data && typeof err.response.data.error === 'string'
      ? err.response.data.error.trim()
      : '';
  const safeOAuthError = /^[a-z0-9_.-]{1,64}$/i.test(rawOAuthError)
    ? rawOAuthError
    : KNOWN_SAFE_OAUTH_ERRORS.has(String(err.message || '').trim())
      ? String(err.message).trim()
      : '';

  const rawNetCode =
    (typeof err.code === 'string' && err.code.trim()) ||
    (err.cause && typeof err.cause.code === 'string' && err.cause.code.trim()) ||
    '';
  const safeNetCode = /^[A-Z0-9_]{1,40}$/.test(rawNetCode) ? rawNetCode : '';

  if (httpStatus && safeOAuthError) {
    return `HTTP ${httpStatus} (${safeOAuthError})`;
  }
  if (httpStatus) {
    return `HTTP ${httpStatus}`;
  }
  if (safeOAuthError) {
    return `oauth:${safeOAuthError}`;
  }
  if (safeNetCode) {
    return `network:${safeNetCode}`;
  }
  return 'token_exchange_error';
}

function extractSafeIdTokenVerifyDiagnostic(err) {
  if (!err || typeof err !== 'object') {
    return 'id_token_verification_error';
  }

  const msg = typeof err.message === 'string' ? err.message : '';
  const rawNetCode =
    (typeof err.code === 'string' && err.code.trim()) ||
    (err.cause && typeof err.cause.code === 'string' && err.cause.code.trim()) ||
    '';
  const safeNetCode = /^[A-Z0-9_]{1,40}$/.test(rawNetCode) ? rawNetCode : '';

  if (msg.includes('Failed to retrieve verification certificates')) {
    return safeNetCode ? `cert_fetch_failed (${safeNetCode})` : 'cert_fetch_failed';
  }
  if (msg.includes('Wrong number of segments') || msg.includes("Can't parse token")) {
    return 'malformed_id_token';
  }
  if (msg.includes('No pem found for envelope')) {
    return 'unknown_signing_key';
  }
  if (msg.includes('Invalid token signature')) {
    return 'invalid_signature';
  }
  if (
    msg.includes('No issue time') ||
    msg.includes('No expiration time') ||
    msg.includes('iat field') ||
    msg.includes('exp field')
  ) {
    return 'invalid_time_claims';
  }
  if (msg.includes('Expiration time too far in future')) {
    return 'exp_too_far';
  }
  if (msg.includes('Token used too early')) {
    return 'token_used_too_early';
  }
  if (msg.includes('Token used too late')) {
    return 'token_expired';
  }
  if (msg.includes('Invalid issuer')) {
    return 'invalid_issuer';
  }
  if (msg.includes('Wrong recipient')) {
    return 'audience_mismatch';
  }
  if (safeNetCode) {
    return `network:${safeNetCode}`;
  }
  return 'id_token_verification_error';
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (_err) {
    return false;
  }
}

function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) {
    return false;
  }
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeGoogleErrorCode(errorCode) {
  const normalized = typeof errorCode === 'string' ? errorCode.trim() : '';
  return ALLOWED_GOOGLE_ERROR_CODES.has(normalized) ? normalized : 'google_auth_failed';
}

function getFrontendPageBase(env = process.env) {
  const baseRaw = String((env && env.FRONTEND_BASE_URL) || DEFAULT_FRONTEND_BASE_URL).trim();
  const base = baseRaw.replace(/\/+$/, '');
  const rawPagesPath = env && typeof env.FRONTEND_PAGES_PATH === 'string' ? env.FRONTEND_PAGES_PATH.trim() : '';
  if (rawPagesPath) {
    const cleanedPath = rawPagesPath.replace(/^\/+|\/+$/g, '');
    return cleanedPath ? `${base}/${cleanedPath}` : base;
  }
  const prefix = base.endsWith('/frontend') ? '' : '/frontend';
  return `${base}${prefix}/pages`;
}

function buildFrontendDashboardUrl(env = process.env) {
  return `${getFrontendPageBase(env)}/dashboard.html`;
}

function buildFrontendLoginErrorUrl(errorCode, env = process.env) {
  const safeCode = sanitizeGoogleErrorCode(errorCode);
  return `${getFrontendPageBase(env)}/login.html?googleError=${encodeURIComponent(safeCode)}`;
}

function sanitizeDisplayName(payload, normalizedEmail) {
  const candidates = [payload && payload.name, payload && payload.given_name];
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const cleaned = candidate.trim().replace(/\s+/g, ' ');
      if (cleaned) {
        return cleaned.slice(0, 120);
      }
    }
  }
  const localPart = String(normalizedEmail || '').split('@')[0] || '';
  const cleanedLocal = localPart.replace(/[._-]+/g, ' ').trim();
  return (cleanedLocal || 'Traveler').slice(0, 120);
}

function resolveGoogleConfig(env = process.env) {
  const clientId = String((env && env.GOOGLE_CLIENT_ID) || '').trim();
  const clientSecret = String((env && env.GOOGLE_CLIENT_SECRET) || '').trim();
  const backendBase = String((env && env.BACKEND_BASE_URL) || DEFAULT_BACKEND_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const rawCallbackUrl = String((env && env.GOOGLE_CALLBACK_URL) || '').trim();
  const callbackUrl = rawCallbackUrl || `${backendBase}/api/auth/google/callback`;

  const missing = [];
  if (!clientId) missing.push('GOOGLE_CLIENT_ID');
  if (!clientSecret) missing.push('GOOGLE_CLIENT_SECRET');
  if (missing.length > 0) {
    throw new GoogleAuthServiceError(
      `Google OAuth configuration is incomplete (${missing.join(', ')}).`,
      'GOOGLE_NOT_CONFIGURED',
      503
    );
  }

  if (!isValidHttpUrl(callbackUrl)) {
    throw new GoogleAuthServiceError(
      'Google OAuth callback URL configuration is invalid.',
      'GOOGLE_NOT_CONFIGURED',
      503
    );
  }

  return {
    clientId,
    clientSecret,
    callbackUrl,
  };
}

function createGoogleAuthService({
  env = process.env,
  oauthClientFactory = null,
} = {}) {
  function getConfig() {
    return resolveGoogleConfig(env);
  }

  function createClient() {
    const config = getConfig();
    if (typeof oauthClientFactory === 'function') {
      const customClient = oauthClientFactory({
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        redirectUri: config.callbackUrl,
      });
      return { client: customClient, config };
    }

    const client = new OAuth2Client({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      redirectUri: config.callbackUrl,
    });
    return { client, config };
  }

  async function createAuthorizationRequest() {
    const { client } = createClient();

    const state = crypto.randomBytes(32).toString('base64url');
    const nonce = crypto.randomBytes(32).toString('base64url');
    const pkce = await client.generateCodeVerifierAsync();

    if (!pkce || typeof pkce.codeVerifier !== 'string' || typeof pkce.codeChallenge !== 'string') {
      throw new GoogleAuthServiceError(
        'Unable to initialize PKCE challenge for Google OAuth.',
        'GOOGLE_AUTH_FAILED',
        500
      );
    }

    const authUrl = client.generateAuthUrl({
      access_type: 'online',
      scope: [...GOOGLE_OAUTH_SCOPES],
      state,
      nonce,
      code_challenge: pkce.codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
      prompt: 'select_account',
    });

    return {
      authUrl,
      oauthSessionData: {
        state,
        nonce,
        codeVerifier: pkce.codeVerifier,
        createdAt: Date.now(),
      },
    };
  }

  async function exchangeCodeAndVerify({ code, codeVerifier, expectedNonce }) {
    if (typeof code !== 'string' || !code.trim()) {
      throw new GoogleAuthServiceError(
        'Missing authorization code from Google callback.',
        'GOOGLE_AUTH_FAILED',
        400
      );
    }
    if (typeof codeVerifier !== 'string' || !codeVerifier) {
      throw new GoogleAuthServiceError(
        'Missing PKCE verifier for Google callback.',
        'GOOGLE_INVALID_STATE',
        400
      );
    }
    if (typeof expectedNonce !== 'string' || !expectedNonce) {
      throw new GoogleAuthServiceError(
        'Missing OAuth nonce for Google callback.',
        'GOOGLE_INVALID_STATE',
        400
      );
    }

    const { client, config } = createClient();

    let tokenResponse;
    try {
      tokenResponse = await client.getToken({
        code: code.trim(),
        codeVerifier,
        redirect_uri: config.callbackUrl,
      });
    } catch (err) {
      throw new GoogleAuthServiceError(
        'Unable to exchange Google authorization code.',
        'GOOGLE_AUTH_FAILED',
        401,
        {
          stage: 'code_exchange',
          safeDetail: extractSafeTokenExchangeDiagnostic(err),
        }
      );
    }

    const idToken =
      tokenResponse && tokenResponse.tokens && typeof tokenResponse.tokens.id_token === 'string'
        ? tokenResponse.tokens.id_token
        : '';

    if (!idToken) {
      throw new GoogleAuthServiceError(
        'Google token response did not include an ID token.',
        'GOOGLE_AUTH_FAILED',
        401,
        {
          stage: 'code_exchange',
          safeDetail: 'missing_id_token',
        }
      );
    }

    let ticket;
    try {
      ticket = await client.verifyIdToken({
        idToken,
        audience: config.clientId,
      });
    } catch (err) {
      throw new GoogleAuthServiceError(
        'Google ID token verification failed.',
        'GOOGLE_AUTH_FAILED',
        401,
        {
          stage: 'id_token_verify',
          safeDetail: extractSafeIdTokenVerifyDiagnostic(err),
        }
      );
    }

    const payload = ticket && typeof ticket.getPayload === 'function' ? ticket.getPayload() : null;
    if (!payload) {
      throw new GoogleAuthServiceError(
        'Google ID token payload was empty.',
        'GOOGLE_AUTH_FAILED',
        401
      );
    }

    if (!GOOGLE_ALLOWED_ISSUERS.has(payload.iss)) {
      throw new GoogleAuthServiceError(
        'Google ID token issuer is invalid.',
        'GOOGLE_AUTH_FAILED',
        401
      );
    }

    const audienceMatches = Array.isArray(payload.aud)
      ? payload.aud.includes(config.clientId)
      : payload.aud === config.clientId;
    if (!audienceMatches) {
      throw new GoogleAuthServiceError(
        'Google ID token audience mismatch.',
        'GOOGLE_AUTH_FAILED',
        401
      );
    }

    const googleSub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    if (!googleSub || googleSub.length > 255) {
      throw new GoogleAuthServiceError(
        'Google ID token subject claim is invalid.',
        'GOOGLE_AUTH_FAILED',
        401
      );
    }

    if (!timingSafeStringEqual(String(payload.nonce || ''), expectedNonce)) {
      throw new GoogleAuthServiceError(
        'Google ID token nonce mismatch.',
        'GOOGLE_AUTH_FAILED',
        401
      );
    }

    if (payload.email_verified !== true) {
      throw new GoogleAuthServiceError(
        'Your Google account email address must be verified before signing in.',
        'GOOGLE_EMAIL_UNVERIFIED',
        403
      );
    }

    const normalizedEmail = normalizeEmail(payload.email);
    if (!normalizedEmail || !isValidEmail(normalizedEmail) || normalizedEmail.length > 255) {
      throw new GoogleAuthServiceError(
        'Google account did not return a valid email address.',
        'GOOGLE_AUTH_FAILED',
        400
      );
    }

    return {
      googleSub,
      email: normalizedEmail,
      emailVerified: true,
      fullName: sanitizeDisplayName(payload, normalizedEmail),
    };
  }

  return {
    getConfig,
    createAuthorizationRequest,
    exchangeCodeAndVerify,
    buildDashboardUrl: () => buildFrontendDashboardUrl(env),
    buildLoginErrorUrl: (errorCode) => buildFrontendLoginErrorUrl(errorCode, env),
  };
}

const defaultGoogleAuthService = createGoogleAuthService();

module.exports = {
  GOOGLE_OAUTH_SCOPES,
  GOOGLE_OAUTH_STATE_TTL_MS,
  ALLOWED_GOOGLE_ERROR_CODES,
  GoogleAuthServiceError,
  timingSafeStringEqual,
  sanitizeGoogleErrorCode,
  buildFrontendDashboardUrl,
  buildFrontendLoginErrorUrl,
  resolveGoogleConfig,
  createGoogleAuthService,
  ...defaultGoogleAuthService,
};
