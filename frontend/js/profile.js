/* ==========================================================================
   Postcards & Pages — Profile & Settings Logic (Frontend Demonstration)
   ========================================================================== */

(function () {
  'use strict';

  const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const DEFAULT_AVATAR_SRC = '../assets/images/memory-cafe.jpg';

  const SAMPLE_PROFILE = {
    fullName: 'Ananya Rao',
    email: 'ananya.explorer@example.com',
    bio: 'Collecting sunlit postcards, mountain train rides, and quiet afternoons across every place I visit.',
    memberSince: 'March 2024',
    avatarSrc: DEFAULT_AVATAR_SRC,
    avatarAlt: 'Sample profile avatar showing a cozy travel journal cafe table',
  };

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

  function initProfilePage() {
    initSidebarDrawerSync();

    const profileState = { ...SAMPLE_PROFILE };
    const prefState = { ...DEFAULT_PREFERENCES };

    // Overview elements
    const overviewAvatar = document.getElementById('overview-avatar');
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
    let savedAvatarObjectUrl = null;

    function revokeUrl(url) {
      if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }

    window.addEventListener('beforeunload', () => {
      revokeUrl(pendingAvatarObjectUrl);
      revokeUrl(savedAvatarObjectUrl);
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

    function renderOverview() {
      if (overviewName) overviewName.textContent = profileState.fullName;
      if (overviewEmail) overviewEmail.textContent = profileState.email;
      if (overviewBio) overviewBio.textContent = profileState.bio;
      if (overviewMemberSince) {
        overviewMemberSince.textContent = `Member since ${profileState.memberSince}`;
      }
      if (overviewAvatar) {
        overviewAvatar.src = profileState.avatarSrc;
        overviewAvatar.alt = `${profileState.fullName} profile photograph`;
      }
    }

    function openEditPanel() {
      if (!editPanel) return;
      hideBanner(profileBanner);
      if (editNameInput) editNameInput.value = profileState.fullName;
      if (editEmailInput) editEmailInput.value = profileState.email;
      if (editBioInput) editBioInput.value = profileState.bio;
      if (editAvatarPreview) editAvatarPreview.src = profileState.avatarSrc;
      setFieldError(editNameInput, 'edit-name-error', '');
      setFieldError(editEmailInput, 'edit-email-error', '');
      setFieldError(null, 'edit-avatar-error', '');

      editPanel.classList.remove('is-hidden');
      if (openEditBtn) openEditBtn.setAttribute('aria-expanded', 'true');
      if (editNameInput) editNameInput.focus();
    }

    function closeEditPanel(discardPending) {
      if (!editPanel) return;
      if (discardPending && pendingAvatarObjectUrl) {
        revokeUrl(pendingAvatarObjectUrl);
        pendingAvatarObjectUrl = null;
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

        if (editAvatarPreview && pendingAvatarObjectUrl) {
          editAvatarPreview.src = pendingAvatarObjectUrl;
        }
      });
    }

    if (resetAvatarBtn) {
      resetAvatarBtn.addEventListener('click', () => {
        revokeUrl(pendingAvatarObjectUrl);
        pendingAvatarObjectUrl = null;
        if (editAvatarInput) editAvatarInput.value = '';
        if (editAvatarPreview) editAvatarPreview.src = DEFAULT_AVATAR_SRC;
        setFieldError(null, 'edit-avatar-error', '');
      });
    }

    if (editForm) {
      editForm.addEventListener('submit', (event) => {
        event.preventDefault();
        hideBanner(profileBanner);

        const nameVal = editNameInput ? editNameInput.value.trim() : '';
        const emailVal = editEmailInput ? editEmailInput.value.trim() : '';
        const bioVal = editBioInput ? editBioInput.value.trim() : '';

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

        profileState.fullName = nameVal;
        profileState.email = emailVal;
        profileState.bio = bioVal || SAMPLE_PROFILE.bio;

        if (pendingAvatarObjectUrl) {
          revokeUrl(savedAvatarObjectUrl);
          savedAvatarObjectUrl = pendingAvatarObjectUrl;
          pendingAvatarObjectUrl = null;
          profileState.avatarSrc = savedAvatarObjectUrl;
        } else if (editAvatarPreview && editAvatarPreview.src.includes('memory-cafe.jpg')) {
          revokeUrl(savedAvatarObjectUrl);
          savedAvatarObjectUrl = null;
          profileState.avatarSrc = DEFAULT_AVATAR_SRC;
        }

        renderOverview();
        closeEditPanel(false);
        showBanner(
          profileBanner,
          'success',
          'Profile preview updated (frontend demonstration only — changes are not saved to a server).'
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
          'success',
          `Preferences applied for preview (${
            prefState.defaultView === 'timeline' ? 'Timeline' : 'Grid'
          } view, ${prefState.memoriesPerPage} memories/page). Saved preferences will persist after backend integration.`
        );
      });
    }

    if (resetPrefsBtn) {
      resetPrefsBtn.addEventListener('click', () => {
        Object.assign(prefState, DEFAULT_PREFERENCES);
        syncPreferencesUI();
        showBanner(prefsBanner, 'info', 'Journal preferences restored to defaults.');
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
          'Password validation succeeded (frontend demonstration only — real password updates require backend authentication).'
        );
      });
    }

    // ------------------------------------------------------------------------
    // Sign Out Confirmation Modal
    // ------------------------------------------------------------------------
    if (confirmSignOutBtn) {
      confirmSignOutBtn.addEventListener('click', () => {
        if (window.PostcardsUI && typeof window.PostcardsUI.closeModal === 'function') {
          window.PostcardsUI.closeModal(document.getElementById('signout-modal'));
        }
        showBanner(
          passwordBanner,
          'info',
          'Sign-out preview confirmed. Session termination will be wired to Express sessions during backend integration.'
        );
      });
    }

    renderOverview();
    syncPreferencesUI();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initProfilePage);
  } else {
    initProfilePage();
  }
})();
