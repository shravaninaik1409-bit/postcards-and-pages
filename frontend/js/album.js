/* ==========================================================================
   Postcards & Pages — Individual Journey Album Integration (MySQL + Express API)
   ========================================================================== */

(function () {
  'use strict';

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

  function formatLocationLabel(journey) {
    const parts = [];
    [journey.destination, journey.state, journey.country].forEach((rawPart) => {
      const clean = String(rawPart || '').trim();
      if (!clean) return;
      const exists = parts.some((p) => p.toLowerCase() === clean.toLowerCase());
      if (!exists) parts.push(clean);
    });
    return parts.join(', ');
  }

  function formatCalendarDate(isoDate) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
    if (!match) return '';
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  function formatDateRange(startDate, endDate) {
    const startText = formatCalendarDate(startDate);
    const endText = formatCalendarDate(endDate);
    if (startText && endText) {
      return startText === endText ? startText : `${startText} – ${endText}`;
    }
    if (startText) return `From ${startText}`;
    if (endText) return `Until ${endText}`;
    return 'Dates not set';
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

  function createMemoryPhotoPlaceholder(titleText) {
    const box = document.createElement('div');
    box.className = 'memory-photo-placeholder';

    const label = document.createElement('span');
    label.className = 'memory-photo-placeholder-title';
    label.textContent = titleText || 'Journal Entry';

    const hint = document.createElement('span');
    hint.textContent = 'No photograph added yet';

    box.append(label, hint);
    return box;
  }

  function buildMemoryCard(memory) {
    const figure = document.createElement('figure');
    figure.className = 'photo-frame photo-frame--polaroid memory-card';

    const mediaWrap = document.createElement('div');
    mediaWrap.className = 'photo-frame-media';

    const resolvedImg =
      window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
        ? window.PostcardsAPI.resolveMediaUrl(memory.primaryPhotoPath || memory.image)
        : '';

    const photoLink = document.createElement('a');
    photoLink.className = 'memory-photo-link';
    photoLink.href = `memory.html?id=${encodeURIComponent(memory.id)}`;
    photoLink.setAttribute('aria-label', `View memory: ${memory.title || memory.shortCaption}`);

    if (resolvedImg) {
      const img = document.createElement('img');
      img.src = resolvedImg;
      img.alt = memory.title || memory.shortCaption || 'Memory photograph';
      img.loading = 'lazy';
      img.onerror = () => {
        img.onerror = null;
        photoLink.innerHTML = '';
        photoLink.appendChild(createMemoryPhotoPlaceholder(memory.title));
      };
      photoLink.appendChild(img);
    } else {
      photoLink.appendChild(createMemoryPhotoPlaceholder(memory.title));
    }

    mediaWrap.appendChild(photoLink);

    const cardTitle = document.createElement('h3');
    cardTitle.className = 'memory-card-title';
    cardTitle.textContent = memory.title || 'Untitled Memory';

    const caption = document.createElement('figcaption');
    caption.className = 'photo-frame-caption';
    caption.textContent = memory.shortCaption || '';

    const meta = document.createElement('div');
    meta.className = 'photo-frame-meta';

    const locSpan = document.createElement('span');
    locSpan.textContent = memory.locationName || '';

    const dateSpan = document.createElement('span');
    dateSpan.textContent = formatCalendarDate(memory.memoryDate) || '';

    meta.append(locSpan, dateSpan);

    const footer = document.createElement('div');
    footer.className = 'memory-card-footer';

    const leftBadges = document.createElement('div');
    leftBadges.style.display = 'flex';
    leftBadges.style.alignItems = 'center';
    leftBadges.style.gap = 'var(--space-2)';
    leftBadges.style.flexWrap = 'wrap';

    if (memory.mood) {
      const moodBadge = document.createElement('span');
      moodBadge.className = 'badge badge--mood';
      moodBadge.textContent = memory.mood;
      leftBadges.appendChild(moodBadge);
    }

    const photoCount = Number(memory.photoCount || 0);
    if (photoCount > 0) {
      const countSpan = document.createElement('span');
      countSpan.className = 'memory-photo-count';
      countSpan.textContent = `${photoCount} ${photoCount === 1 ? 'photo' : 'photos'}`;
      leftBadges.appendChild(countSpan);
    }

    const viewLink = document.createElement('a');
    viewLink.className = 'memory-view-link';
    viewLink.href = `memory.html?id=${encodeURIComponent(memory.id)}`;
    viewLink.textContent = 'View Memory';

    footer.append(leftBadges, viewLink);
    figure.append(mediaWrap, cardTitle, caption, meta, footer);
    return figure;
  }

  function initAlbumPage() {
    initSidebarDrawerSync();

    const params = new URLSearchParams(window.location.search);
    const journeyId = parsePositiveJourneyId(params.get('id') || '');

    // Page-level state containers
    const loadingState = document.getElementById('album-loading-state');
    const errorState = document.getElementById('album-error-state');
    const errorMessageEl = document.getElementById('album-error-message');
    const retryBtn = document.getElementById('album-retry-btn');
    const notFoundState = document.getElementById('album-not-found-state');
    const albumContent = document.getElementById('album-content');
    const statusBanner = document.getElementById('album-status-banner');

    // Cover & Breadcrumb elements
    const breadcrumbTitle = document.getElementById('breadcrumb-title');
    const coverImg = document.getElementById('album-cover-img');
    const coverPlaceholder = document.getElementById('album-cover-placeholder');
    const placeholderTitle = document.getElementById('album-placeholder-title');
    const coverDest = document.getElementById('album-destination');
    const coverDates = document.getElementById('album-dates');
    const coverTitle = document.getElementById('album-title');
    const coverDesc = document.getElementById('album-description');
    const coverCount = document.getElementById('album-photo-count');
    const coverNote = document.getElementById('album-note');
    const addMemoryLink = document.getElementById('add-memory-link');
    const emptyAddMemoryLink = document.getElementById('empty-add-memory-link');
    const editLink = document.getElementById('edit-journey-link');

    // Gallery elements
    const albumToolbar = document.getElementById('album-toolbar');
    const galleryGrid = document.getElementById('album-memories-grid');
    const searchInput = document.getElementById('memory-search');
    const moodFilterContainer = document.getElementById('mood-filters');
    const countLabel = document.getElementById('memories-count');
    const emptyMemoriesState = document.getElementById('album-empty-memories');
    const emptySearchState = document.getElementById('album-empty-search');
    const resetFiltersBtn = document.getElementById('reset-album-filters');

    // Delete modal controls
    const confirmDeleteBtn = document.getElementById('confirm-delete-journey-btn');
    const deleteErrorBanner = document.getElementById('delete-journey-error');

    let loadedJourney = null;
    let loadedMemories = [];
    let moodButtons = [];
    let isDeleting = false;

    const filterState = {
      search: '',
      mood: 'all',
    };

    function showPageSection(target) {
      if (loadingState) loadingState.classList.toggle('is-hidden', target !== 'loading');
      if (errorState) errorState.classList.toggle('is-hidden', target !== 'error');
      if (notFoundState) notFoundState.classList.toggle('is-hidden', target !== 'not-found');
      if (albumContent) albumContent.classList.toggle('is-hidden', target !== 'content');
    }

    function showCoverFallback(titleText) {
      if (coverImg) {
        coverImg.hidden = true;
        coverImg.removeAttribute('src');
      }
      if (placeholderTitle) {
        placeholderTitle.textContent = titleText || 'Travel Chapter';
      }
      if (coverPlaceholder) {
        coverPlaceholder.classList.remove('is-hidden');
      }
    }

    function renderJourneyDetails(journey) {
      loadedJourney = journey;
      loadedMemories = Array.isArray(journey.memories) ? journey.memories : [];

      const locationText = formatLocationLabel(journey);
      const dateText = formatDateRange(journey.startDate, journey.endDate);
      const memoryCount = Number(journey.memoryCount || 0);
      const photoCount = Number(journey.photoCount || 0);

      document.title = `${journey.title} — Postcards & Pages`;
      if (breadcrumbTitle) breadcrumbTitle.textContent = journey.title;
      if (coverTitle) coverTitle.textContent = journey.title;
      if (coverDest) coverDest.textContent = locationText;
      if (coverDates) coverDates.textContent = dateText;
      if (coverDesc) {
        coverDesc.textContent =
          journey.description || 'No description has been added for this journey yet.';
      }
      if (coverCount) {
        coverCount.textContent = `${memoryCount} ${memoryCount === 1 ? 'memory' : 'memories'} · ${photoCount} ${
          photoCount === 1 ? 'photograph' : 'photographs'
        }`;
      }
      if (coverNote) {
        coverNote.textContent = locationText || dateText;
      }

      const resolvedCoverUrl =
        window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
          ? window.PostcardsAPI.resolveMediaUrl(journey.coverImagePath)
          : '';

      if (coverImg && resolvedCoverUrl) {
        if (coverPlaceholder) coverPlaceholder.classList.add('is-hidden');
        coverImg.alt = `${journey.title} cover photograph`;
        coverImg.onerror = () => showCoverFallback(journey.destination || journey.title);
        coverImg.src = resolvedCoverUrl;
        coverImg.hidden = false;
      } else {
        showCoverFallback(journey.destination || journey.title);
      }

      const addMemoryHref = `add-memory.html?journey=${encodeURIComponent(journey.id)}`;
      if (addMemoryLink) addMemoryLink.href = addMemoryHref;
      if (emptyAddMemoryLink) emptyAddMemoryLink.href = addMemoryHref;
      if (editLink) {
        editLink.href = `create-journey.html?mode=edit&id=${encodeURIComponent(journey.id)}`;
      }
    }

    function buildMoodPills() {
      moodButtons = [];
      if (!moodFilterContainer) return;
      moodFilterContainer.innerHTML = '';

      const moods = Array.from(new Set(loadedMemories.map((m) => m.mood).filter(Boolean)));
      const createMoodBtn = (label, value, active) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `mood-pill${active ? ' is-active' : ''}`;
        btn.setAttribute('data-mood-filter', value);
        btn.setAttribute('aria-pressed', String(active));
        btn.textContent = label;
        btn.addEventListener('click', () => {
          filterState.mood = value;
          moodButtons.forEach((b) => {
            const isSel = b === btn;
            b.classList.toggle('is-active', isSel);
            b.setAttribute('aria-pressed', String(isSel));
          });
          renderMemories();
        });
        moodButtons.push(btn);
        moodFilterContainer.appendChild(btn);
      };

      createMoodBtn('All Moods', 'all', true);
      moods.forEach((mood) => createMoodBtn(mood, mood.toLowerCase(), false));
    }

    function renderMemories() {
      if (!galleryGrid) return;
      galleryGrid.innerHTML = '';

      if (loadedMemories.length === 0) {
        if (albumToolbar) albumToolbar.classList.add('is-hidden');
        galleryGrid.classList.add('is-hidden');
        if (emptySearchState) emptySearchState.classList.add('is-hidden');
        if (emptyMemoriesState) emptyMemoriesState.classList.remove('is-hidden');
        return;
      }

      if (albumToolbar) albumToolbar.classList.remove('is-hidden');
      if (emptyMemoriesState) emptyMemoriesState.classList.add('is-hidden');

      const query = filterState.search.trim().toLowerCase();
      const filtered = loadedMemories.filter((memory) => {
        if (filterState.mood !== 'all' && (memory.mood || '').toLowerCase() !== filterState.mood) {
          return false;
        }
        if (!query) return true;
        return (
          (memory.shortCaption || '').toLowerCase().includes(query) ||
          (memory.locationName || '').toLowerCase().includes(query) ||
          (memory.title || '').toLowerCase().includes(query)
        );
      });

      if (countLabel) {
        countLabel.textContent = `Showing ${filtered.length} of ${loadedMemories.length} ${
          loadedMemories.length === 1 ? 'memory' : 'memories'
        }`;
      }

      if (filtered.length === 0) {
        galleryGrid.classList.add('is-hidden');
        if (emptySearchState) emptySearchState.classList.remove('is-hidden');
        return;
      }

      if (emptySearchState) emptySearchState.classList.add('is-hidden');
      galleryGrid.classList.remove('is-hidden');

      const fragment = document.createDocumentFragment();
      filtered.forEach((memory) => {
        fragment.appendChild(buildMemoryCard(memory));
      });
      galleryGrid.appendChild(fragment);
    }

    async function loadAlbum() {
      if (!journeyId) {
        document.title = 'Journey Not Found — Postcards & Pages';
        showPageSection('not-found');
        return;
      }

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        if (errorMessageEl) {
          errorMessageEl.textContent = 'API client could not be loaded. Please refresh and try again.';
        }
        showPageSection('error');
        return;
      }

      showPageSection('loading');

      try {
        const res = await window.PostcardsAPI.get(`/journeys/${encodeURIComponent(journeyId)}`);
        const journey = res && res.journey ? res.journey : null;
        if (!journey) {
          document.title = 'Journey Not Found — Postcards & Pages';
          showPageSection('not-found');
          return;
        }

        renderJourneyDetails(journey);
        buildMoodPills();
        renderMemories();
        showPageSection('content');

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
          showPageSection('not-found');
          return;
        }
        if (errorMessageEl) {
          errorMessageEl.textContent =
            (error && error.message) || 'Unable to load this journey right now. Please try again.';
        }
        showPageSection('error');
      }
    }

    if (searchInput) {
      searchInput.addEventListener('input', (event) => {
        filterState.search = event.target.value;
        renderMemories();
      });
    }

    if (resetFiltersBtn) {
      resetFiltersBtn.addEventListener('click', () => {
        filterState.search = '';
        filterState.mood = 'all';
        if (searchInput) searchInput.value = '';
        moodButtons.forEach((btn) => {
          const isAll = btn.getAttribute('data-mood-filter') === 'all';
          btn.classList.toggle('is-active', isAll);
          btn.setAttribute('aria-pressed', String(isAll));
        });
        renderMemories();
        if (searchInput) searchInput.focus();
      });
    }

    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        loadAlbum();
      });
    }

    document.querySelectorAll('[data-modal-open="delete-journey-modal"]').forEach((trigger) => {
      trigger.addEventListener('click', () => {
        if (deleteErrorBanner) {
          deleteErrorBanner.textContent = '';
          deleteErrorBanner.className = 'alert alert--error is-hidden';
        }
      });
    });

    if (confirmDeleteBtn) {
      confirmDeleteBtn.addEventListener('click', async () => {
        if (isDeleting || !loadedJourney) return;

        if (deleteErrorBanner) {
          deleteErrorBanner.textContent = '';
          deleteErrorBanner.className = 'alert alert--error is-hidden';
        }

        if (!window.PostcardsAPI || typeof window.PostcardsAPI.del !== 'function') {
          if (deleteErrorBanner) {
            deleteErrorBanner.textContent = 'API client could not be loaded. Please refresh and try again.';
            deleteErrorBanner.className = 'alert alert--error';
          }
          return;
        }

        isDeleting = true;
        confirmDeleteBtn.disabled = true;
        confirmDeleteBtn.classList.add('is-loading');

        try {
          await window.PostcardsAPI.del(`/journeys/${encodeURIComponent(loadedJourney.id)}`);
          if (window.PostcardsUI && typeof window.PostcardsUI.closeModal === 'function') {
            window.PostcardsUI.closeModal(document.getElementById('delete-journey-modal'));
          }
          window.location.href = 'journeys.html';
        } catch (error) {
          isDeleting = false;
          confirmDeleteBtn.disabled = false;
          confirmDeleteBtn.classList.remove('is-loading');

          if (error && error.status === 401) {
            window.location.href = 'login.html';
            return;
          }

          const message =
            (error && error.message) || 'Unable to delete this journey right now. Please try again.';
          if (deleteErrorBanner) {
            deleteErrorBanner.textContent = message;
            deleteErrorBanner.className = 'alert alert--error';
          } else if (statusBanner) {
            statusBanner.textContent = message;
            statusBanner.className = 'alert alert--error';
          }
        }
      });
    }

    if (!journeyId) {
      loadAlbum();
    } else if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
      window.PostcardsAuth.onAuthenticated(() => {
        loadAlbum();
      });
    } else {
      loadAlbum();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAlbumPage);
  } else {
    initAlbumPage();
  }
})();
