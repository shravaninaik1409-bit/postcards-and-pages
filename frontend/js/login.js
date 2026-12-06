/* ==========================================================================
   Postcards & Pages — Login Page Interactions (Frontend Demo Only)
   ========================================================================== */

(function () {
  'use strict';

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
    const statusBanner = document.getElementById('login-status-banner');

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

    let isSubmitting = false;
    let hasUserInteracted = false;

    const markInteracted = () => {
      hasUserInteracted = true;
    };
    if (emailInput) emailInput.addEventListener('input', markInteracted);
    if (passwordInput) passwordInput.addEventListener('input', markInteracted);
    if (rememberInput) rememberInput.addEventListener('change', markInteracted);

    if (window.PostcardsAPI && typeof window.PostcardsAPI.redirectIfAuthenticated === 'function') {
      window.PostcardsAPI.redirectIfAuthenticated('dashboard.html', (error) => {
        if (hasUserInteracted || isSubmitting) return;
        const message =
          (error && error.message) ||
          'Unable to reach the authentication server. Please verify the backend is running on http://localhost:5000.';
        showStatusBanner(statusBanner, 'error', message);
      });
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      hasUserInteracted = true;
      if (isSubmitting) return;

      clearStatusBanner(statusBanner);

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

        const errorMessage =
          (error && error.message) || 'Unable to sign in right now. Please try again.';
        showStatusBanner(statusBanner, 'error', errorMessage);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLoginPage);
  } else {
    initLoginPage();
  }
})();
