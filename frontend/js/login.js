/* ==========================================================================
   Postcards & Pages — Login Page & Email Verification Handling
   ========================================================================== */

(function () {
  'use strict';

  const GOOGLE_ERROR_MESSAGES = Object.freeze({
    google_cancelled:
      'Google sign-in was cancelled. You can try again or sign in with your email and password.',
    google_invalid_state:
      'Your Google sign-in session could not be verified. Please try again.',
    google_expired:
      'Your Google sign-in session expired before completion. Please try again.',
    google_email_unverified:
      'Your Google account email address is not verified. Please verify it with Google before continuing.',
    google_existing_unverified:
      'An account with this email already exists and has not been verified yet. Please verify your email address before signing in.',
    google_account_conflict:
      'This email address is already linked to a different Google account. Please sign in using your original method.',
    google_auth_failed:
      'Unable to complete Google sign-in right now. Please try again.',
    google_not_configured:
      'Google sign-in is currently unavailable. Please sign in with your email and password.',
  });

  function getGoogleAuthUrl() {
    if (window.PostcardsAPI && window.PostcardsAPI.API_BASE_URL) {
      const apiBase = String(window.PostcardsAPI.API_BASE_URL).replace(/\/+$/, '');
      return `${apiBase}/auth/google`;
    }
    const host =
      window.location && typeof window.location.hostname === 'string'
        ? window.location.hostname.toLowerCase()
        : '';
    const isLocal = !host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    return `${isLocal ? 'http://localhost:5000/api' : '/api'}/auth/google`;
  }

  function consumeGoogleErrorFromQuery() {
    try {
      const search = window.location && window.location.search ? window.location.search : '';
      if (!search) return '';

      const params = new URLSearchParams(search);
      if (!params.has('googleError')) return '';

      const rawCode = String(params.get('googleError') || '').trim();
      const message = Object.prototype.hasOwnProperty.call(GOOGLE_ERROR_MESSAGES, rawCode)
        ? GOOGLE_ERROR_MESSAGES[rawCode]
        : GOOGLE_ERROR_MESSAGES.google_auth_failed;

      if (window.history && typeof window.history.replaceState === 'function') {
        const url = new URL(window.location.href);
        url.searchParams.delete('googleError');
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }

      return message;
    } catch (_err) {
      return '';
    }
  }

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function setFieldError(input, errorId, message) {
    const errorEl = document.getElementById(errorId);
    if (input) {
      input.classList.toggle('is-invalid', Boolean(message));
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
    }
    if (errorEl) {
      errorEl.textContent = message || '';
      errorEl.classList.toggle('is-hidden', !message);
    }
  }

  function showStatusBanner(banner, type, message) {
    if (!banner) return;
    banner.textContent = message;
    banner.className = `alert alert--${type}`;
  }

  function clearStatusBanner(banner) {
    if (!banner) return;
    banner.textContent = '';
    banner.className = 'alert is-hidden';
  }

  function initPasswordToggles() {
    document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-toggle-password');
        const input = document.getElementById(targetId);
        if (!input) return;

        const isHidden = input.type === 'password';
        input.type = isHidden ? 'text' : 'password';
        btn.textContent = isHidden ? 'Hide' : 'Show';
        btn.setAttribute('aria-pressed', String(isHidden));
      });
    });
  }

  function initLoginPage() {
    initPasswordToggles();

    const form = document.getElementById('login-form');
    if (!form) return;

    const emailInput = document.getElementById('login-email');
    const passwordInput = document.getElementById('login-password');
    const rememberInput = document.getElementById('login-remember');
    const submitBtn = document.getElementById('login-submit-btn');
    const googleBtn = document.getElementById('login-google-btn');
    const statusBanner = document.getElementById('login-status-banner');
    const verificationBox = document.getElementById('login-verification-box');
    const resendBanner = document.getElementById('login-resend-banner');
    const resendBtn = document.getElementById('login-resend-btn');

    let isSubmitting = false;
    let isResending = false;
    let isNavigatingToGoogle = false;
    let hasUserInteracted = false;
    let hasInitialNotice = false;
    let unverifiedEmail = '';

    function resetGoogleButtonState() {
      isNavigatingToGoogle = false;
      if (googleBtn) {
        googleBtn.classList.remove('is-loading');
        googleBtn.disabled = false;
        googleBtn.removeAttribute('aria-busy');
      }
    }

    function hideVerificationBox() {
      if (verificationBox) verificationBox.classList.add('is-hidden');
      clearStatusBanner(resendBanner);
    }

    function checkQueryNotices() {
      const googleErrorMessage = consumeGoogleErrorFromQuery();
      if (googleErrorMessage) {
        hasInitialNotice = true;
        showStatusBanner(statusBanner, 'error', googleErrorMessage);
        return;
      }

      try {
        const search = window.location && window.location.search ? window.location.search : '';
        const params = new URLSearchParams(search);
        if (params.get('verified') === '1') {
          hasInitialNotice = true;
          showStatusBanner(
            statusBanner,
            'success',
            'Your email address has been verified! You can now sign in to your journal.'
          );
        }
      } catch (_err) {
        // Ignore query parse fallback
      }
    }

    function validateForm() {
      let firstInvalid = null;

      const emailVal = emailInput ? emailInput.value.trim() : '';
      if (!emailVal) {
        setFieldError(emailInput, 'login-email-error', 'Please enter your email address.');
        firstInvalid = emailInput;
      } else if (!isValidEmail(emailVal)) {
        setFieldError(emailInput, 'login-email-error', 'Please enter a valid email address.');
        firstInvalid = emailInput;
      } else {
        setFieldError(emailInput, 'login-email-error', '');
      }

      const pwdVal = passwordInput ? passwordInput.value : '';
      if (!pwdVal) {
        setFieldError(passwordInput, 'login-password-error', 'Please enter your password.');
        if (!firstInvalid) firstInvalid = passwordInput;
      } else {
        setFieldError(passwordInput, 'login-password-error', '');
      }

      if (firstInvalid) firstInvalid.focus();
      return !firstInvalid;
    }

    if (emailInput) {
      emailInput.addEventListener('input', () => {
        clearStatusBanner(statusBanner);
        hideVerificationBox();
        unverifiedEmail = '';
        if (emailInput.value.trim() && isValidEmail(emailInput.value.trim())) {
          setFieldError(emailInput, 'login-email-error', '');
        }
      });
    }

    if (passwordInput) {
      passwordInput.addEventListener('input', () => {
        clearStatusBanner(statusBanner);
        if (passwordInput.value) {
          setFieldError(passwordInput, 'login-password-error', '');
        }
      });
    }

    const markInteracted = () => {
      hasUserInteracted = true;
    };
    if (emailInput) emailInput.addEventListener('input', markInteracted);
    if (passwordInput) passwordInput.addEventListener('input', markInteracted);
    if (rememberInput) rememberInput.addEventListener('change', markInteracted);

    checkQueryNotices();

    if (googleBtn) {
      googleBtn.addEventListener('click', () => {
        if (isNavigatingToGoogle || isSubmitting) return;
        isNavigatingToGoogle = true;
        hasUserInteracted = true;
        clearStatusBanner(statusBanner);
        hideVerificationBox();
        googleBtn.classList.add('is-loading');
        googleBtn.disabled = true;
        googleBtn.setAttribute('aria-busy', 'true');
        window.location.assign(getGoogleAuthUrl());
      });
    }

    window.addEventListener('pageshow', resetGoogleButtonState);

    if (window.PostcardsAPI && typeof window.PostcardsAPI.redirectIfAuthenticated === 'function') {
      window.PostcardsAPI.redirectIfAuthenticated('dashboard.html', (error) => {
        if (hasUserInteracted || isSubmitting || hasInitialNotice) return;
        const message =
          (error && error.message) ||
          'Unable to reach the authentication server right now. Please check your connection and try again.';
        showStatusBanner(statusBanner, 'error', message);
      });
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      hasUserInteracted = true;
      if (isSubmitting || isNavigatingToGoogle) return;

      clearStatusBanner(statusBanner);
      hideVerificationBox();

      if (!validateForm()) {
        showStatusBanner(statusBanner, 'error', 'Please check the highlighted fields to continue.');
        return;
      }

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.post !== 'function') {
        showStatusBanner(
          statusBanner,
          'error',
          'API client could not be loaded. Please refresh the page and try again.'
        );
        return;
      }

      isSubmitting = true;
      if (submitBtn) {
        submitBtn.classList.add('is-loading');
        submitBtn.disabled = true;
      }

      const payload = {
        email: emailInput ? emailInput.value.trim() : '',
        password: passwordInput ? passwordInput.value : '',
        remember: Boolean(rememberInput && rememberInput.checked),
      };

      try {
        await window.PostcardsAPI.post('/auth/login', payload);
        if (passwordInput) {
          passwordInput.value = '';
          passwordInput.type = 'password';
        }
        document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
          btn.textContent = 'Show';
          btn.setAttribute('aria-pressed', 'false');
        });

        showStatusBanner(statusBanner, 'success', 'Signed in! Redirecting to your journal...');
        window.location.href = 'dashboard.html';
      } catch (error) {
        isSubmitting = false;
        if (submitBtn) {
          submitBtn.classList.remove('is-loading');
          submitBtn.disabled = false;
        }

        const isUnverified =
          error &&
          error.status === 403 &&
          error.data &&
          error.data.code === 'EMAIL_NOT_VERIFIED';

        if (isUnverified) {
          unverifiedEmail = payload.email;
          if (verificationBox) verificationBox.classList.remove('is-hidden');
          clearStatusBanner(resendBanner);
          showStatusBanner(
            statusBanner,
            'error',
            (error && error.message) ||
              'Please verify your email address before signing in.'
          );
          return;
        }

        const errorMessage =
          (error && error.message) || 'Unable to sign in right now. Please try again.';
        showStatusBanner(statusBanner, 'error', errorMessage);
      }
    });

    if (resendBtn) {
      resendBtn.addEventListener('click', async () => {
        if (isResending) return;
        clearStatusBanner(resendBanner);

        const targetEmail = unverifiedEmail || (emailInput ? emailInput.value.trim() : '');
        if (!targetEmail || !isValidEmail(targetEmail)) {
          showStatusBanner(
            resendBanner,
            'error',
            'Please enter a valid email address above before requesting a verification link.'
          );
          if (emailInput) emailInput.focus();
          return;
        }

        if (!window.PostcardsAPI || typeof window.PostcardsAPI.post !== 'function') {
          showStatusBanner(
            resendBanner,
            'error',
            'API client could not be loaded. Please refresh the page and try again.'
          );
          return;
        }

        isResending = true;
        resendBtn.classList.add('is-loading');
        resendBtn.disabled = true;

        try {
          const res = await window.PostcardsAPI.post('/auth/resend-verification', {
            email: targetEmail,
          });
          showStatusBanner(
            resendBanner,
            'success',
            (res && res.message) ||
              'If an unverified account exists for that email address, a verification email has been sent.'
          );
        } catch (error) {
          showStatusBanner(
            resendBanner,
            'error',
            (error && error.message) ||
              'Unable to resend verification email right now. Please try again shortly.'
          );
        } finally {
          isResending = false;
          resendBtn.classList.remove('is-loading');
          resendBtn.disabled = false;
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLoginPage);
  } else {
    initLoginPage();
  }
})();
