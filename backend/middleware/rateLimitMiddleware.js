const { rateLimit } = require('express-rate-limit');

function createJsonLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // Relies on Express `trust proxy` (configured via TRUST_PROXY in server.js)
    // so req.ip reflects the real client IP behind reverse proxies.
    handler(_req, res) {
      return res.status(429).json({
        status: 'error',
        code: 'RATE_LIMIT_EXCEEDED',
        message,
      });
    },
  });
}

function createAuthRateLimiters() {
  return {
    registerLimiter: createJsonLimiter({
      windowMs: 15 * 60 * 1000,
      max: 30,
      message: 'Too many registration attempts. Please wait a few minutes and try again.',
    }),
    loginLimiter: createJsonLimiter({
      windowMs: 15 * 60 * 1000,
      max: 30,
      message: 'Too many sign-in attempts. Please wait a few minutes and try again.',
    }),
    verifyEmailLimiter: createJsonLimiter({
      windowMs: 15 * 60 * 1000,
      max: 40,
      message: 'Too many verification attempts. Please wait a few minutes and try again.',
    }),
    resendVerificationLimiter: createJsonLimiter({
      windowMs: 15 * 60 * 1000,
      max: 8,
      message: 'Too many verification email requests. Please wait a few minutes and try again.',
    }),
    googleOAuthStartLimiter: createJsonLimiter({
      windowMs: 15 * 60 * 1000,
      max: 30,
      message: 'Too many Google sign-in attempts. Please wait a few minutes and try again.',
    }),
  };
}

const defaultLimiters = createAuthRateLimiters();

module.exports = {
  createAuthRateLimiters,
  ...defaultLimiters,
};
