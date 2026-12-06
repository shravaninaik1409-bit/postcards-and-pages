/* ==========================================================================
   Postcards & Pages — Profile & Settings Logic
   Loads real account details from GET /api/auth/me via PostcardsAPI/PostcardsAuth
   ========================================================================== */

(function () {
  'use strict';

  const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

  const DEFAULT_PREFERENCES = {
    dateFormat: 'dmy-long',
    defaultView: 'grid',
    memoriesPerPage: '9',
    showLocation: true,
  };

  const DATE_PREVIEW_MAP = {
    'dmy-long': '13 June 2026',
    'mdy-long': 'June 13, 2026',
    'dmy-slash': '13/06/2026',
    iso: '2026-06-13',
  };

  function initSidebarDrawerSync() {
    const navPanel = document.querySelector('[data-nav-panel]');
    const navToggle = document.querySelector('[data-nav-toggle]');
    if (!navPanel || !navToggle) return;

    navPanel.querySelectorAll('.sidebar-link').forEach((link) => {
      link.addEventListener('click', () => {
        if (navPanel.classList.contains('is-open')) {
          navPanel.classList.remove('is-open');
          navToggle.setAttribute('aria-expanded', 'false');
        }
      });
    });
  }

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function getInitials(fullName, email) {
    if (window.PostcardsAuth && typeof window.PostcardsAuth.getUserInitials === 'function') {
      return window.PostcardsAuth.getUserInitials(fullName, email);
    }
    const cleanName = String(fullName || '').trim();
    if (cleanName) return cleanName.slice(0, 2).toUpperCase();
    const cleanEmail = String(email || '').trim();
    return cleanEmail ? cleanEmail[0].toUpperCase() : '?';
  }

  function isSafeAvatarUrl(pathValue, allowBlob = false) {
    if (window.PostcardsAuth && typeof window.PostcardsAuth.isSafeImageUrl === 'function') {
      return window.PostcardsAuth.isSafeImageUrl(pathValue, allowBlob);
    }
    const clean = String(pathValue || '').trim();
    if (!clean) return false;
    if (allowBlob && /^blob:/i.test(clean)) return true;
    return /^(\/(?!\/)|\.{1,2}\/|https?:\/\/)/i.test(clean);
  }

  function formatMemberSince(createdAt) {
    if (!createdAt) return '';
    const parsed = new Date(createdAt);
    if (Number.isNaN(parsed.getTime())) return '';
    const monthYear = parsed.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
    return `Member since ${monthYear}`;
  }

  function initProfilePage() {
    initSidebarDrawerSync();

    const profileState = {
      fullName: '',
      email: '',
      bio: '',
      avatarPath: '',
      createdAt: '',
    };
    const prefState = { ...DEFAULT_PREFERENCES };

    // Overview elements
    const overviewAvatar = document.getElementById('overview-avatar');
    const overviewAvatarInitials = document.getElementById('overview-avatar-initials');
    const overviewName = document.getElementById('overview-name');
    const overviewEmail = document.getElementById('overview-email');
    const overviewBio = document.getElementById('overview-bio');
    const overviewMemberSince = document.getElementById('overview-member-since');
    const openEditBtn = document.getElementById('open-edit-profile-btn');
    const profileBanner = document.getElementById('profile-status-banner');

    // Edit profile elements
    const editPanel = document.getElementById('edit-profile-panel');
    const editForm = document.getElementById('edit-profile-form');
    const editNameInput = document.getElementById('edit-name');
    const editEmailInput = document.getElementById('edit-email');
    const editBioInput = document.getElementById('edit-bio');
    const editAvatarInput = document.getElementById('edit-avatar-input');
    const editAvatarPreview = document.getElementById('edit-avatar-preview');
    const editAvatarInitials = document.getElementById('edit-avatar-initials');
    const chooseAvatarBtn = document.getElementById('choose-avatar-btn');
    const resetAvatarBtn = document.getElementById('reset-avatar-btn');
    const cancelEditBtn = document.getElementById('cancel-edit-profile-btn');

    // Preferences elements
    const prefsForm = document.getElementById('preferences-form');
    const dateFormatSelect = document.getElementById('pref-date-format');
    const datePreviewNote = document.getElementById('pref-date-preview');
    const perPageSelect = document.getElementById('pref-per-page');
    const showLocationToggle = document.getElementById('pref-show-location');
    const locationStatusNote = document.getElementById('pref-location-status');
    const resetPrefsBtn = document.getElementById('reset-preferences-btn');
    const prefsBanner = document.getElementById('preferences-status-banner');

    // Password & Sign-out elements
    const passwordForm = document.getElementById('password-form');
    const currentPwdInput = document.getElementById('current-password');
    const newPwdInput = document.getElementById('new-password');
    const confirmPwdInput = document.getElementById('confirm-password');
    const passwordBanner = document.getElementById('password-status-banner');
    const confirmSignOutBtn = document.getElementById('confirm-demo-signout');

    let pendingAvatarObjectUrl = null;

    function revokeUrl(url) {
      if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }

    window.addEventListener('beforeunload', () => {
      revokeUrl(pendingAvatarObjectUrl);
    });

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

    function showBanner(bannerEl, type, message) {
      if (!bannerEl) return;
      bannerEl.textContent = message;
      bannerEl.className = `alert alert--${type}`;
    }

    function hideBanner(bannerEl) {
      if (!bannerEl) return;
      bannerEl.textContent = '';
      bannerEl.className = 'alert is-hidden';
    }

    function renderAvatarSlot(imgEl, initialsEl, avatarUrl, fullName, email, allowBlob = false) {
      const initials = getInitials(fullName, email);
      if (initialsEl) {
        initialsEl.textContent = initials;
      }

      if (imgEl && isSafeAvatarUrl(avatarUrl, allowBlob)) {
        if (initialsEl) initialsEl.hidden = true;
        imgEl.alt = fullName ? `${fullName} profile photograph` : 'Profile photograph';
        imgEl.onerror = () => {
          imgEl.hidden = true;
          imgEl.removeAttribute('src');
          if (initialsEl) initialsEl.hidden = false;
        };
        imgEl.src = avatarUrl;
        imgEl.hidden = false;
      } else {
        if (imgEl) {
          imgEl.hidden = true;
          imgEl.removeAttribute('src');
        }
        if (initialsEl) {
          initialsEl.hidden = false;
        }
      }
    }

    function renderOverview() {
      if (overviewName) {
        overviewName.textContent = profileState.fullName || profileState.email || 'Journal Account';
      }
      if (overviewEmail) {
        overviewEmail.textContent = profileState.email;
        overviewEmail.hidden = !profileState.email;
      }
      if (overviewBio) {
        overviewBio.textContent = profileState.bio || 'No personal bio added yet.';
      }
      if (overviewMemberSince) {
        const memberText = formatMemberSince(profileState.createdAt);
        overviewMemberSince.textContent = memberText;
        overviewMemberSince.hidden = !memberText;
      }
      renderAvatarSlot(
        overviewAvatar,
        overviewAvatarInitials,
        profileState.avatarPath,
        profileState.fullName,
        profileState.email,
        false
      );
    }

    function syncEditFormInputs() {
      if (editNameInput) editNameInput.value = profileState.fullName;
      if (editEmailInput) editEmailInput.value = profileState.email;
      if (editBioInput) editBioInput.value = profileState.bio;
      renderAvatarSlot(
        editAvatarPreview,
        editAvatarInitials,
        profileState.avatarPath,
        profileState.fullName,
        profileState.email,
        false
      );
    }

    function openEditPanel() {
      if (!editPanel) return;
      hideBanner(profileBanner);
      syncEditFormInputs();
      setFieldError(editNameInput, 'edit-name-error', '');
      setFieldError(editEmailInput, 'edit-email-error', '');
      setFieldError(null, 'edit-avatar-error', '');

      editPanel.classList.remove('is-hidden');
      if (openEditBtn) openEditBtn.setAttribute('aria-expanded', 'true');
      if (editNameInput) editNameInput.focus();
    }

    function closeEditPanel(discardPending) {
      if (!editPanel) return;
      if (discardPending) {
        revokeUrl(pendingAvatarObjectUrl);
        pendingAvatarObjectUrl = null;
        syncEditFormInputs();
      }
      if (editAvatarInput) editAvatarInput.value = '';
      editPanel.classList.add('is-hidden');
      if (openEditBtn) openEditBtn.setAttribute('aria-expanded', 'false');
    }

    if (openEditBtn) {
      openEditBtn.addEventListener('click', () => {
        const isClosed = editPanel && editPanel.classList.contains('is-hidden');
        if (isClosed) openEditPanel();
        else closeEditPanel(true);
      });
    }

    if (cancelEditBtn) {
      cancelEditBtn.addEventListener('click', () => closeEditPanel(true));
    }

    if (chooseAvatarBtn && editAvatarInput) {
      chooseAvatarBtn.addEventListener('click', () => editAvatarInput.click());
    }

    if (editAvatarInput) {
      editAvatarInput.addEventListener('change', (event) => {
        const file = event.target.files && event.target.files[0];
        if (!file) return;

        if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
          setFieldError(
            null,
            'edit-avatar-error',
            'Please choose a valid image file (JPG, PNG, WebP, or GIF).'
          );
          editAvatarInput.value = '';
          return;
        }

        setFieldError(null, 'edit-avatar-error', '');
        revokeUrl(pendingAvatarObjectUrl);
        pendingAvatarObjectUrl =
          typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(file)
            : '';

        if (pendingAvatarObjectUrl) {
          renderAvatarSlot(
            editAvatarPreview,
            editAvatarInitials,
            pendingAvatarObjectUrl,
            profileState.fullName,
            profileState.email,
            true
          );
        }
      });
    }

    if (resetAvatarBtn) {
      resetAvatarBtn.addEventListener('click', () => {
        revokeUrl(pendingAvatarObjectUrl);
        pendingAvatarObjectUrl = null;
        if (editAvatarInput) editAvatarInput.value = '';
        renderAvatarSlot(
          editAvatarPreview,
          editAvatarInitials,
          profileState.avatarPath,
          profileState.fullName,
          profileState.email,
          false
        );
        setFieldError(null, 'edit-avatar-error', '');
      });
    }

    if (editForm) {
      editForm.addEventListener('submit', (event) => {
        event.preventDefault();
        hideBanner(profileBanner);

        const nameVal = editNameInput ? editNameInput.value.trim() : '';
        const emailVal = editEmailInput ? editEmailInput.value.trim() : '';

        let firstInvalid = null;

        if (!nameVal) {
          setFieldError(editNameInput, 'edit-name-error', 'Full name cannot be empty.');
          firstInvalid = editNameInput;
        } else {
          setFieldError(editNameInput, 'edit-name-error', '');
        }

        if (!emailVal || !isValidEmail(emailVal)) {
          setFieldError(editEmailInput, 'edit-email-error', 'Please enter a valid email address.');
          if (!firstInvalid) firstInvalid = editEmailInput;
        } else {
          setFieldError(editEmailInput, 'edit-email-error', '');
        }

        if (firstInvalid) {
          firstInvalid.focus();
          return;
        }

        // Keep overview consistent with saved backend data until a profile-update API exists
        renderOverview();
        showBanner(
          profileBanner,
          'info',
          'Profile details were validated, but updates cannot be saved yet because no backend profile-update endpoint is connected. Your saved account details remain unchanged.'
        );
      });
    }

    // ------------------------------------------------------------------------
    // Journal Preferences
    // ------------------------------------------------------------------------
    function syncPreferencesUI() {
      if (dateFormatSelect) dateFormatSelect.value = prefState.dateFormat;
      if (datePreviewNote) {
        const sample = DATE_PREVIEW_MAP[prefState.dateFormat] || DATE_PREVIEW_MAP['dmy-long'];
        datePreviewNote.textContent = `Sample preview: ${sample}`;
      }
      if (perPageSelect) perPageSelect.value = prefState.memoriesPerPage;
      if (showLocationToggle) showLocationToggle.checked = prefState.showLocation;
      if (locationStatusNote) {
        locationStatusNote.textContent = prefState.showLocation
          ? 'Location labels are shown on memory cards.'
          : 'Location labels are hidden on memory cards.';
      }
      const viewRadio = document.querySelector(
        `input[name="defaultView"][value="${prefState.defaultView}"]`
      );
      if (viewRadio) viewRadio.checked = true;
    }

    if (dateFormatSelect) {
      dateFormatSelect.addEventListener('change', () => {
        prefState.dateFormat = dateFormatSelect.value;
        if (datePreviewNote) {
          datePreviewNote.textContent = `Sample preview: ${
            DATE_PREVIEW_MAP[prefState.dateFormat] || '13 June 2026'
          }`;
        }
        hideBanner(prefsBanner);
      });
    }

    if (showLocationToggle) {
      showLocationToggle.addEventListener('change', () => {
        prefState.showLocation = showLocationToggle.checked;
        if (locationStatusNote) {
          locationStatusNote.textContent = prefState.showLocation
            ? 'Location labels are shown on memory cards.'
            : 'Location labels are hidden on memory cards.';
        }
        hideBanner(prefsBanner);
      });
    }

    if (prefsForm) {
      prefsForm.addEventListener('submit', (event) => {
        event.preventDefault();
        if (dateFormatSelect) prefState.dateFormat = dateFormatSelect.value;
        if (perPageSelect) prefState.memoriesPerPage = perPageSelect.value;
        if (showLocationToggle) prefState.showLocation = showLocationToggle.checked;
        const checkedView = prefsForm.querySelector('input[name="defaultView"]:checked');
        if (checkedView) prefState.defaultView = checkedView.value;

        showBanner(
          prefsBanner,
          'info',
          `Preferences preview updated (${
            prefState.defaultView === 'timeline' ? 'Timeline' : 'Grid'
          } view, ${prefState.memoriesPerPage} memories/page). Backend preference persistence is not connected yet.`
        );
      });
    }

    if (resetPrefsBtn) {
      resetPrefsBtn.addEventListener('click', () => {
        Object.assign(prefState, DEFAULT_PREFERENCES);
        syncPreferencesUI();
        showBanner(prefsBanner, 'info', 'Journal preferences restored to defaults (preview only).');
      });
    }

    // ------------------------------------------------------------------------
    // Password Visibility Toggles & Change Password Demo Validation
    // ------------------------------------------------------------------------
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

    if (passwordForm) {
      passwordForm.addEventListener('submit', (event) => {
        event.preventDefault();
        hideBanner(passwordBanner);

        const currVal = currentPwdInput ? currentPwdInput.value : '';
        const newVal = newPwdInput ? newPwdInput.value : '';
        const confVal = confirmPwdInput ? confirmPwdInput.value : '';

        let firstInvalid = null;

        if (!currVal) {
          setFieldError(
            currentPwdInput,
            'current-password-error',
            'Please enter your current password.'
          );
          firstInvalid = currentPwdInput;
        } else {
          setFieldError(currentPwdInput, 'current-password-error', '');
        }

        if (newVal.length < 8) {
          setFieldError(
            newPwdInput,
            'new-password-error',
            'New password must be at least 8 characters long.'
          );
          if (!firstInvalid) firstInvalid = newPwdInput;
        } else if (currVal && newVal === currVal) {
          setFieldError(
            newPwdInput,
            'new-password-error',
            'New password must be different from your current password.'
          );
          if (!firstInvalid) firstInvalid = newPwdInput;
        } else {
          setFieldError(newPwdInput, 'new-password-error', '');
        }

        if (!confVal || confVal !== newVal) {
          setFieldError(
            confirmPwdInput,
            'confirm-password-error',
            'Confirm password must match your new password.'
          );
          if (!firstInvalid) firstInvalid = confirmPwdInput;
        } else {
          setFieldError(confirmPwdInput, 'confirm-password-error', '');
        }

        if (firstInvalid) {
          firstInvalid.focus();
          return;
        }

        passwordForm.reset();
        document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
          const targetId = btn.getAttribute('data-toggle-password');
          const input = document.getElementById(targetId);
          if (input) input.type = 'password';
          btn.textContent = 'Show';
          btn.setAttribute('aria-pressed', 'false');
        });

        showBanner(
          passwordBanner,
          'info',
          'Password validation succeeded (frontend demonstration only — password updates are not connected to the server yet).'
        );
      });
    }

    // ------------------------------------------------------------------------
    // Sign Out Confirmation Modal (Real Backend Logout)
    // ------------------------------------------------------------------------
    if (window.PostcardsAuth && typeof window.PostcardsAuth.bindLogoutControl === 'function') {
      window.PostcardsAuth.bindLogoutControl({
        confirmButtonId: 'confirm-demo-signout',
        errorBannerId: 'signout-error-banner',
        modalOpenSelector: '[data-modal-open="signout-modal"]',
      });
    } else if (confirmSignOutBtn) {
      confirmSignOutBtn.addEventListener('click', () => {
        const errorBanner = document.getElementById('signout-error-banner');
        if (errorBanner) {
          errorBanner.textContent = 'Sign-out helper could not be loaded. Please refresh and try again.';
          errorBanner.className = 'alert alert--error';
        }
      });
    }

    function applyAuthenticatedSession(session) {
      const safeUser = session && session.user && typeof session.user === 'object' ? session.user : {};
      const safePrefs =
        session && session.preferences && typeof session.preferences === 'object'
          ? session.preferences
          : null;

      profileState.fullName = String(safeUser.fullName ?? safeUser.full_name ?? '').trim();
      profileState.email = String(safeUser.email ?? '').trim();
      profileState.bio = String(safeUser.bio ?? '').trim();
      profileState.avatarPath = String(safeUser.avatarPath ?? safeUser.avatar_path ?? '').trim();
      profileState.createdAt = safeUser.createdAt ?? safeUser.created_at ?? '';

      if (safePrefs) {
        if (safePrefs.dateFormat && DATE_PREVIEW_MAP[safePrefs.dateFormat]) {
          prefState.dateFormat = safePrefs.dateFormat;
        }
        if (safePrefs.defaultView === 'grid' || safePrefs.defaultView === 'timeline') {
          prefState.defaultView = safePrefs.defaultView;
        }
        if (safePrefs.memoriesPerPage !== undefined && safePrefs.memoriesPerPage !== null) {
          prefState.memoriesPerPage = String(safePrefs.memoriesPerPage);
        }
        if (typeof safePrefs.showLocation === 'boolean') {
          prefState.showLocation = safePrefs.showLocation;
        }
      }

      renderOverview();
      syncEditFormInputs();
      syncPreferencesUI();
    }

    syncPreferencesUI();

    if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
      window.PostcardsAuth.onAuthenticated(applyAuthenticatedSession);
    } else if (window.PostcardsAPI && typeof window.PostcardsAPI.getCurrentUser === 'function') {
      window.PostcardsAPI.getCurrentUser()
        .then((session) => {
          if (!session || !session.authenticated || !session.user) {
            window.location.href = 'login.html';
            return;
          }
          applyAuthenticatedSession(session);
        })
        .catch((error) => {
          showBanner(
            profileBanner,
            'error',
            (error && error.message) || 'Unable to load your account details right now.'
          );
        });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initProfilePage);
  } else {
    initProfilePage();
  }
})();
