/* ==========================================================================
   Postcards & Pages — Add New Memory Interactions (Frontend Demo Only)
   ========================================================================== */

(function () {
  'use strict';

  const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const ALLOWED_EXT_PATTERN = /\.(jpe?g|png|webp)$/i;
  const MAX_CAPTION_LENGTH = 140;

  const SAMPLE_JOURNEYS = {
    manali: {
      id: 'manali',
      label: 'A Weekend in the Mountains – Manali, Himachal Pradesh',
    },
  };

  function resolveSampleJourney() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('journey') || params.get('id');
    if (id && SAMPLE_JOURNEYS[id]) return SAMPLE_JOURNEYS[id];
    return SAMPLE_JOURNEYS.manali;
  }

  function isValidImageFile(file) {
    if (!file) return false;
    if (file.type && ALLOWED_MIME_TYPES.includes(file.type.toLowerCase())) {
      return true;
    }
    return ALLOWED_EXT_PATTERN.test(file.name || '');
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

    const journey = resolveSampleJourney();
    const albumHref = `album.html?id=${encodeURIComponent(journey.id)}`;

    // Wire sample journey context links
    const journeyLabelEl = document.getElementById('memory-journey-name');
    if (journeyLabelEl) journeyLabelEl.textContent = journey.label;

    document.querySelectorAll('[data-album-link]').forEach((link) => {
      link.href = albumHref;
    });

    const form = document.getElementById('add-memory-form');
    if (!form) return;

    // Upload controls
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

    // Modal summary elements
    const modalSummary = document.getElementById('save-memory-summary');

    /** @type {{ id: number, file: File, objectUrl: string }[]} */
    let selectedPhotos = [];
    let photoIdSeq = 0;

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

    function clearFormBanner() {
      if (!formBanner) return;
      formBanner.textContent = '';
      formBanner.className = 'alert is-hidden';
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
        uploadCountEl.textContent = `${count} ${count === 1 ? 'photograph' : 'photographs'} selected`;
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

      const rejectedNames = [];
      Array.from(fileList).forEach((file) => {
        if (!isValidImageFile(file)) {
          rejectedNames.push(file.name);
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

      if (rejectedNames.length > 0) {
        setUploadError(
          `Unsupported format skipped (${rejectedNames.join(', ')}). Please choose JPG, JPEG, PNG, or WEBP images.`
        );
      } else {
        setUploadError('');
      }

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
      return checked ? checked.value : '';
    }

    function validateDateValue() {
      const val = dateInput.value.trim();
      if (!val) {
        setFieldError(dateInput, 'memory-date-error', 'Please choose the date of this memory.');
        return false;
      }
      const parsed = new Date(`${val}T00:00:00`);
      if (Number.isNaN(parsed.getTime())) {
        setFieldError(dateInput, 'memory-date-error', 'Please enter a valid calendar date.');
        return false;
      }
      const today = new Date();
      today.setHours(23, 59, 59, 999);
      if (parsed > today) {
        setFieldError(
          dateInput,
          'memory-date-error',
          'Memory date cannot be in the future.'
        );
        return false;
      }
      setFieldError(dateInput, 'memory-date-error', '');
      return true;
    }

    function validateForm() {
      let firstInvalid = null;

      const checkRequired = (input, errorId, msg) => {
        const ok = input.value.trim().length > 0;
        setFieldError(input, errorId, ok ? '' : msg);
        if (!ok && !firstInvalid) firstInvalid = input;
        return ok;
      };

      const titleOk = checkRequired(
        titleInput,
        'memory-title-error',
        'Please enter a title for this memory.'
      );
      const dateOk = validateDateValue();
      if (!dateOk && !firstInvalid) firstInvalid = dateInput;

      const locationOk = checkRequired(
        locationInput,
        'memory-location-error',
        'Please enter where this moment took place.'
      );
      const captionOk = checkRequired(
        captionInput,
        'memory-caption-error',
        'Please add a short caption describing the moment.'
      );

      if (firstInvalid) firstInvalid.focus();
      return titleOk && dateOk && locationOk && captionOk;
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

    [titleInput, locationInput, captionInput, storyInput].forEach((input) => {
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
        const current = tagsInput.value
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        if (!current.some((t) => t.toLowerCase() === keyword.toLowerCase())) {
          current.push(keyword);
          tagsInput.value = current.join(', ');
        }
        tagsInput.focus();
      });
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      clearFormBanner();

      if (!validateForm()) {
        showFormBanner('error', 'Please fill in the highlighted fields before continuing.');
        return;
      }

      const mood = getSelectedMood() || 'Not specified';
      const isFav = Boolean(favouriteInput && favouriteInput.checked);
      const photoText = `${selectedPhotos.length} ${
        selectedPhotos.length === 1 ? 'photograph' : 'photographs'
      }`;

      if (modalSummary) {
        modalSummary.textContent =
          `Preview ready for "${titleInput.value.trim()}" (${locationInput.value.trim()}, ${dateInput.value}) ` +
          `with ${photoText}, mood: ${mood}${isFav ? ', marked as a favourite' : ''}.`;
      }

      const modalEl = document.getElementById('save-memory-modal');
      if (window.PostcardsUI && typeof window.PostcardsUI.openModal === 'function') {
        window.PostcardsUI.openModal(modalEl);
      } else if (modalEl) {
        modalEl.classList.add('is-open');
        modalEl.setAttribute('aria-hidden', 'false');
      }
    });

    updateCaptionCounter();
    renderPhotoPreviews();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAddMemoryPage);
  } else {
    initAddMemoryPage();
  }
})();
