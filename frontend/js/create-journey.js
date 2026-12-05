/* ==========================================================================
   Postcards & Pages — Create New Journey Form Logic (Frontend Demo Only)
   ========================================================================== */

(function () {
  'use strict';

  const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

  function formatFileSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDateRange(startValue, endValue) {
    if (!startValue && !endValue) return 'Dates to be added';
    const formatOne = (iso) => {
      const [year, month, day] = iso.split('-').map(Number);
      if (!year || !month || !day) return iso;
      const d = new Date(year, month - 1, day);
      return d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    };
    if (startValue && endValue) {
      return `${formatOne(startValue)} – ${formatOne(endValue)}`;
    }
    if (startValue) return `Starts ${formatOne(startValue)}`;
    return `Ends ${formatOne(endValue)}`;
  }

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

  function initCreateJourneyForm() {
    initSidebarDrawerSync();

    const form = document.getElementById('create-journey-form');
    if (!form) return;

    const titleInput = document.getElementById('journey-title');
    const destinationInput = document.getElementById('journey-destination');
    const countryInput = document.getElementById('journey-country');
    const startDateInput = document.getElementById('journey-start-date');
    const endDateInput = document.getElementById('journey-end-date');
    const descriptionInput = document.getElementById('journey-description');
    const coverInput = document.getElementById('journey-cover-input');
    const chooseCoverBtn = document.getElementById('choose-cover-btn');
    const replaceCoverBtn = document.getElementById('replace-cover-btn');
    const removeCoverBtn = document.getElementById('remove-cover-btn');
    const submitBtn = document.getElementById('save-journey-btn');

    const emptyCoverBox = document.getElementById('cover-upload-empty');
    const coverPreviewWrap = document.getElementById('cover-preview-wrap');
    const coverPreviewImg = document.getElementById('cover-preview-img');
    const coverFileName = document.getElementById('cover-file-name');
    const statusBanner = document.getElementById('form-status-banner');

    // Live Album Preview Elements
    const liveTitle = document.getElementById('preview-title');
    const liveLocation = document.getElementById('preview-location');
    const liveDates = document.getElementById('preview-dates');
    const liveDescription = document.getElementById('preview-description');
    const liveImg = document.getElementById('preview-card-img');
    const livePlaceholder = document.getElementById('preview-card-placeholder');

    let currentObjectUrl = null;
    let selectedFile = null;

    function setFieldError(field, errorId, message) {
      const errorEl = document.getElementById(errorId);
      if (field) {
        field.classList.toggle('is-invalid', Boolean(message));
        field.setAttribute('aria-invalid', message ? 'true' : 'false');
      }
      if (errorEl) {
        errorEl.textContent = message || '';
        errorEl.classList.toggle('is-hidden', !message);
      }
    }

    function clearStatusBanner() {
      if (!statusBanner) return;
      statusBanner.textContent = '';
      statusBanner.className = 'alert is-hidden';
    }

    function showStatusBanner(type, message) {
      if (!statusBanner) return;
      statusBanner.textContent = message;
      statusBanner.className = `alert alert--${type}`;
    }

    function updateLivePreview() {
      const titleVal = titleInput.value.trim();
      const destVal = destinationInput.value.trim();
      const countryVal = countryInput.value.trim();
      const descVal = descriptionInput.value.trim();

      if (liveTitle) {
        liveTitle.textContent = titleVal || 'Untitled Journey';
      }

      if (liveLocation) {
        if (destVal && countryVal) {
          liveLocation.textContent = `${destVal}, ${countryVal}`;
        } else {
          liveLocation.textContent = destVal || countryVal || 'Destination, Country';
        }
      }

      if (liveDates) {
        liveDates.textContent = formatDateRange(startDateInput.value, endDateInput.value);
      }

      if (liveDescription) {
        liveDescription.textContent =
          descVal || 'Your notes and opening thoughts for this chapter will appear here.';
      }
    }

    function revokeCurrentPreviewUrl() {
      if (currentObjectUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(currentObjectUrl);
      }
      currentObjectUrl = null;
    }

    function clearCoverImage() {
      revokeCurrentPreviewUrl();
      selectedFile = null;
      if (coverInput) coverInput.value = '';
      if (coverPreviewImg) coverPreviewImg.removeAttribute('src');
      if (coverFileName) coverFileName.textContent = '';
      if (coverPreviewWrap) coverPreviewWrap.classList.add('is-hidden');
      if (emptyCoverBox) emptyCoverBox.classList.remove('is-hidden');

      if (liveImg) {
        liveImg.removeAttribute('src');
        liveImg.classList.add('is-hidden');
      }
      if (livePlaceholder) livePlaceholder.classList.remove('is-hidden');
      setFieldError(null, 'cover-error', '');
    }

    function applyCoverImage(file) {
      if (!file) return;

      if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
        setFieldError(
          null,
          'cover-error',
          'Please select a valid image file (JPG, PNG, WebP, or GIF).'
        );
        if (coverInput) coverInput.value = '';
        return;
      }

      setFieldError(null, 'cover-error', '');
      revokeCurrentPreviewUrl();
      selectedFile = file;

      if (typeof URL.createObjectURL === 'function') {
        currentObjectUrl = URL.createObjectURL(file);
      }

      const showPreview = (src) => {
        if (coverPreviewImg) coverPreviewImg.src = src;
        if (coverFileName) {
          coverFileName.textContent = `${file.name} (${formatFileSize(file.size)})`;
        }
        if (emptyCoverBox) emptyCoverBox.classList.add('is-hidden');
        if (coverPreviewWrap) coverPreviewWrap.classList.remove('is-hidden');

        if (liveImg) {
          liveImg.src = src;
          liveImg.classList.remove('is-hidden');
        }
        if (livePlaceholder) livePlaceholder.classList.add('is-hidden');
      };

      if (currentObjectUrl) {
        showPreview(currentObjectUrl);
      } else if (typeof FileReader !== 'undefined') {
        const reader = new FileReader();
        reader.onload = (e) => showPreview(e.target.result);
        reader.readAsDataURL(file);
      }
    }

    function validateDates() {
      const startVal = startDateInput.value;
      const endVal = endDateInput.value;

      if (startVal && endVal && endVal < startVal) {
        setFieldError(
          endDateInput,
          'end-date-error',
          'End date cannot be earlier than the start date.'
        );
        return false;
      }

      setFieldError(endDateInput, 'end-date-error', '');
      return true;
    }

    function validateForm() {
      let firstInvalid = null;

      const checkRequired = (input, errorId, message) => {
        const valid = input.value.trim().length > 0;
        setFieldError(input, errorId, valid ? '' : message);
        if (!valid && !firstInvalid) firstInvalid = input;
        return valid;
      };

      const titleOk = checkRequired(
        titleInput,
        'title-error',
        'Please enter a title for your journey.'
      );
      const destOk = checkRequired(
        destinationInput,
        'destination-error',
        'Please enter a destination.'
      );
      const countryOk = checkRequired(
        countryInput,
        'country-error',
        'Please enter a country.'
      );
      const datesOk = validateDates();
      if (!datesOk && !firstInvalid) firstInvalid = endDateInput;

      if (firstInvalid) {
        firstInvalid.focus();
      }

      return titleOk && destOk && countryOk && datesOk;
    }

    // Event bindings
    [titleInput, destinationInput, countryInput, descriptionInput].forEach((input) => {
      input.addEventListener('input', () => {
        clearStatusBanner();
        updateLivePreview();
        if (input === titleInput && input.value.trim()) setFieldError(input, 'title-error', '');
        if (input === destinationInput && input.value.trim()) {
          setFieldError(input, 'destination-error', '');
        }
        if (input === countryInput && input.value.trim()) setFieldError(input, 'country-error', '');
      });
    });

    [startDateInput, endDateInput].forEach((dateInput) => {
      dateInput.addEventListener('change', () => {
        clearStatusBanner();
        validateDates();
        updateLivePreview();
      });
    });

    if (chooseCoverBtn && coverInput) {
      chooseCoverBtn.addEventListener('click', () => coverInput.click());
    }

    if (replaceCoverBtn && coverInput) {
      replaceCoverBtn.addEventListener('click', () => coverInput.click());
    }

    if (removeCoverBtn) {
      removeCoverBtn.addEventListener('click', () => {
        clearStatusBanner();
        clearCoverImage();
      });
    }

    if (coverInput) {
      coverInput.addEventListener('change', (event) => {
        clearStatusBanner();
        const file = event.target.files && event.target.files[0];
        if (file) applyCoverImage(file);
      });
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      clearStatusBanner();

      if (!validateForm()) {
        showStatusBanner('error', 'Please review the highlighted fields before continuing.');
        return;
      }

      if (submitBtn) {
        submitBtn.classList.add('is-loading');
        submitBtn.disabled = true;
      }

      // Frontend-only demonstration feedback (no backend persistence yet)
      window.setTimeout(() => {
        if (submitBtn) {
          submitBtn.classList.remove('is-loading');
          submitBtn.disabled = false;
        }
        const photoNote = selectedFile
          ? ` Cover photograph "${selectedFile.name}" was previewed locally.`
          : '';
        showStatusBanner(
          'info',
          `Journey preview validated for "${titleInput.value.trim()}".${photoNote} Permanent saving will be enabled once backend API integration is implemented.`
        );
      }, 280);
    });

    updateLivePreview();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCreateJourneyForm);
  } else {
    initCreateJourneyForm();
  }
})();
