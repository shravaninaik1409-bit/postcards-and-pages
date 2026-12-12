/* ==========================================================================
   Postcards & Pages — Register Page & Email Verification Confirmation
   ========================================================================== */

(function () {
  'use strict';

  const GOOGLE_ERROR_MESSAGES = Object.freeze({
    google_cancelled:
      'Google sign-in was cancelled. You can try again or create an account with your email.',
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
      'Google sign-in is currently unavailable. Please register with your email and password.',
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

  function evaluatePassword(password) {
    const rules = {
      length: password.length >= 8,
      upper: /[A-Z]/.test(password),
      lower: /[a-z]/.test(password),
      number: /[0-9]/.test(password),
    };
    const metCount = Object.values(rules).filter(Boolean).length;
    return { rules, metCount };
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

  function initRegisterPage() {
    initPasswordToggles();

    const form = document.getElementById('register-form');
    if (!form) return;

    const nameInput = document.getElementById('register-name');
    const emailInput = document.getElementById('register-email');
    const passwordInput = document.getElementById('register-password');
    const confirmInput = document.getElementById('register-confirm-password');
    const termsInput = document.getElementById('register-terms');
    const submitBtn = document.getElementById('register-submit-btn');
    const googleBtn = document.getElementById('register-google-btn');
    const statusBanner = document.getElementById('register-status-banner');
    const formContainer = document.getElementById('register-form-container');
    const verificationPanel = document.getElementById('register-verification-panel');
    const verificationEyebrow = document.getElementById('register-verification-eyebrow');
    const verificationTitle = document.getElementById('register-verification-title');
    const verificationMessage = document.getElementById('register-verification-message');
    const verificationEmailEl = document.getElementById('register-verification-email');
    const resendBanner = document.getElementById('register-resend-banner');
    const resendBtn = document.getElementById('register-resend-btn');

    const strengthLabel = document.getElementById('strength-label');
    const strengthBars = Array.from(document.querySelectorAll('[data-strength-bar]'));
    const ruleElements = {
      length: document.getElementById('rule-length'),
      upper: document.getElementById('rule-upper'),
      lower: document.getElementById('rule-lower'),
      number: document.getElementById('rule-number'),
    };

    function updatePasswordStrengthUI() {
      const pwd = passwordInput ? passwordInput.value : '';
      const { rules, metCount } = evaluatePassword(pwd);

      Object.keys(ruleElements).forEach((key) => {
        if (ruleElements[key]) {
          ruleElements[key].classList.toggle('is-met', Boolean(rules[key]));
        }
      });

      let toneClass = '';
      let text = 'Enter a password';
      if (pwd.length > 0) {
        if (metCount <= 1) {
          toneClass = 'is-weak';
          text = 'Weak';
        } else if (metCount <= 3) {
          toneClass = 'is-fair';
          text = metCount === 2 ? 'Fair' : 'Good';
        } else {
          toneClass = 'is-strong';
          text = 'Strong';
        }
      }

      if (strengthLabel) {
        strengthLabel.textContent = text;
        strengthLabel.className = `strength-label-value${toneClass ? ` ${toneClass}` : ''}`;
      }

      strengthBars.forEach((bar, index) => {
        bar.className = 'strength-bar';
        if (pwd.length > 0 && index < metCount) {
          bar.classList.add(toneClass);
        }
      });
    }

    function validateForm() {
      let firstInvalid = null;

      const nameVal = nameInput ? nameInput.value.trim() : '';
      if (!nameVal) {
        setFieldError(nameInput, 'register-name-error', 'Please enter your full name.');
        firstInvalid = nameInput;
      } else {
        setFieldError(nameInput, 'register-name-error', '');
      }

      const emailVal = emailInput ? emailInput.value.trim() : '';
      if (!emailVal) {
        setFieldError(emailInput, 'register-email-error', 'Please enter your email address.');
        if (!firstInvalid) firstInvalid = emailInput;
      } else if (!isValidEmail(emailVal)) {
        setFieldError(emailInput, 'register-email-error', 'Please enter a valid email address.');
        if (!firstInvalid) firstInvalid = emailInput;
      } else {
        setFieldError(emailInput, 'register-email-error', '');
      }

      const pwdVal = passwordInput ? passwordInput.value : '';
      const { metCount } = evaluatePassword(pwdVal);
      if (!pwdVal) {
        setFieldError(passwordInput, 'register-password-error', 'Please create a password.');
        if (!firstInvalid) firstInvalid = passwordInput;
      } else if (metCount < 4) {
        setFieldError(
          passwordInput,
          'register-password-error',
          'Password must meet all requirements below (8+ characters, uppercase, lowercase, and a number).'
        );
        if (!firstInvalid) firstInvalid = passwordInput;
      } else {
        setFieldError(passwordInput, 'register-password-error', '');
      }

      const confirmVal = confirmInput ? confirmInput.value : '';
      if (!confirmVal) {
        setFieldError(confirmInput, 'register-confirm-error', 'Please confirm your password.');
        if (!firstInvalid) firstInvalid = confirmInput;
      } else if (confirmVal !== pwdVal) {
        setFieldError(confirmInput, 'register-confirm-error', 'Passwords do not match.');
        if (!firstInvalid) firstInvalid = confirmInput;
      } else {
        setFieldError(confirmInput, 'register-confirm-error', '');
      }

      const termsChecked = Boolean(termsInput && termsInput.checked);
      if (!termsChecked) {
        setFieldError(
          termsInput,
          'register-terms-error',
          'Please acknowledge the Terms & Privacy note before continuing.'
        );
        if (!firstInvalid) firstInvalid = termsInput;
      } else {
        setFieldError(termsInput, 'register-terms-error', '');
      }

      if (firstInvalid) firstInvalid.focus();
      return !firstInvalid;
    }

    if (nameInput) {
      nameInput.addEventListener('input', () => {
        clearStatusBanner(statusBanner);
        if (nameInput.value.trim()) setFieldError(nameInput, 'register-name-error', '');
      });
    }

    if (emailInput) {
      emailInput.addEventListener('input', () => {
        clearStatusBanner(statusBanner);
        if (emailInput.value.trim() && isValidEmail(emailInput.value.trim())) {
          setFieldError(emailInput, 'register-email-error', '');
        }
      });
    }

    if (passwordInput) {
      passwordInput.addEventListener('input', () => {
        clearStatusBanner(statusBanner);
        updatePasswordStrengthUI();
        if (evaluatePassword(passwordInput.value).metCount === 4) {
          setFieldError(passwordInput, 'register-password-error', '');
        }
        if (confirmInput && confirmInput.value && confirmInput.value === passwordInput.value) {
          setFieldError(confirmInput, 'register-confirm-error', '');
        }
      });
    }

    if (confirmInput) {
      confirmInput.addEventListener('input', () => {
        clearStatusBanner(statusBanner);
        if (passwordInput && confirmInput.value === passwordInput.value) {
          setFieldError(confirmInput, 'register-confirm-error', '');
        }
      });
    }

    if (termsInput) {
      termsInput.addEventListener('change', () => {
        clearStatusBanner(statusBanner);
        if (termsInput.checked) setFieldError(termsInput, 'register-terms-error', '');
      });
    }

    function resetPasswordVisibility() {
      if (passwordInput) {
        passwordInput.value = '';
        passwordInput.type = 'password';
      }
      if (confirmInput) {
        confirmInput.value = '';
        confirmInput.type = 'password';
      }
      document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
        btn.textContent = 'Show';
        btn.setAttribute('aria-pressed', 'false');
      });
      updatePasswordStrengthUI();
    }

    function applyServerErrors(errors) {
      const fieldMap = {
        fullName: { input: nameInput, errorId: 'register-name-error' },
        email: { input: emailInput, errorId: 'register-email-error' },
        password: { input: passwordInput, errorId: 'register-password-error' },
        confirmPassword: { input: confirmInput, errorId: 'register-confirm-error' },
        terms: { input: termsInput, errorId: 'register-terms-error' },
      };

      let firstInvalid = null;
      Object.keys(fieldMap).forEach((key) => {
        const message = errors[key];
        const target = fieldMap[key];
        if (typeof message === 'string' && message.trim()) {
          setFieldError(target.input, target.errorId, message);
          if (!firstInvalid && target.input) {
            firstInvalid = target.input;
          }
        }
      });

      if (firstInvalid) {
        firstInvalid.focus();
      }
    }

    let isSubmitting = false;
    let isResending = false;
    let isNavigatingToGoogle = false;
    let hasUserInteracted = false;
    let hasInitialNotice = false;
    let registeredEmail = '';

    function resetGoogleButtonState() {
      isNavigatingToGoogle = false;
      if (googleBtn) {
        googleBtn.classList.remove('is-loading');
        googleBtn.disabled = false;
        googleBtn.removeAttribute('aria-busy');
      }
    }

    function showVerificationConfirmation(emailAddress, apiResponse) {
      registeredEmail = String(emailAddress || '').trim();
      const emailDelivered = !(apiResponse && apiResponse.emailDelivered === false);

      if (formContainer) formContainer.classList.add('is-hidden');
      if (verificationPanel) {
        verificationPanel.classList.remove('is-hidden');
        verificationPanel.classList.toggle('is-warning', !emailDelivered);
      }

      if (verificationEyebrow) {
        verificationEyebrow.textContent = emailDelivered ? 'Verify Your Email' : 'Delivery Delayed';
      }
      if (verificationTitle) {
        verificationTitle.textContent = emailDelivered
          ? 'Check Your Inbox'
          : 'Account Created — Verify Your Email';
      }
      if (verificationMessage && verificationEmailEl) {
        verificationMessage.textContent = '';
        if (emailDelivered) {
          verificationMessage.append(
            'We sent a verification link to ',
            verificationEmailEl,
            '. Please verify your email address before signing in.'
          );
        } else {
          verificationMessage.append(
            'Your account for ',
            verificationEmailEl,
            ' was created, but we could not send the verification email right now. Please verify your email before signing in.'
          );
        }
      }
      if (verificationEmailEl) {
        verificationEmailEl.textContent = registeredEmail;
      }

      if (!emailDelivered) {
        showStatusBanner(
          resendBanner,
          'error',
          (apiResponse && apiResponse.message) ||
            'Verification email could not be delivered right now. Use Resend Verification Email below to try again.'
        );
      } else {
        clearStatusBanner(resendBanner);
      }
    }

    const markInteracted = () => {
      hasUserInteracted = true;
    };
    if (nameInput) nameInput.addEventListener('input', markInteracted);
    if (emailInput) emailInput.addEventListener('input', markInteracted);
    if (passwordInput) passwordInput.addEventListener('input', markInteracted);
    if (confirmInput) confirmInput.addEventListener('input', markInteracted);
    if (termsInput) termsInput.addEventListener('change', markInteracted);

    const googleErrorMessage = consumeGoogleErrorFromQuery();
    if (googleErrorMessage) {
      hasInitialNotice = true;
      showStatusBanner(statusBanner, 'error', googleErrorMessage);
    }

    if (googleBtn) {
      googleBtn.addEventListener('click', () => {
        if (isNavigatingToGoogle || isSubmitting) return;
        isNavigatingToGoogle = true;
        hasUserInteracted = true;
        clearStatusBanner(statusBanner);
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

      if (!validateForm()) {
        showStatusBanner(statusBanner, 'error', 'Please resolve the highlighted fields below.');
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
        fullName: nameInput ? nameInput.value.trim() : '',
        email: emailInput ? emailInput.value.trim() : '',
        password: passwordInput ? passwordInput.value : '',
        confirmPassword: confirmInput ? confirmInput.value : '',
        terms: Boolean(termsInput && termsInput.checked),
      };

      try {
        const res = await window.PostcardsAPI.post('/auth/register', payload);
        isSubmitting = false;
        if (submitBtn) {
          submitBtn.classList.remove('is-loading');
          submitBtn.disabled = false;
        }
        resetPasswordVisibility();
        const confirmedEmail =
          (res && res.user && res.user.email) ? res.user.email : payload.email;
        showVerificationConfirmation(confirmedEmail, res);
      } catch (error) {
        isSubmitting = false;
        if (submitBtn) {
          submitBtn.classList.remove('is-loading');
          submitBtn.disabled = false;
        }

        if (error && error.errors) {
          applyServerErrors(error.errors);
        } else if (error && error.status === 409 && emailInput) {
          setFieldError(emailInput, 'register-email-error', error.message);
          emailInput.focus();
        }

        const errorMessage =
          (error && error.message) || 'Unable to create your account right now. Please try again.';
        showStatusBanner(statusBanner, 'error', errorMessage);
      }
    });

    if (resendBtn) {
      resendBtn.addEventListener('click', async () => {
        if (isResending || !registeredEmail) return;
        clearStatusBanner(resendBanner);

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
            email: registeredEmail,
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

    updatePasswordStrengthUI();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initRegisterPage);
  } else {
    initRegisterPage();
  }
})();
