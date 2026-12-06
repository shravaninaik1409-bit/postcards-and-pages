/* ==========================================================================
   Postcards & Pages — Forgot Password Interactions (Frontend Demo Only)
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

  function initForgotPasswordPage() {
    const form = document.getElementById('forgot-password-form');
    if (!form) return;

    const emailInput = document.getElementById('forgot-email');
    const submitBtn = document.getElementById('forgot-submit-btn');
    const formContainer = document.getElementById('forgot-form-container');
    const successState = document.getElementById('forgot-success-state');
    const successEmailEl = document.getElementById('forgot-success-email');
    const tryAnotherBtn = document.getElementById('forgot-try-another');

    if (emailInput) {
      emailInput.addEventListener('input', () => {
        if (emailInput.value.trim() && isValidEmail(emailInput.value.trim())) {
          setFieldError(emailInput, 'forgot-email-error', '');
        }
      });
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const emailVal = emailInput ? emailInput.value.trim() : '';

      if (!emailVal) {
        setFieldError(emailInput, 'forgot-email-error', 'Please enter your email address.');
        if (emailInput) emailInput.focus();
        return;
      }

      if (!isValidEmail(emailVal)) {
        setFieldError(emailInput, 'forgot-email-error', 'Please enter a valid email address.');
        if (emailInput) emailInput.focus();
        return;
      }

      setFieldError(emailInput, 'forgot-email-error', '');

      if (submitBtn) {
        submitBtn.classList.add('is-loading');
        submitBtn.disabled = true;
      }

      window.setTimeout(() => {
        if (submitBtn) {
          submitBtn.classList.remove('is-loading');
          submitBtn.disabled = false;
        }
        if (successEmailEl) successEmailEl.textContent = emailVal;
        if (formContainer) formContainer.classList.add('is-hidden');
        if (successState) successState.classList.remove('is-hidden');
      }, 280);
    });

    if (tryAnotherBtn) {
      tryAnotherBtn.addEventListener('click', () => {
        if (successState) successState.classList.add('is-hidden');
        if (formContainer) formContainer.classList.remove('is-hidden');
        if (emailInput) {
          emailInput.value = '';
          emailInput.focus();
        }
        setFieldError(emailInput, 'forgot-email-error', '');
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initForgotPasswordPage);
  } else {
    initForgotPasswordPage();
  }
})();
