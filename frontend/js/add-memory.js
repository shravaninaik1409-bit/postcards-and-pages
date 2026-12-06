/* ==========================================================================
   Postcards & Pages — Add Memory Frontend Integration (MySQL + Express API)
   ========================================================================== */

(function () {
  'use strict';

  const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const ALLOWED_EXT_PATTERN = /\.(jpe?g|png|webp|gif)$/i;
  const MAX_CAPTION_LENGTH = 140;
  const MAX_TITLE_LENGTH = 150;
  const MAX_LOCATION_LENGTH = 180;
  const MAX_FILE_SIZE_BYTES = 8 * 1024 * 1024;
  const MAX_PHOTOS_PER_MEMORY = 10;

  function parsePositiveIntId(rawId) {
    if (typeof rawId !== 'string' || !/^[1-9]\d*$/.test(rawId.trim())) {
      return null;
    }
    const num = Number(rawId.trim());
    if (!Number.isSafeInteger(num) || num <= 0 || num > 4294967295) {
      return null;
    }
    return num;
  }

  function isValidImageFile(file) {
    if (!file) return false;
    if (file.type && ALLOWED_MIME_TYPES.includes(file.type.toLowerCase())) {
      return true;
    }
    return !file.type && ALLOWED_EXT_PATTERN.test(file.name || '');
  }

  function getTodayLocalIsoDate() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function formatJourneyBadgeLabel(journey) {
    const locationParts = [];
    [journey.destination, journey.state, journey.country].forEach((raw) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      if (!locationParts.some((p) => p.toLowerCase() === clean.toLowerCase())) {
        locationParts.push(clean);
      }
    });
    const locStr = locationParts.join(', ');
    return locStr ? `${journey.title} – ${locStr}` : journey.title;
  }

  function parseTagsField(rawValue) {
    return String(rawValue || '')
      .split(',')
      .map((t) => t.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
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

  function initAddMemoryPage() {
    initSidebarDrawerSync();

    const params = new URLSearchParams(window.location.search);
    const isEditMode = (params.get('mode') || '').trim().toLowerCase() === 'edit';
    const rawJourneyParam = params.get('journey');
    const rawEditMemoryParam = params.get('id');
    const journeyId = isEditMode ? null : parsePositiveIntId(rawJourneyParam || '');
    const editMemoryId = isEditMode ? parsePositiveIntId(rawEditMemoryParam || '') : null;

    // Page-level containers
    const loadingState = document.getElementById('add-memory-loading-state');
    const errorState = document.getElementById('add-memory-error-state');
    const errorTitleEl = document.getElementById('add-memory-error-title');
    const errorMessageEl = document.getElementById('add-memory-error-message');
    const retryLoadBtn = document.getElementById('add-memory-retry-btn');
    const contentWrap = document.getElementById('add-memory-content');
    const headerPillEl = document.getElementById('memory-header-pill');
    const pageTitleEl = document.getElementById('add-memory-page-title');
    const pageSubtitleEl = document.getElementById('add-memory-page-subtitle');
    const breadcrumbCurrentEl = document.getElementById('breadcrumb-current');
    const journeyPrefixEl = document.getElementById('memory-journey-prefix');
    const journeyLabelEl = document.getElementById('memory-journey-name');
    const breadcrumbAlbumLink = document.getElementById('breadcrumb-album-link');
    const cancelLink = document.getElementById('cancel-memory-link');

    const form = document.getElementById('add-memory-form');
    if (!form) return;

    // Upload & existing photo controls
    const existingPhotosSection = document.getElementById('existing-photos-section');
    const existingPhotosCountEl = document.getElementById('existing-photos-count');
    const existingPhotosErrorEl = document.getElementById('existing-photos-error');
    const existingPhotosGrid = document.getElementById('existing-photos-grid');
    const existingPhotosEmptyNote = document.getElementById('existing-photos-empty-note');
    const fileInput = document.getElementById('memory-photos-input');
    const choosePhotosBtn = document.getElementById('choose-photos-btn');
    const addMoreBtn = document.getElementById('add-more-photos-btn');
    const uploadEmptyState = document.getElementById('upload-empty-state');
    const uploadToolbar = document.getElementById('upload-toolbar');
    const uploadCountEl = document.getElementById('upload-count');
    const previewsGrid = document.getElementById('photo-previews-grid');
    const uploadErrorEl = document.getElementById('upload-error');

    // Detail inputs
    const titleInput = document.getElementById('memory-title');
    const dateInput = document.getElementById('memory-date');
    const locationInput = document.getElementById('memory-location');
    const captionInput = document.getElementById('memory-caption');
    const captionCounter = document.getElementById('caption-char-count');
    const storyInput = document.getElementById('memory-story');
    const favouriteInput = document.getElementById('memory-favourite');
    const tagsInput = document.getElementById('memory-tags');
    const formBanner = document.getElementById('memory-form-banner');
    const partialActions = document.getElementById('memory-partial-actions');
    const retryPhotosBtn = document.getElementById('retry-photos-upload-btn');
    const continueToAlbumLink = document.getElementById('continue-to-album-link');
    const submitBtn = document.getElementById('save-memory-btn');

    /** @type {{ id: number, file: File, objectUrl: string }[]} */
    let selectedPhotos = [];
    let existingPhotos = [];
    let photoIdSeq = 0;
    let verifiedJourney = null;
    let savedMemoryId = isEditMode && editMemoryId ? editMemoryId : null;
    let hasPartialPhotoFailure = false;
    let isSubmitting = false;

    function showSection(target) {
      if (loadingState) loadingState.classList.toggle('is-hidden', target !== 'loading');
      if (errorState) errorState.classList.toggle('is-hidden', target !== 'error');
      if (contentWrap) contentWrap.classList.toggle('is-hidden', target !== 'content');
    }

    function showPageError(title, message, allowRetry) {
      if (errorTitleEl) errorTitleEl.textContent = title || 'Unable to Open Memory Editor';
      if (errorMessageEl) {
        errorMessageEl.textContent =
          message || 'Please open a valid journey before adding a memory.';
      }
      if (retryLoadBtn) retryLoadBtn.classList.toggle('is-hidden', !allowRetry);
      showSection('error');
    }

    function revokeObjectUrl(url) {
      if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }

    function revokeAllObjectUrls() {
      selectedPhotos.forEach((item) => revokeObjectUrl(item.objectUrl));
      selectedPhotos = [];
    }

    window.addEventListener('beforeunload', revokeAllObjectUrls);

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

    function setUploadError(message) {
      if (!uploadErrorEl) return;
      uploadErrorEl.textContent = message || '';
      uploadErrorEl.classList.toggle('is-hidden', !message);
    }

    function hidePartialActions() {
      if (partialActions) partialActions.classList.add('is-hidden');
    }

    function showPartialActions() {
      if (continueToAlbumLink) {
        if (isEditMode && savedMemoryId) {
          continueToAlbumLink.href = `memory.html?id=${encodeURIComponent(savedMemoryId)}`;
          continueToAlbumLink.textContent = 'View Updated Memory';
        } else if (verifiedJourney) {
          continueToAlbumLink.href = `album.html?id=${encodeURIComponent(verifiedJourney.id)}`;
          continueToAlbumLink.textContent = 'Return to Journey Album';
        }
      }
      if (partialActions) partialActions.classList.remove('is-hidden');
    }

    function setExistingPhotosError(message) {
      if (!existingPhotosErrorEl) return;
      existingPhotosErrorEl.textContent = message || '';
      existingPhotosErrorEl.classList.toggle('is-hidden', !message);
    }

    function getRemainingPhotoCapacity() {
      const used = existingPhotos.length + selectedPhotos.length;
      return Math.max(0, MAX_PHOTOS_PER_MEMORY - used);
    }

    async function handleDeleteExistingPhoto(photo, removeBtn) {
      if (!isEditMode || !editMemoryId || !photo || !photo.id) return;
      setExistingPhotosError('');

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.del !== 'function') {
        setExistingPhotosError('API client could not be loaded. Please refresh and try again.');
        return;
      }

      if (removeBtn) {
        removeBtn.disabled = true;
        removeBtn.textContent = 'Removing...';
      }

      try {
        const res = await window.PostcardsAPI.del(
          `/memories/${encodeURIComponent(editMemoryId)}/photos/${encodeURIComponent(photo.id)}`
        );
        existingPhotos = res && Array.isArray(res.photos)
          ? res.photos
          : existingPhotos.filter((p) => p.id !== photo.id);
        renderExistingPhotos();
        renderPhotoPreviews();
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        setExistingPhotosError(
          (error && error.message) || 'Unable to remove this photograph right now.'
        );
        if (removeBtn) {
          removeBtn.disabled = false;
          removeBtn.textContent = 'Remove Photo';
        }
      }
    }

    function renderExistingPhotos() {
      if (!existingPhotosSection || !existingPhotosGrid) return;
      if (!isEditMode) {
        existingPhotosSection.classList.add('is-hidden');
        return;
      }

      existingPhotosSection.classList.remove('is-hidden');
      existingPhotosGrid.innerHTML = '';

      const count = existingPhotos.length;
      if (existingPhotosCountEl) {
        existingPhotosCountEl.textContent = `Saved Photographs (${count} / ${MAX_PHOTOS_PER_MEMORY})`;
      }

      if (count === 0) {
        existingPhotosGrid.classList.add('is-hidden');
        if (existingPhotosEmptyNote) existingPhotosEmptyNote.classList.remove('is-hidden');
        return;
      }

      existingPhotosGrid.classList.remove('is-hidden');
      if (existingPhotosEmptyNote) existingPhotosEmptyNote.classList.add('is-hidden');

      const fragment = document.createDocumentFragment();
      existingPhotos.forEach((photo, idx) => {
        const figure = document.createElement('figure');
        figure.className = 'photo-frame preview-thumb-card';

        const media = document.createElement('div');
        media.className = 'photo-frame-media';

        const resolvedUrl =
          window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
            ? window.PostcardsAPI.resolveMediaUrl(photo.filePath)
            : '';

        if (resolvedUrl) {
          const img = document.createElement('img');
          img.src = resolvedUrl;
          img.alt = photo.originalName || `Saved photograph ${idx + 1}`;
          img.loading = 'lazy';
          img.onerror = () => {
            img.onerror = null;
            img.removeAttribute('src');
          };
          media.appendChild(img);
        }

        const footer = document.createElement('figcaption');
        footer.className = 'preview-thumb-footer';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'preview-thumb-name';
        const displayLabel = photo.originalName || `Saved Photo ${idx + 1}`;
        nameSpan.title = displayLabel;
        nameSpan.textContent = idx === 0 ? `${displayLabel} (Primary)` : displayLabel;

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'preview-remove-btn';
        removeBtn.setAttribute('aria-label', `Remove saved photograph ${displayLabel}`);
        removeBtn.textContent = 'Remove Photo';
        removeBtn.addEventListener('click', () => handleDeleteExistingPhoto(photo, removeBtn));

        footer.append(nameSpan, removeBtn);
        figure.append(media, footer);
        fragment.appendChild(figure);
      });

      existingPhotosGrid.appendChild(fragment);
    }

    function clearFormBanner() {
      if (!formBanner) return;
      formBanner.textContent = '';
      formBanner.className = 'alert is-hidden';
      if (!hasPartialPhotoFailure) {
        hidePartialActions();
      }
    }

    function showFormBanner(type, message) {
      if (!formBanner) return;
      formBanner.textContent = message;
      formBanner.className = `alert alert--${type}`;
    }

    function renderPhotoPreviews() {
      if (!previewsGrid) return;
      previewsGrid.innerHTML = '';

      const count = selectedPhotos.length;
      if (count === 0) {
        if (uploadEmptyState) uploadEmptyState.classList.remove('is-hidden');
        if (uploadToolbar) uploadToolbar.classList.add('is-hidden');
        previewsGrid.classList.add('is-hidden');
        return;
      }

      if (uploadEmptyState) uploadEmptyState.classList.add('is-hidden');
      if (uploadToolbar) uploadToolbar.classList.remove('is-hidden');
      previewsGrid.classList.remove('is-hidden');

      if (uploadCountEl) {
        if (isEditMode) {
          const remaining = getRemainingPhotoCapacity();
          uploadCountEl.textContent = `${count} new ${
            count === 1 ? 'photograph' : 'photographs'
          } queued (${remaining} slots remaining)`;
        } else {
          uploadCountEl.textContent = `${count} ${
            count === 1 ? 'photograph' : 'photographs'
          } selected (max ${MAX_PHOTOS_PER_MEMORY})`;
        }
      }

      const fragment = document.createDocumentFragment();
      selectedPhotos.forEach((item) => {
        const figure = document.createElement('figure');
        figure.className = 'photo-frame preview-thumb-card';

        const media = document.createElement('div');
        media.className = 'photo-frame-media';

        const img = document.createElement('img');
        img.src = item.objectUrl;
        img.alt = `Selected memory preview: ${item.file.name}`;
        media.appendChild(img);

        const footer = document.createElement('figcaption');
        footer.className = 'preview-thumb-footer';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'preview-thumb-name';
        nameSpan.title = item.file.name;
        nameSpan.textContent = item.file.name;

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'preview-remove-btn';
        removeBtn.setAttribute('aria-label', `Remove ${item.file.name}`);
        removeBtn.textContent = 'Remove';
        removeBtn.addEventListener('click', () => removePhotoById(item.id));

        footer.append(nameSpan, removeBtn);
        figure.append(media, footer);
        fragment.appendChild(figure);
      });

      previewsGrid.appendChild(fragment);
    }

    function removePhotoById(id) {
      const idx = selectedPhotos.findIndex((item) => item.id === id);
      if (idx === -1) return;
      revokeObjectUrl(selectedPhotos[idx].objectUrl);
      selectedPhotos.splice(idx, 1);
      setUploadError('');
      renderPhotoPreviews();
    }

    function handleIncomingFiles(fileList) {
      if (!fileList || fileList.length === 0) return;

      const rejectedType = [];
      const rejectedSize = [];
      let skippedOverCap = 0;

      Array.from(fileList).forEach((file) => {
        if (!isValidImageFile(file)) {
          rejectedType.push(file.name);
          return;
        }
        if (file.size > MAX_FILE_SIZE_BYTES) {
          rejectedSize.push(file.name);
          return;
        }
        if (getRemainingPhotoCapacity() <= 0) {
          skippedOverCap += 1;
          return;
        }

        const objectUrl =
          typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(file)
            : '';
        selectedPhotos.push({
          id: ++photoIdSeq,
          file,
          objectUrl,
        });
      });

      const messages = [];
      if (rejectedType.length > 0) {
        messages.push(
          `Unsupported format skipped (${rejectedType.join(', ')}). Only JPG, PNG, WebP, and GIF images are allowed.`
        );
      }
      if (rejectedSize.length > 0) {
        messages.push(
          `Files exceeding 8 MB were skipped (${rejectedSize.join(', ')}).`
        );
      }
      if (skippedOverCap > 0) {
        messages.push(
          isEditMode && existingPhotos.length > 0
            ? `This memory already has ${existingPhotos.length} saved photographs; you can store at most ${MAX_PHOTOS_PER_MEMORY} total.`
            : `You can select at most ${MAX_PHOTOS_PER_MEMORY} photographs per memory.`
        );
      }

      setUploadError(messages.join(' '));
      if (fileInput) fileInput.value = '';
      renderPhotoPreviews();
    }

    function updateCaptionCounter() {
      if (!captionInput || !captionCounter) return;
      const len = captionInput.value.length;
      captionCounter.textContent = `${len} / ${MAX_CAPTION_LENGTH}`;
      captionCounter.classList.toggle('is-near-limit', len >= MAX_CAPTION_LENGTH - 20);
    }

    function getSelectedMood() {
      const checked = form.querySelector('input[name="mood"]:checked');
      return checked ? checked.value : null;
    }

    function validateDateValue() {
      const val = dateInput.value.trim();
      if (!val) {
        setFieldError(dateInput, 'memory-date-error', 'Please choose the date of this memory.');
        return false;
      }

      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
      if (!match) {
        setFieldError(dateInput, 'memory-date-error', 'Please enter a valid calendar date.');
        return false;
      }

      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const utcCheck = new Date(Date.UTC(year, month - 1, day));
      if (
        utcCheck.getUTCFullYear() !== year ||
        utcCheck.getUTCMonth() !== month - 1 ||
        utcCheck.getUTCDate() !== day
      ) {
        setFieldError(dateInput, 'memory-date-error', 'Please enter a valid calendar date.');
        return false;
      }

      if (val > getTodayLocalIsoDate()) {
        setFieldError(dateInput, 'memory-date-error', 'Memory date cannot be in the future.');
        return false;
      }

      setFieldError(dateInput, 'memory-date-error', '');
      return true;
    }

    function validateForm() {
      let firstInvalid = null;

      const checkText = (input, errorId, emptyMsg, maxLen, maxMsg) => {
        const val = input.value.trim();
        let msg = '';
        if (!val) {
          msg = emptyMsg;
        } else if (maxLen && val.length > maxLen) {
          msg = maxMsg;
        }
        setFieldError(input, errorId, msg);
        if (msg && !firstInvalid) firstInvalid = input;
        return !msg;
      };

      const titleOk = checkText(
        titleInput,
        'memory-title-error',
        'Please enter a title for this memory.',
        MAX_TITLE_LENGTH,
        `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`
      );
      const dateOk = validateDateValue();
      if (!dateOk && !firstInvalid) firstInvalid = dateInput;

      const locationOk = checkText(
        locationInput,
        'memory-location-error',
        'Please enter where this moment took place.',
        MAX_LOCATION_LENGTH,
        `Location must be ${MAX_LOCATION_LENGTH} characters or fewer.`
      );
      const captionOk = checkText(
        captionInput,
        'memory-caption-error',
        'Please add a short caption describing the moment.',
        MAX_CAPTION_LENGTH,
        `Short caption must be ${MAX_CAPTION_LENGTH} characters or fewer.`
      );

      if (firstInvalid) firstInvalid.focus();
      return titleOk && dateOk && locationOk && captionOk;
    }

    function applyServerValidationErrors(errors) {
      const map = {
        title: { input: titleInput, errorId: 'memory-title-error' },
        memoryDate: { input: dateInput, errorId: 'memory-date-error' },
        locationName: { input: locationInput, errorId: 'memory-location-error' },
        shortCaption: { input: captionInput, errorId: 'memory-caption-error' },
      };

      let firstInvalid = null;
      Object.keys(map).forEach((key) => {
        if (typeof errors[key] === 'string' && errors[key].trim()) {
          setFieldError(map[key].input, map[key].errorId, errors[key]);
          if (!firstInvalid && map[key].input) firstInvalid = map[key].input;
        }
      });

      if (firstInvalid) firstInvalid.focus();
    }

    async function uploadSelectedPhotos(memoryId) {
      const formData = new FormData();
      selectedPhotos.forEach((item) => {
        formData.append('photos', item.file);
      });
      return window.PostcardsAPI.post(`/memories/${encodeURIComponent(memoryId)}/photos`, formData);
    }

    function configureEditUI(memory) {
      if (headerPillEl) headerPillEl.textContent = 'Edit Scrapbook Entry';
      if (pageTitleEl) pageTitleEl.textContent = 'Edit Memory';
      if (pageSubtitleEl) {
        pageSubtitleEl.textContent = 'Refine the story, details, tags, or photographs for this moment.';
      }
      if (breadcrumbCurrentEl) breadcrumbCurrentEl.textContent = 'Edit Memory';
      if (journeyPrefixEl) journeyPrefixEl.textContent = 'Editing memory in:';
      if (submitBtn) submitBtn.textContent = 'Save Changes';

      if (cancelLink) {
        cancelLink.href = `memory.html?id=${encodeURIComponent(memory.id)}`;
      }

      if (titleInput) titleInput.value = memory.title || '';
      if (dateInput) dateInput.value = memory.memoryDate || '';
      if (locationInput) locationInput.value = memory.locationName || '';
      if (captionInput) captionInput.value = memory.shortCaption || '';
      if (storyInput) storyInput.value = memory.story || '';
      if (favouriteInput) favouriteInput.checked = Boolean(memory.isFavourite);
      if (tagsInput) {
        tagsInput.value = Array.isArray(memory.tags) ? memory.tags.join(', ') : '';
      }

      const targetMood = String(memory.mood || '').trim().toLowerCase();
      form.querySelectorAll('input[name="mood"]').forEach((radio) => {
        radio.checked = Boolean(targetMood) && radio.value.toLowerCase() === targetMood;
      });

      existingPhotos = Array.isArray(memory.photos) ? memory.photos.slice() : [];
      renderExistingPhotos();
      updateCaptionCounter();
      renderPhotoPreviews();
    }

    async function loadEditMemory() {
      if (!editMemoryId) {
        document.title = 'Memory Not Found — Postcards & Pages';
        showPageError(
          'Invalid Memory ID',
          'A valid numeric memory ID is required to edit a memory.',
          false
        );
        return;
      }

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        showPageError(
          'Unable to Open Memory Editor',
          'API client could not be loaded. Please refresh the page and try again.',
          false
        );
        return;
      }

      showSection('loading');

      try {
        const res = await window.PostcardsAPI.get(`/memories/${encodeURIComponent(editMemoryId)}`);
        const memory = res && res.memory ? res.memory : null;
        if (!memory) {
          document.title = 'Memory Not Found — Postcards & Pages';
          showPageError(
            'Memory Not Found',
            'This memory does not exist or is not accessible from your account.',
            false
          );
          return;
        }

        const parentJourney = memory.journey || {
          id: memory.journeyId,
          title: memory.journeyTitle || 'Journey Album',
        };
        verifiedJourney = parentJourney;
        savedMemoryId = memory.id;

        const albumHref = `album.html?id=${encodeURIComponent(parentJourney.id)}`;
        if (journeyLabelEl) {
          journeyLabelEl.textContent = formatJourneyBadgeLabel(parentJourney);
        }
        if (breadcrumbAlbumLink) {
          breadcrumbAlbumLink.textContent = parentJourney.title || 'Journey Album';
        }
        document.querySelectorAll('[data-album-link]').forEach((link) => {
          link.href = albumHref;
        });

        configureEditUI(memory);
        document.title = `Edit Memory – ${memory.title} — Postcards & Pages`;
        showSection('content');

        if (window.PostcardsUI && typeof window.PostcardsUI.refreshReveal === 'function') {
          window.PostcardsUI.refreshReveal();
        }
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        if (error && (error.status === 404 || error.status === 400)) {
          document.title = 'Memory Not Found — Postcards & Pages';
          showPageError(
            'Memory Not Found',
            'This memory does not exist or is not accessible from your account.',
            false
          );
          return;
        }
        showPageError(
          'Unable to Load Memory',
          (error && error.message) || 'Unable to load this memory for editing. Please try again.',
          true
        );
      }
    }

    async function verifyAndLoadJourney() {
      if (isEditMode) {
        return loadEditMemory();
      }

      if (!journeyId) {
        document.title = 'Journey Not Selected — Postcards & Pages';
        showPageError(
          'No Journey Selected',
          'A valid journey ID is required to add a memory. Open a journey from My Journeys and click Add New Memory.',
          false
        );
        return;
      }

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        showPageError(
          'Unable to Open Memory Editor',
          'API client could not be loaded. Please refresh the page and try again.',
          false
        );
        return;
      }

      showSection('loading');

      try {
        const res = await window.PostcardsAPI.get(`/journeys/${encodeURIComponent(journeyId)}`);
        const journey = res && res.journey ? res.journey : null;
        if (!journey) {
          document.title = 'Journey Not Found — Postcards & Pages';
          showPageError(
            'Journey Not Found',
            'This journey does not exist or is not accessible from your account.',
            false
          );
          return;
        }

        verifiedJourney = journey;
        const albumHref = `album.html?id=${encodeURIComponent(journey.id)}`;

        if (journeyLabelEl) {
          journeyLabelEl.textContent = formatJourneyBadgeLabel(journey);
        }
        if (breadcrumbAlbumLink) {
          breadcrumbAlbumLink.textContent = journey.title;
        }
        document.querySelectorAll('[data-album-link]').forEach((link) => {
          link.href = albumHref;
        });

        document.title = `Add Memory – ${journey.title} — Postcards & Pages`;
        showSection('content');

        if (window.PostcardsUI && typeof window.PostcardsUI.refreshReveal === 'function') {
          window.PostcardsUI.refreshReveal();
        }
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        if (error && (error.status === 404 || error.status === 400)) {
          document.title = 'Journey Not Found — Postcards & Pages';
          showPageError(
            'Journey Not Found',
            'This journey does not exist or is not accessible from your account.',
            false
          );
          return;
        }
        showPageError(
          'Unable to Load Journey',
          (error && error.message) || 'Unable to verify this journey right now. Please try again.',
          true
        );
      }
    }

    // Event wiring
    if (choosePhotosBtn && fileInput) {
      choosePhotosBtn.addEventListener('click', () => fileInput.click());
    }

    if (addMoreBtn && fileInput) {
      addMoreBtn.addEventListener('click', () => fileInput.click());
    }

    if (fileInput) {
      fileInput.addEventListener('change', (event) => {
        handleIncomingFiles(event.target.files);
      });
    }

    if (retryLoadBtn) {
      retryLoadBtn.addEventListener('click', () => {
        verifyAndLoadJourney();
      });
    }

    [titleInput, locationInput, captionInput, storyInput, tagsInput].forEach((input) => {
      if (!input) return;
      input.addEventListener('input', () => {
        clearFormBanner();
        if (input === titleInput && input.value.trim()) {
          setFieldError(input, 'memory-title-error', '');
        }
        if (input === locationInput && input.value.trim()) {
          setFieldError(input, 'memory-location-error', '');
        }
        if (input === captionInput) {
          updateCaptionCounter();
          if (input.value.trim()) setFieldError(input, 'memory-caption-error', '');
        }
      });
    });

    if (dateInput) {
      dateInput.addEventListener('change', () => {
        clearFormBanner();
        validateDateValue();
      });
    }

    // Tag suggestion chips append keyword if not already present
    document.querySelectorAll('[data-tag-suggestion]').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (!tagsInput) return;
        const keyword = chip.getAttribute('data-tag-suggestion');
        const current = parseTagsField(tagsInput.value);
        if (!current.some((t) => t.toLowerCase() === keyword.toLowerCase())) {
          current.push(keyword);
          tagsInput.value = current.join(', ');
        }
        tagsInput.focus();
      });
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isSubmitting || !verifiedJourney) return;

      clearFormBanner();
      setUploadError('');

      if (!validateForm()) {
        showFormBanner('error', 'Please fill in the highlighted fields before continuing.');
        return;
      }

      if (
        !window.PostcardsAPI ||
        typeof window.PostcardsAPI.post !== 'function' ||
        typeof window.PostcardsAPI.put !== 'function'
      ) {
        showFormBanner('error', 'API client could not be loaded. Please refresh and try again.');
        return;
      }

      const payload = {
        title: titleInput.value.trim(),
        memoryDate: dateInput.value.trim(),
        locationName: locationInput.value.trim(),
        mood: getSelectedMood(),
        shortCaption: captionInput.value.trim(),
        story: storyInput && storyInput.value.trim() ? storyInput.value.trim() : null,
        tags: tagsInput ? parseTagsField(tagsInput.value) : [],
        isFavourite: Boolean(favouriteInput && favouriteInput.checked),
      };

      isSubmitting = true;
      if (submitBtn) {
        submitBtn.classList.add('is-loading');
        submitBtn.disabled = true;
      }

      try {
        if (!isEditMode && !savedMemoryId) {
          const createRes = await window.PostcardsAPI.post(
            `/journeys/${encodeURIComponent(verifiedJourney.id)}/memories`,
            payload
          );
          const created = createRes && createRes.memory ? createRes.memory : null;
          if (!created || !Number.isInteger(created.id)) {
            throw new Error('Server did not return a valid memory identifier.');
          }
          savedMemoryId = created.id;
        } else {
          // Edit mode or partial recovery re-submit: update existing memory without duplicating
          await window.PostcardsAPI.put(
            `/memories/${encodeURIComponent(savedMemoryId)}`,
            payload
          );
        }

        if (selectedPhotos.length > 0) {
          try {
            await uploadSelectedPhotos(savedMemoryId);
            hasPartialPhotoFailure = false;
            hidePartialActions();
          } catch (uploadErr) {
            hasPartialPhotoFailure = true;
            isSubmitting = false;
            if (submitBtn) {
              submitBtn.classList.remove('is-loading');
              submitBtn.disabled = false;
              submitBtn.textContent = isEditMode
                ? 'Save Changes & Retry Photos'
                : 'Update Memory & Retry Photos';
            }

            if (uploadErr && uploadErr.status === 401) {
              window.location.href = 'login.html';
              return;
            }

            const detail =
              (uploadErr && uploadErr.message) || 'Uploading memory photographs failed.';
            showFormBanner(
              'error',
              isEditMode
                ? `Your memory changes were saved, but uploading the new photographs failed: ${detail}`
                : `Your memory was saved, but the photographs could not be uploaded: ${detail}`
            );
            showPartialActions();
            return;
          }
        }

        window.location.href = isEditMode
          ? `memory.html?id=${encodeURIComponent(savedMemoryId)}`
          : `album.html?id=${encodeURIComponent(verifiedJourney.id)}`;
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

        let bannerMessage =
          (error && error.message) || 'Unable to save this memory right now. Please try again.';
        if (error && error.errors && typeof error.errors === 'object') {
          applyServerValidationErrors(error.errors);
          const unmappedMsg = Object.entries(error.errors).find(
            ([k, v]) =>
              !['title', 'memoryDate', 'locationName', 'shortCaption'].includes(k) &&
              typeof v === 'string' &&
              v.trim()
          );
          if (unmappedMsg) bannerMessage = unmappedMsg[1];
        }

        showFormBanner('error', bannerMessage);
      }
    });

    if (retryPhotosBtn) {
      retryPhotosBtn.addEventListener('click', async () => {
        if (isSubmitting || !savedMemoryId || !verifiedJourney) return;

        if (selectedPhotos.length === 0) {
          window.location.href = isEditMode
            ? `memory.html?id=${encodeURIComponent(savedMemoryId)}`
            : `album.html?id=${encodeURIComponent(verifiedJourney.id)}`;
          return;
        }

        isSubmitting = true;
        retryPhotosBtn.classList.add('is-loading');
        retryPhotosBtn.disabled = true;
        if (submitBtn) submitBtn.disabled = true;

        try {
          await uploadSelectedPhotos(savedMemoryId);
          hasPartialPhotoFailure = false;
          hidePartialActions();
          window.location.href = isEditMode
            ? `memory.html?id=${encodeURIComponent(savedMemoryId)}`
            : `album.html?id=${encodeURIComponent(verifiedJourney.id)}`;
        } catch (uploadErr) {
          isSubmitting = false;
          retryPhotosBtn.classList.remove('is-loading');
          retryPhotosBtn.disabled = false;
          if (submitBtn) submitBtn.disabled = false;

          if (uploadErr && uploadErr.status === 401) {
            window.location.href = 'login.html';
            return;
          }

          const detail =
            (uploadErr && uploadErr.message) || 'Uploading memory photographs failed.';
          showFormBanner(
            'error',
            `Your memory is saved, but retrying the photograph upload failed: ${detail}`
          );
          showPartialActions();
        }
      });
    }

    updateCaptionCounter();
    renderPhotoPreviews();

    if ((isEditMode && !editMemoryId) || (!isEditMode && !journeyId)) {
      verifyAndLoadJourney();
    } else if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
      showSection('loading');
      window.PostcardsAuth.onAuthenticated(() => {
        verifyAndLoadJourney();
      });
    } else {
      verifyAndLoadJourney();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAddMemoryPage);
  } else {
    initAddMemoryPage();
  }
})();
