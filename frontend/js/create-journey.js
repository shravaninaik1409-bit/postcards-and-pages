/* ==========================================================================
   Postcards & Pages — Create & Edit Journey Integration (MySQL + Express API)
   ========================================================================== */

(function () {
  'use strict';

  const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const MAX_COVER_BYTES = 8 * 1024 * 1024;

  function parsePositiveJourneyId(rawId) {
    if (typeof rawId !== 'string' || !/^[1-9]\d*$/.test(rawId.trim())) {
      return null;
    }
    const num = Number(rawId.trim());
    if (!Number.isSafeInteger(num) || num <= 0 || num > 4294967295) {
      return null;
    }
    return num;
  }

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
    const coverPartialActions = document.getElementById('cover-partial-actions');
    const retryCoverUploadBtn = document.getElementById('retry-cover-upload-btn');
    const continueToAlbumLink = document.getElementById('continue-to-album-link');

    // Live Album Preview Elements
    const liveTitle = document.getElementById('preview-title');
    const liveLocation = document.getElementById('preview-location');
    const liveDates = document.getElementById('preview-dates');
    const liveDescription = document.getElementById('preview-description');
    const liveImg = document.getElementById('preview-card-img');
    const livePlaceholder = document.getElementById('preview-card-placeholder');

    const params = new URLSearchParams(window.location.search);
    const isEditMode = (params.get('mode') || '').trim().toLowerCase() === 'edit';
    const rawEditId = params.get('id');
    const editJourneyId = isEditMode ? parsePositiveJourneyId(rawEditId || '') : null;

    let currentObjectUrl = null;
    let selectedCoverFile = null;
    let savedJourneyId = isEditMode && editJourneyId ? editJourneyId : null;
    let hasPartialCoverFailure = false;
    let isSubmitting = false;
    let isEditReady = !isEditMode;
    const loadedJourneyMeta = {
      state: null,
      latitude: null,
      longitude: null,
      coverImagePath: null,
    };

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

    function hidePartialActions() {
      if (coverPartialActions) coverPartialActions.classList.add('is-hidden');
    }

    function showPartialActions(journeyId) {
      if (continueToAlbumLink && journeyId) {
        continueToAlbumLink.href = `album.html?id=${encodeURIComponent(journeyId)}`;
      }
      if (coverPartialActions) coverPartialActions.classList.remove('is-hidden');
    }

    function clearStatusBanner() {
      if (!statusBanner) return;
      statusBanner.textContent = '';
      statusBanner.className = 'alert is-hidden';
      if (!hasPartialCoverFailure) {
        hidePartialActions();
      }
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
      selectedCoverFile = null;
      revokeCurrentPreviewUrl();
      if (coverInput) coverInput.value = '';
      setFieldError(null, 'cover-error', '');

      if (loadedJourneyMeta.coverImagePath) {
        applyExistingCoverPreview(loadedJourneyMeta.coverImagePath);
        return;
      }

      if (coverPreviewImg) coverPreviewImg.removeAttribute('src');
      if (coverFileName) coverFileName.textContent = '';
      if (coverPreviewWrap) coverPreviewWrap.classList.add('is-hidden');
      if (emptyCoverBox) emptyCoverBox.classList.remove('is-hidden');

      if (liveImg) {
        liveImg.removeAttribute('src');
        liveImg.classList.add('is-hidden');
      }
      if (livePlaceholder) livePlaceholder.classList.remove('is-hidden');
    }

    function applyCoverImage(file) {
      if (!file) return;

      if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
        selectedCoverFile = null;
        if (coverInput) coverInput.value = '';
        setFieldError(
          null,
          'cover-error',
          'Please select a valid image file (JPG, PNG, WebP, or GIF).'
        );
        return;
      }

      if (file.size > MAX_COVER_BYTES) {
        selectedCoverFile = null;
        if (coverInput) coverInput.value = '';
        setFieldError(
          null,
          'cover-error',
          'Cover photograph must be 8 MB or smaller.'
        );
        return;
      }

      selectedCoverFile = file;
      setFieldError(null, 'cover-error', '');
      revokeCurrentPreviewUrl();

      if (typeof URL.createObjectURL === 'function') {
        currentObjectUrl = URL.createObjectURL(file);
      }

      const showPreview = (src) => {
        if (coverPreviewImg) coverPreviewImg.src = src;
        if (coverFileName) {
          coverFileName.textContent = `${file.name} (${formatFileSize(file.size)})`;
        }
        if (removeCoverBtn) removeCoverBtn.classList.remove('is-hidden');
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
      const startVal = startDateInput.value.trim();
      const endVal = endDateInput.value.trim();

      if (endVal && !startVal) {
        setFieldError(
          endDateInput,
          'end-date-error',
          'Start date is required when an end date is provided.'
        );
        return false;
      }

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

    function applyServerValidationErrors(errors) {
      const fieldMap = {
        title: { input: titleInput, errorId: 'title-error' },
        destination: { input: destinationInput, errorId: 'destination-error' },
        country: { input: countryInput, errorId: 'country-error' },
        startDate: { input: startDateInput, errorId: 'end-date-error' },
        endDate: { input: endDateInput, errorId: 'end-date-error' },
      };

      let firstInvalid = null;
      Object.keys(fieldMap).forEach((key) => {
        const msg = errors[key];
        const target = fieldMap[key];
        if (typeof msg === 'string' && msg.trim()) {
          setFieldError(target.input, target.errorId, msg);
          if (!firstInvalid && target.input) firstInvalid = target.input;
        }
      });

      if (firstInvalid) firstInvalid.focus();
    }

    function configureEditHeadingAndLinks(journeyId) {
      document.title = 'Edit Journey — Postcards & Pages';
      const headerEl = document.querySelector('.create-header');
      if (headerEl) {
        const eyebrow = headerEl.querySelector('.section-eyebrow');
        const heading = headerEl.querySelector('.section-title');
        const subtitle = headerEl.querySelector('.section-subtitle');
        const backLink = headerEl.querySelector('.back-link');
        if (eyebrow) eyebrow.textContent = 'Edit Album';
        if (heading) heading.textContent = 'Edit Journey Details';
        if (subtitle) subtitle.textContent = 'Update the title, destination, dates, or story notes for this chapter.';
        if (backLink && journeyId) {
          backLink.href = `album.html?id=${encodeURIComponent(journeyId)}`;
          backLink.textContent = '← Back to Album';
        }
      }
      const cancelLink =
        form.querySelector('.form-actions a.btn') || form.querySelector('a.btn');
      if (cancelLink && journeyId) {
        cancelLink.href = `album.html?id=${encodeURIComponent(journeyId)}`;
      }
      if (submitBtn) {
        submitBtn.textContent = 'Update Journey';
      }
    }

    function resetToEmptyCoverPreview() {
      if (coverPreviewImg) coverPreviewImg.removeAttribute('src');
      if (coverFileName) coverFileName.textContent = '';
      if (coverPreviewWrap) coverPreviewWrap.classList.add('is-hidden');
      if (emptyCoverBox) emptyCoverBox.classList.remove('is-hidden');
      if (liveImg) {
        liveImg.removeAttribute('src');
        liveImg.classList.add('is-hidden');
      }
      if (livePlaceholder) livePlaceholder.classList.remove('is-hidden');
    }

    function applyExistingCoverPreview(coverImagePath) {
      const resolvedUrl =
        window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
          ? window.PostcardsAPI.resolveMediaUrl(coverImagePath)
          : '';
      if (!resolvedUrl) {
        resetToEmptyCoverPreview();
        return;
      }

      if (coverPreviewImg) {
        coverPreviewImg.onerror = () => {
          coverPreviewImg.onerror = null;
          resetToEmptyCoverPreview();
        };
        coverPreviewImg.src = resolvedUrl;
      }
      if (coverFileName) {
        coverFileName.textContent = 'Current saved cover photograph';
      }
      if (removeCoverBtn) removeCoverBtn.classList.add('is-hidden');
      if (emptyCoverBox) emptyCoverBox.classList.add('is-hidden');
      if (coverPreviewWrap) coverPreviewWrap.classList.remove('is-hidden');

      if (liveImg) {
        liveImg.onerror = () => {
          liveImg.onerror = null;
          liveImg.classList.add('is-hidden');
          if (livePlaceholder) livePlaceholder.classList.remove('is-hidden');
        };
        liveImg.src = resolvedUrl;
        liveImg.classList.remove('is-hidden');
      }
      if (livePlaceholder) livePlaceholder.classList.add('is-hidden');
    }

    async function uploadCoverForJourney(journeyId, file) {
      const formData = new FormData();
      formData.append('coverImage', file);
      return window.PostcardsAPI.post(`/journeys/${encodeURIComponent(journeyId)}/cover`, formData);
    }

    async function loadJourneyForEdit() {
      if (!editJourneyId) {
        isEditReady = false;
        if (submitBtn) submitBtn.disabled = true;
        showStatusBanner(
          'error',
          'Invalid journey ID. Please open a valid journey before editing.'
        );
        return;
      }

      configureEditHeadingAndLinks(editJourneyId);
      isEditReady = false;
      if (submitBtn) submitBtn.disabled = true;
      showStatusBanner('info', 'Loading journey details...');

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        showStatusBanner('error', 'API client could not be loaded. Please refresh and try again.');
        return;
      }

      try {
        const res = await window.PostcardsAPI.get(`/journeys/${encodeURIComponent(editJourneyId)}`);
        const journey = res && res.journey ? res.journey : null;
        if (!journey) {
          showStatusBanner('error', 'Journey not found.');
          return;
        }

        titleInput.value = journey.title || '';
        destinationInput.value = journey.destination || '';
        countryInput.value = journey.country || '';
        startDateInput.value = journey.startDate || '';
        endDateInput.value = journey.endDate || '';
        descriptionInput.value = journey.description || '';

        loadedJourneyMeta.state = journey.state ?? null;
        loadedJourneyMeta.latitude = journey.latitude ?? null;
        loadedJourneyMeta.longitude = journey.longitude ?? null;
        loadedJourneyMeta.coverImagePath = journey.coverImagePath ?? null;

        applyExistingCoverPreview(loadedJourneyMeta.coverImagePath);
        updateLivePreview();
        clearStatusBanner();
        isEditReady = true;
        if (submitBtn) submitBtn.disabled = false;
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        showStatusBanner(
          'error',
          (error && error.message) || 'Unable to load this journey for editing.'
        );
      }
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isSubmitting) return;

      clearStatusBanner();

      if (isEditMode && !isEditReady) {
        showStatusBanner(
          'error',
          'Journey details could not be verified for editing. Please return to My Journeys and try again.'
        );
        return;
      }

      if (!validateForm()) {
        showStatusBanner('error', 'Please review the highlighted fields before continuing.');
        return;
      }

      if (
        !window.PostcardsAPI ||
        typeof window.PostcardsAPI.post !== 'function' ||
        typeof window.PostcardsAPI.put !== 'function'
      ) {
        showStatusBanner(
          'error',
          'API client could not be loaded. Please refresh the page and try again.'
        );
        return;
      }

      const payload = {
        title: titleInput.value.trim(),
        destination: destinationInput.value.trim(),
        country: countryInput.value.trim(),
        state: isEditMode ? loadedJourneyMeta.state : null,
        startDate: startDateInput.value.trim() || null,
        endDate: endDateInput.value.trim() || null,
        description: descriptionInput.value.trim() || null,
      };

      if (isEditMode) {
        payload.latitude = loadedJourneyMeta.latitude;
        payload.longitude = loadedJourneyMeta.longitude;
      }

      isSubmitting = true;
      if (submitBtn) {
        submitBtn.classList.add('is-loading');
        submitBtn.disabled = true;
      }

      try {
        const targetUpdateId = isEditMode ? editJourneyId : savedJourneyId;
        const res = targetUpdateId
          ? await window.PostcardsAPI.put(`/journeys/${encodeURIComponent(targetUpdateId)}`, payload)
          : await window.PostcardsAPI.post('/journeys', payload);

        const savedJourney = res && res.journey ? res.journey : null;
        const resolvedId =
          savedJourney && Number.isInteger(savedJourney.id) ? savedJourney.id : targetUpdateId;

        if (!resolvedId) {
          throw new Error('Server did not return a valid journey identifier.');
        }

        savedJourneyId = resolvedId;

        if (selectedCoverFile) {
          try {
            const coverRes = await uploadCoverForJourney(savedJourneyId, selectedCoverFile);
            hasPartialCoverFailure = false;
            hidePartialActions();
            if (coverRes && coverRes.journey && coverRes.journey.coverImagePath) {
              loadedJourneyMeta.coverImagePath = coverRes.journey.coverImagePath;
            }
          } catch (coverError) {
            hasPartialCoverFailure = true;
            isSubmitting = false;
            if (submitBtn) {
              submitBtn.classList.remove('is-loading');
              submitBtn.disabled = false;
              if (!isEditMode) {
                submitBtn.textContent = 'Update Journey & Retry Cover';
              }
            }

            if (coverError && coverError.status === 401) {
              window.location.href = 'login.html';
              return;
            }

            const detailMsg =
              (coverError && coverError.message) || 'Cover photograph upload failed.';
            showStatusBanner(
              'error',
              `Your journey was saved, but the cover photograph could not be uploaded: ${detailMsg}`
            );
            showPartialActions(savedJourneyId);
            return;
          }
        }

        window.location.href = `album.html?id=${encodeURIComponent(savedJourneyId)}`;
      } catch (error) {
        isSubmitting = false;
        if (submitBtn) {
          submitBtn.classList.remove('is-loading');
          submitBtn.disabled = false;
        }

        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }

        if (error && error.errors && typeof error.errors === 'object') {
          applyServerValidationErrors(error.errors);
        }

        showStatusBanner(
          'error',
          (error && error.message) || 'Unable to save this journey right now. Please try again.'
        );
      }
    });

    if (retryCoverUploadBtn) {
      retryCoverUploadBtn.addEventListener('click', async () => {
        if (isSubmitting || !savedJourneyId) return;

        if (!selectedCoverFile) {
          showStatusBanner(
            'error',
            'Please choose a cover photograph to upload, or continue to your saved journey album.'
          );
          showPartialActions(savedJourneyId);
          return;
        }

        isSubmitting = true;
        retryCoverUploadBtn.classList.add('is-loading');
        retryCoverUploadBtn.disabled = true;
        if (submitBtn) submitBtn.disabled = true;

        try {
          const coverRes = await uploadCoverForJourney(savedJourneyId, selectedCoverFile);
          if (coverRes && coverRes.journey && coverRes.journey.coverImagePath) {
            loadedJourneyMeta.coverImagePath = coverRes.journey.coverImagePath;
          }
          window.location.href = `album.html?id=${encodeURIComponent(savedJourneyId)}`;
        } catch (coverError) {
          isSubmitting = false;
          retryCoverUploadBtn.classList.remove('is-loading');
          retryCoverUploadBtn.disabled = false;
          if (submitBtn) submitBtn.disabled = false;

          if (coverError && coverError.status === 401) {
            window.location.href = 'login.html';
            return;
          }

          const detailMsg =
            (coverError && coverError.message) || 'Cover photograph upload failed.';
          showStatusBanner(
            'error',
            `Your journey is saved, but retrying the cover photograph upload failed: ${detailMsg}`
          );
          showPartialActions(savedJourneyId);
        }
      });
    }

    if (isEditMode) {
      configureEditHeadingAndLinks(editJourneyId || '');
      if (!editJourneyId) {
        loadJourneyForEdit();
      } else if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
        isEditReady = false;
        if (submitBtn) submitBtn.disabled = true;
        window.PostcardsAuth.onAuthenticated(() => {
          loadJourneyForEdit();
        });
      } else {
        loadJourneyForEdit();
      }
    }

    updateLivePreview();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCreateJourneyForm);
  } else {
    initCreateJourneyForm();
  }
})();
