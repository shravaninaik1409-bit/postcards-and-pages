/* ==========================================================================
   POSTCARDS & PAGES — SHARED WORKSPACE AUTH GUARD & LOGOUT HELPER
   Protects authenticated journal pages via GET /api/auth/me and wires
   existing logout controls to POST /api/auth/logout.
   ========================================================================== */

(function (global) {
  'use strict';

  const authenticatedCallbacks = [];
  let cachedSession = null;
  let guardStarted = false;

  function runAuthenticatedCallbacks(session) {
    while (authenticatedCallbacks.length > 0) {
      const cb = authenticatedCallbacks.shift();
      try {
        cb(session);
      } catch (err) {
        console.error('Auth callback error:', err);
      }
    }
  }

  function onAuthenticated(callback) {
    if (typeof callback !== 'function') return;
    if (cachedSession && cachedSession.authenticated) {
      callback(cachedSession);
      return;
    }
    authenticatedCallbacks.push(callback);
  }

  function bindLogoutControl(options = {}) {
    const confirmButtonId = options.confirmButtonId || 'confirm-logout-btn';
    const errorBannerId = options.errorBannerId || 'logout-error-banner';
    const modalOpenSelector = options.modalOpenSelector || '';
    const redirectUrl = options.redirectUrl || 'login.html';

    const confirmBtn = document.getElementById(confirmButtonId);
    const errorBanner = document.getElementById(errorBannerId);
    let isLoggingOut = false;

    const clearLogoutError = () => {
      if (!errorBanner) return;
      errorBanner.textContent = '';
      errorBanner.className = 'alert alert--error is-hidden';
    };

    const showLogoutError = (message) => {
      if (!errorBanner) return;
      errorBanner.textContent = message;
      errorBanner.className = 'alert alert--error';
    };

    if (modalOpenSelector) {
      document.querySelectorAll(modalOpenSelector).forEach((trigger) => {
        trigger.addEventListener('click', clearLogoutError);
      });
    }

    if (!confirmBtn || confirmBtn.getAttribute('data-auth-logout-bound') === 'true') {
      return;
    }
    confirmBtn.setAttribute('data-auth-logout-bound', 'true');

    confirmBtn.addEventListener('click', async () => {
      if (isLoggingOut) return;
      clearLogoutError();

      if (!global.PostcardsAPI || typeof global.PostcardsAPI.logout !== 'function') {
        showLogoutError('API client could not be loaded. Please refresh the page and try again.');
        return;
      }

      isLoggingOut = true;
      confirmBtn.disabled = true;
      confirmBtn.classList.add('is-loading');

      try {
        await global.PostcardsAPI.logout();
        cachedSession = null;
        global.location.href = redirectUrl;
      } catch (error) {
        isLoggingOut = false;
        confirmBtn.disabled = false;
        confirmBtn.classList.remove('is-loading');
        showLogoutError(
          (error && error.message) || 'Unable to sign out right now. Please try again.'
        );
      }
    });
  }

  function protectWorkspacePage(options = {}) {
    const authGate = document.getElementById('dashboard-auth-gate');
    const loadingCard = document.getElementById('dashboard-auth-loading');
    const errorCard = document.getElementById('dashboard-auth-error');
    const errorMessageEl = document.getElementById('dashboard-auth-error-message');
    const retryBtn = document.getElementById('dashboard-retry-auth-btn');
    const dashboardShell = document.getElementById('dashboard-shell');
    const loginRedirect = options.loginRedirect || 'login.html';

    if (!authGate && !dashboardShell) {
      return;
    }

    let isCheckingAuth = false;

    function showLoadingState() {
      if (dashboardShell) dashboardShell.hidden = true;
      if (authGate) authGate.hidden = false;
      if (loadingCard) loadingCard.hidden = false;
      if (errorCard) errorCard.hidden = true;
    }

    function showConnectionError(message) {
      if (dashboardShell) dashboardShell.hidden = true;
      if (authGate) authGate.hidden = false;
      if (loadingCard) loadingCard.hidden = true;
      if (errorCard) errorCard.hidden = false;
      if (errorMessageEl) {
        errorMessageEl.textContent =
          message ||
          'Unable to reach the server. Please verify the backend is running on http://localhost:5000 and try again.';
      }
    }

    async function verifySession() {
      if (isCheckingAuth) return;
      isCheckingAuth = true;

      if (retryBtn) {
        retryBtn.disabled = true;
        retryBtn.classList.add('is-loading');
      }

      showLoadingState();

      if (!global.PostcardsAPI || typeof global.PostcardsAPI.getCurrentUser !== 'function') {
        isCheckingAuth = false;
        if (retryBtn) {
          retryBtn.disabled = false;
          retryBtn.classList.remove('is-loading');
        }
        showConnectionError('API client failed to load. Please refresh the page and try again.');
        return;
      }

      try {
        const session = await global.PostcardsAPI.getCurrentUser();
        if (!session || !session.authenticated || !session.user) {
          cachedSession = null;
          global.location.href = loginRedirect;
          return;
        }

        cachedSession = session;
        if (typeof options.onAuthenticated === 'function') {
          options.onAuthenticated(session);
        }
        runAuthenticatedCallbacks(session);

        if (authGate) authGate.hidden = true;
        if (dashboardShell) dashboardShell.hidden = false;

        if (global.PostcardsUI && typeof global.PostcardsUI.refreshReveal === 'function') {
          global.PostcardsUI.refreshReveal();
        }
      } catch (error) {
        cachedSession = null;
        showConnectionError(
          (error && error.message) ||
            'Unable to reach the server. Please verify the backend is running on http://localhost:5000 and try again.'
        );
      } finally {
        isCheckingAuth = false;
        if (retryBtn) {
          retryBtn.disabled = false;
          retryBtn.classList.remove('is-loading');
        }
      }
    }

    if (retryBtn && retryBtn.getAttribute('data-auth-retry-bound') !== 'true') {
      retryBtn.setAttribute('data-auth-retry-bound', 'true');
      retryBtn.addEventListener('click', () => {
        verifySession();
      });
    }

    verifySession();
  }

  function autoInit() {
    if (guardStarted) return;
    if (document.getElementById('dashboard-auth-gate')) {
      guardStarted = true;
      protectWorkspacePage();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }

  function getUserInitials(fullName, email) {
    const cleanName = String(fullName || '').trim();
    if (cleanName) {
      const parts = cleanName.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
      }
      return parts[0].slice(0, 2).toUpperCase();
    }

    const cleanEmail = String(email || '').trim();
    return cleanEmail ? cleanEmail[0].toUpperCase() : '?';
  }

  function isSafeImageUrl(pathValue, allowBlob = false) {
    const clean = String(pathValue || '').trim();
    if (!clean) return false;
    if (allowBlob && /^blob:/i.test(clean)) return true;
    return /^(\/(?!\/)|\.{1,2}\/|https?:\/\/)/i.test(clean);
  }

  global.PostcardsAuth = {
    protectWorkspacePage,
    onAuthenticated,
    bindLogoutControl,
    getUserInitials,
    isSafeImageUrl,
  };
})(window);
