/**
 * Ensures the current request has an authenticated Express session.
 * Rejects unauthenticated requests with HTTP 401 JSON.
 */
function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({
      status: 'error',
      message: 'Authentication required. Please sign in.',
    });
  }
  return next();
}

module.exports = {
  requireAuth,
};
