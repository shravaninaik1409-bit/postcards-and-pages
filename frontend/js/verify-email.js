/* ==========================================================================
   Postcards & Pages — Email Verification Page Logic
   ========================================================================== */

(function () {
  'use strict';

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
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

  function initVerifyEmailPage() {
    const loadingState = document.getElementById('verify-loading-state');
    const successState = document.getElementById('verify-success-state');
    const successMessage = document.getElementById('verify-success-message');
    const errorState = document.getElementById('verify-error-state');
    const errorEyebrow = document.getElementById('verify-error-eyebrow');
    const errorTitle = document.getElementById('verify-error-title');
    const errorMessage = document.getElementById('verify-error-message');
    const retryBtn = document.getElementById('verify-retry-btn');

    const resendForm = document.getElementById('verify-resend-form');
    const resendEmailInput = document.getElementById('verify-resend-email');
    const resendBtn = document.getElementById('verify-resend-btn');
    const resendBanner = document.getElementById('verify-resend-banner');

    function showView(viewName) {
      if (loadingState) loadingState.classList.toggle('is-hidden', viewName !== 'loading');
      if (successState) successState.classList.toggle('is-hidden', viewName !== 'success');
      if (errorState) errorState.classList.toggle('is-hidden', viewName !== 'error');
    }

    function showErrorDetails({ eyebrow, title, message, allowRetry = false }) {
      if (errorEyebrow) errorEyebrow.textContent = eyebrow || 'Verification Issue';
      if (errorTitle) errorTitle.textContent = title || 'Unable to Verify Email';
      if (errorMessage) errorMessage.textContent = message || 'Unable to verify this link.';
      if (retryBtn) retryBtn.classList.toggle('is-hidden', !allowRetry);
      showView('error');
    }

    const params = new URLSearchParams(window.location.search || '');
    const verificationToken = (params.get('token') || '').trim();

    // Scrub raw token from address bar once captured in memory
    if (
      verificationToken &&
      window.history &&
      typeof window.history.replaceState === 'function' &&
      window.location &&
      window.location.pathname
    ) {
      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch (_err) {
        // Ignore history restriction in non-browser environments
      }
    }

    let isVerifying = false;

    async function verifyToken() {
      if (isVerifying) return;

      if (!verificationToken) {
        showErrorDetails({
          eyebrow: 'Missing Token',
          title: 'Verification Link Incomplete',
          message:
            'No verification token was found in this link. Open the full link from your email or request a new verification email below.',
          allowRetry: false,
        });
        return;
      }

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        showErrorDetails({
          eyebrow: 'Client Error',
          title: 'Unable to Reach Verification Service',
          message: 'API client could not be loaded. Please refresh the page and try again.',
          allowRetry: true,
        });
        return;
      }

      isVerifying = true;
      showView('loading');

      try {
        const res = await window.PostcardsAPI.get(
          `/auth/verify-email?token=${encodeURIComponent(verificationToken)}`
        );
        if (successMessage) {
          successMessage.textContent =
            (res && res.message) ||
            'Your email address has been verified. You can now sign in to your travel journal.';
        }
        showView('success');
      } catch (error) {
        const code = error && error.data && error.data.code ? error.data.code : '';
        const status = error ? error.status : 0;

        if (code === 'VERIFICATION_TOKEN_EXPIRED') {
          showErrorDetails({
            eyebrow: 'Link Expired',
            title: 'Verification Link Expired',
            message:
              (error && error.message) ||
              'This verification link has expired. Enter your email below to receive a new verification link.',
            allowRetry: false,
          });
        } else if (code === 'INVALID_VERIFICATION_TOKEN' || code === 'INVALID_OR_USED_TOKEN') {
          showErrorDetails({
            eyebrow: 'Invalid or Used Link',
            title: 'Link Cannot Be Used',
            message:
              (error && error.message) ||
              'This verification link is invalid or has already been used. If you still need to verify, request a new link below or try signing in.',
            allowRetry: false,
          });
        } else if (status === 429) {
          showErrorDetails({
            eyebrow: 'Too Many Attempts',
            title: 'Please Wait a Moment',
            message:
              (error && error.message) ||
              'Too many verification attempts. Please wait a few minutes and try again.',
            allowRetry: true,
          });
        } else {
          showErrorDetails({
            eyebrow: 'Connection Issue',
            title: 'Unable to Verify Right Now',
            message:
              (error && error.message) ||
              'Unable to complete verification right now. Please try again.',
            allowRetry: true,
          });
        }
      } finally {
        isVerifying = false;
      }
    }

    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        verifyToken();
      });
    }

    let isResending = false;

    if (resendEmailInput) {
      resendEmailInput.addEventListener('input', () => {
        clearStatusBanner(resendBanner);
        if (resendEmailInput.value.trim() && isValidEmail(resendEmailInput.value.trim())) {
          setFieldError(resendEmailInput, 'verify-resend-email-error', '');
        }
      });
    }

    if (resendForm) {
      resendForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (isResending) return;

        clearStatusBanner(resendBanner);

        const emailVal = resendEmailInput ? resendEmailInput.value.trim() : '';
        if (!emailVal) {
          setFieldError(resendEmailInput, 'verify-resend-email-error', 'Please enter your email address.');
          if (resendEmailInput) resendEmailInput.focus();
          return;
        }
        if (!isValidEmail(emailVal)) {
          setFieldError(resendEmailInput, 'verify-resend-email-error', 'Please enter a valid email address.');
          if (resendEmailInput) resendEmailInput.focus();
          return;
        }
        setFieldError(resendEmailInput, 'verify-resend-email-error', '');

        if (!window.PostcardsAPI || typeof window.PostcardsAPI.post !== 'function') {
          showStatusBanner(
            resendBanner,
            'error',
            'API client could not be loaded. Please refresh and try again.'
          );
          return;
        }

        isResending = true;
        if (resendBtn) {
          resendBtn.classList.add('is-loading');
          resendBtn.disabled = true;
        }

        try {
          const res = await window.PostcardsAPI.post('/auth/resend-verification', {
            email: emailVal,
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
          if (resendBtn) {
            resendBtn.classList.remove('is-loading');
            resendBtn.disabled = false;
          }
        }
      });
    }

    verifyToken();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initVerifyEmailPage);
  } else {
    initVerifyEmailPage();
  }
})();
