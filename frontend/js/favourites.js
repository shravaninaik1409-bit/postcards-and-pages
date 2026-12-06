/* ==========================================================================
   Postcards & Pages — Favourites Integration (MySQL + Express API)
   ========================================================================== */

(function () {
  'use strict';

  function parseIsoDate(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatDisplayDate(iso) {
    const d = parseIsoDate(iso);
    if (!d) return String(iso || '');
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  function createHeartSvg() {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute(
      'd',
      'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z'
    );
    svg.appendChild(path);
    return svg;
  }

  function createFavPhotoPlaceholder(titleText) {
    const box = document.createElement('div');
    box.className = 'fav-photo-placeholder';

    const title = document.createElement('span');
    title.className = 'fav-photo-placeholder-title';
    title.textContent = titleText || 'Saved Memory';

    const hint = document.createElement('span');
    hint.textContent = 'No photograph added yet';

    box.append(title, hint);
    return box;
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

  function buildFavouriteCard(memory, onRemove) {
    const memoryHref = `memory.html?id=${encodeURIComponent(memory.id)}`;

    const figure = document.createElement('figure');
    figure.className = 'photo-frame photo-frame--polaroid fav-memory-card';
    figure.tabIndex = 0;
    figure.setAttribute('data-fav-card', String(memory.id));
    figure.setAttribute('aria-label', `${memory.title} — View memory`);

    figure.addEventListener('click', () => {
      window.location.href = memoryHref;
    });
    figure.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        window.location.href = memoryHref;
      }
    });

    const media = document.createElement('div');
    media.className = 'photo-frame-media';

    const resolvedPhoto =
      window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
        ? window.PostcardsAPI.resolveMediaUrl(memory.primaryPhotoPath)
        : '';

    const appendMediaOverlays = () => {
      const heartBtn = document.createElement('button');
      heartBtn.type = 'button';
      heartBtn.className = 'fav-heart-btn';
      heartBtn.setAttribute('data-remove-fav', String(memory.id));
      heartBtn.setAttribute('aria-pressed', 'true');
      heartBtn.setAttribute('aria-label', `Remove ${memory.title} from favourites`);
      heartBtn.title = 'Remove from Favourites';
      heartBtn.appendChild(createHeartSvg());
      heartBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        onRemove(memory.id, heartBtn);
      });
      heartBtn.addEventListener('keydown', (event) => event.stopPropagation());
      media.appendChild(heartBtn);

      if (memory.mood) {
        const moodBadge = document.createElement('span');
        moodBadge.className = 'badge badge--mood fav-mood-badge';
        moodBadge.textContent = memory.mood;
        media.appendChild(moodBadge);
      }
    };

    if (resolvedPhoto) {
      const img = document.createElement('img');
      img.src = resolvedPhoto;
      img.alt = memory.title || memory.shortCaption || 'Favourite memory photograph';
      img.loading = 'lazy';
      img.onerror = () => {
        img.onerror = null;
        media.innerHTML = '';
        media.appendChild(createFavPhotoPlaceholder(memory.title));
        appendMediaOverlays();
      };
      media.appendChild(img);
    } else {
      media.appendChild(createFavPhotoPlaceholder(memory.title));
    }

    appendMediaOverlays();

    const top = document.createElement('div');
    top.className = 'fav-card-top';

    const dateSpan = document.createElement('span');
    dateSpan.className = 'fav-card-date';
    dateSpan.textContent = formatDisplayDate(memory.memoryDate);

    const journeySpan = document.createElement('span');
    journeySpan.className = 'fav-card-journey';
    journeySpan.textContent = memory.journeyTitle || '';

    top.append(dateSpan, journeySpan);

    const title = document.createElement('h2');
    title.className = 'fav-card-title';
    title.textContent = memory.title || '';

    const caption = document.createElement('p');
    caption.className = 'fav-card-caption';
    caption.textContent = memory.shortCaption || '';

    const footer = document.createElement('div');
    footer.className = 'fav-card-footer';

    const locTag = document.createElement('span');
    locTag.className = 'tag tag--sage';
    locTag.textContent = memory.locationName || '';

    const viewLink = document.createElement('a');
    viewLink.href = memoryHref;
    viewLink.className = 'btn btn-secondary btn-sm';
    viewLink.textContent = 'View Memory';
    viewLink.addEventListener('click', (event) => event.stopPropagation());

    footer.append(locTag, viewLink);
    figure.append(media, top, title, caption, footer);
    return figure;
  }

  function initFavouritesPage() {
    initSidebarDrawerSync();

    const state = {
      favourites: [],
      search: '',
      journeyId: 'all',
      mood: 'all',
      sort: 'newest',
    };

    const pendingRemoveIds = new Set();

    // Stat & feedback elements
    const totalStatEl = document.getElementById('stat-fav-total');
    const journeysStatEl = document.getElementById('stat-fav-journeys');
    const recentStatEl = document.getElementById('stat-fav-recent');
    const feedbackBanner = document.getElementById('fav-feedback-banner');

    // Page states & gallery elements
    const loadingState = document.getElementById('favourites-loading-state');
    const errorState = document.getElementById('favourites-error-state');
    const errorMessageEl = document.getElementById('favourites-error-message');
    const retryBtn = document.getElementById('favourites-retry-btn');
    const toolbar = document.getElementById('favourites-toolbar');
    const searchInput = document.getElementById('fav-search');
    const journeySelect = document.getElementById('fav-journey-filter');
    const moodSelect = document.getElementById('fav-mood-filter');
    const sortSelect = document.getElementById('fav-sort');
    const resetBtn = document.getElementById('fav-reset-btn');
    const emptySearchResetBtn = document.getElementById('fav-empty-search-reset');
    const resultsCountEl = document.getElementById('fav-results-count');
    const grid = document.getElementById('favourites-grid');
    const emptySearchState = document.getElementById('favourites-empty-search');
    const emptyAllState = document.getElementById('favourites-empty-all');

    function showSection(target) {
      if (loadingState) loadingState.classList.toggle('is-hidden', target !== 'loading');
      if (errorState) errorState.classList.toggle('is-hidden', target !== 'error');
      if (emptyAllState) emptyAllState.classList.toggle('is-hidden', target !== 'empty-all');
      if (toolbar) toolbar.classList.toggle('is-hidden', target !== 'content');
      if (target !== 'content') {
        if (grid) grid.classList.add('is-hidden');
        if (emptySearchState) emptySearchState.classList.add('is-hidden');
      }
    }

    function showFeedbackBanner(type, message) {
      if (!feedbackBanner) return;
      feedbackBanner.textContent = message;
      feedbackBanner.className = `alert alert--${type}`;
    }

    function clearFeedbackBanner() {
      if (!feedbackBanner) return;
      feedbackBanner.textContent = '';
      feedbackBanner.className = 'alert is-hidden';
    }

    function populateFilterOptions() {
      if (journeySelect) {
        const current = state.journeyId;
        journeySelect.innerHTML = '<option value="all">All Journeys</option>';
        const seen = new Map();
        state.favourites.forEach((m) => {
          const key = String(m.journeyId);
          if (!seen.has(key)) seen.set(key, m.journeyTitle || `Journey #${key}`);
        });
        seen.forEach((name, id) => {
          const opt = document.createElement('option');
          opt.value = id;
          opt.textContent = name;
          journeySelect.appendChild(opt);
        });
        journeySelect.value = seen.has(current) ? current : 'all';
        state.journeyId = journeySelect.value;
      }

      if (moodSelect) {
        const current = state.mood;
        moodSelect.innerHTML = '<option value="all">All Moods</option>';
        const moods = Array.from(new Set(state.favourites.map((m) => m.mood).filter(Boolean)));
        moods.forEach((mood) => {
          const opt = document.createElement('option');
          opt.value = mood.toLowerCase();
          opt.textContent = mood;
          moodSelect.appendChild(opt);
        });
        moodSelect.value = moods.some((m) => m.toLowerCase() === current) ? current : 'all';
        state.mood = moodSelect.value;
      }
    }

    function updateSummaryStats() {
      const count = state.favourites.length;
      if (totalStatEl) totalStatEl.textContent = String(count);
      if (journeysStatEl) {
        journeysStatEl.textContent = String(
          new Set(state.favourites.map((m) => String(m.journeyId))).size
        );
      }
      if (recentStatEl) {
        if (count === 0) {
          recentStatEl.textContent = '—';
        } else {
          const newest = [...state.favourites].sort((a, b) =>
            String(b.memoryDate || '').localeCompare(String(a.memoryDate || ''))
          )[0];
          recentStatEl.textContent = formatDisplayDate(newest.memoryDate);
        }
      }
    }

    function getFilteredAndSorted() {
      const query = state.search.trim().toLowerCase();
      const filtered = state.favourites.filter((m) => {
        if (state.journeyId !== 'all' && String(m.journeyId) !== state.journeyId) return false;
        if (state.mood !== 'all' && (m.mood || '').toLowerCase() !== state.mood) return false;
        if (!query) return true;
        return (
          (m.title || '').toLowerCase().includes(query) ||
          (m.locationName || '').toLowerCase().includes(query) ||
          (m.shortCaption || '').toLowerCase().includes(query)
        );
      });

      return filtered.sort((a, b) => {
        const cmp =
          state.sort === 'oldest'
            ? String(a.memoryDate || '').localeCompare(String(b.memoryDate || ''))
            : String(b.memoryDate || '').localeCompare(String(a.memoryDate || ''));
        if (cmp !== 0) return cmp;
        return state.sort === 'oldest'
          ? Number(a.id || 0) - Number(b.id || 0)
          : Number(b.id || 0) - Number(a.id || 0);
      });
    }

    async function removeFavourite(memoryId, heartBtn) {
      if (pendingRemoveIds.has(memoryId)) return;

      const idx = state.favourites.findIndex((m) => m.id === memoryId);
      if (idx === -1) return;

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.patch !== 'function') {
        showFeedbackBanner('error', 'API client could not be loaded. Please refresh and try again.');
        return;
      }

      pendingRemoveIds.add(memoryId);
      if (heartBtn) heartBtn.disabled = true;

      try {
        await window.PostcardsAPI.patch(`/memories/${encodeURIComponent(memoryId)}/favourite`, {
          isFavourite: false,
        });

        const currentIdx = state.favourites.findIndex((m) => m.id === memoryId);
        if (currentIdx !== -1) {
          const [removed] = state.favourites.splice(currentIdx, 1);
          populateFilterOptions();
          showFeedbackBanner('info', `"${removed.title}" was removed from your favourites.`);
          render();
        }
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        if (heartBtn) heartBtn.disabled = false;
        showFeedbackBanner(
          'error',
          (error && error.message) || 'Unable to remove this favourite right now.'
        );
      } finally {
        pendingRemoveIds.delete(memoryId);
      }
    }

    function render() {
      updateSummaryStats();
      if (!grid) return;
      grid.innerHTML = '';

      if (state.favourites.length === 0) {
        showSection('empty-all');
        return;
      }

      showSection('content');
      const visible = getFilteredAndSorted();

      if (resultsCountEl) {
        resultsCountEl.textContent = `Showing ${visible.length} of ${state.favourites.length} ${
          state.favourites.length === 1 ? 'favourite' : 'favourites'
        }`;
      }

      if (visible.length === 0) {
        grid.classList.add('is-hidden');
        if (emptySearchState) emptySearchState.classList.remove('is-hidden');
        return;
      }

      if (emptySearchState) emptySearchState.classList.add('is-hidden');
      grid.classList.remove('is-hidden');

      const fragment = document.createDocumentFragment();
      visible.forEach((memory) => {
        fragment.appendChild(buildFavouriteCard(memory, removeFavourite));
      });
      grid.appendChild(fragment);

      if (window.PostcardsUI && typeof window.PostcardsUI.refreshReveal === 'function') {
        window.PostcardsUI.refreshReveal();
      }
    }

    function resetFilters() {
      state.search = '';
      state.journeyId = 'all';
      state.mood = 'all';
      state.sort = 'newest';
      if (searchInput) searchInput.value = '';
      if (journeySelect) journeySelect.value = 'all';
      if (moodSelect) moodSelect.value = 'all';
      if (sortSelect) sortSelect.value = 'newest';
      render();
    }

    async function loadFavourites() {
      clearFeedbackBanner();

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        if (errorMessageEl) {
          errorMessageEl.textContent = 'API client could not be loaded. Please refresh and try again.';
        }
        showSection('error');
        return;
      }

      showSection('loading');

      try {
        const res = await window.PostcardsAPI.get('/favourites?sort=newest');
        state.favourites = res && Array.isArray(res.favourites) ? res.favourites.slice() : [];
        populateFilterOptions();
        render();
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        if (errorMessageEl) {
          errorMessageEl.textContent =
            (error && error.message) || 'Unable to load your favourite memories right now.';
        }
        showSection('error');
      }
    }

    if (searchInput) {
      searchInput.addEventListener('input', (event) => {
        state.search = event.target.value;
        render();
      });
    }

    if (journeySelect) {
      journeySelect.addEventListener('change', (event) => {
        state.journeyId = event.target.value;
        render();
      });
    }

    if (moodSelect) {
      moodSelect.addEventListener('change', (event) => {
        state.mood = event.target.value;
        render();
      });
    }

    if (sortSelect) {
      sortSelect.addEventListener('change', (event) => {
        state.sort = event.target.value;
        render();
      });
    }

    if (resetBtn) resetBtn.addEventListener('click', resetFilters);
    if (emptySearchResetBtn) emptySearchResetBtn.addEventListener('click', resetFilters);
    if (retryBtn) retryBtn.addEventListener('click', loadFavourites);

    if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
      showSection('loading');
      window.PostcardsAuth.onAuthenticated(() => {
        loadFavourites();
      });
    } else {
      loadFavourites();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFavouritesPage);
  } else {
    initFavouritesPage();
  }
})();
