const express = require('express');
const authController = require('../controllers/authController');
const { requireAuth } = require('../middleware/authMiddleware');
const {
  registerLimiter,
  loginLimiter,
  verifyEmailLimiter,
  resendVerificationLimiter,
  googleOAuthStartLimiter,
} = require('../middleware/rateLimitMiddleware');

function createAuthRouter({ controller = authController, limiters } = {}) {
  const activeLimiters = limiters || {
    registerLimiter,
    loginLimiter,
    verifyEmailLimiter,
    resendVerificationLimiter,
    googleOAuthStartLimiter,
  };

  const router = express.Router();

  router.post('/register', activeLimiters.registerLimiter, controller.register);
  router.get('/verify-email', activeLimiters.verifyEmailLimiter, controller.verifyEmail);
  router.post(
    '/resend-verification',
    activeLimiters.resendVerificationLimiter,
    controller.resendVerification
  );
  router.post('/login', activeLimiters.loginLimiter, controller.login);
  router.get('/google', activeLimiters.googleOAuthStartLimiter, controller.googleAuthStart);
  router.get('/google/callback', controller.googleAuthCallback);
  router.post('/logout', controller.logout);
  router.get('/me', requireAuth, controller.getCurrentUser);

  return router;
}

module.exports = createAuthRouter();
module.exports.createAuthRouter = createAuthRouter;
