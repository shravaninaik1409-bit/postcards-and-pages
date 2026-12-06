/* ==========================================================================
   Postcards & Pages — Journey Albums Integration (MySQL + Express API)
   ========================================================================== */

(function () {
  'use strict';

  const SEARCH_DEBOUNCE_MS = 250;

  const state = {
    search: '',
    filter: 'all',
    sort: 'newest',
    journeys: [],
    totalKnownCount: null,
    hasAnyJourneys: null,
    isLoading: false,
    pendingFavouriteIds: new Set(),
    activeRequestId: 0,
  };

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

  function formatLocationLabel(journey) {
    const parts = [];
    [journey.destination, journey.state, journey.country].forEach((rawPart) => {
      const clean = String(rawPart || '').trim();
      if (!clean) return;
      const alreadyIncluded = parts.some(
        (existing) => existing.toLowerCase() === clean.toLowerCase()
      );
      if (!alreadyIncluded) {
        parts.push(clean);
      }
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

  function buildCoverPlaceholder(journey) {
    const placeholder = document.createElement('div');
    placeholder.className = 'album-cover-placeholder';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'album-cover-placeholder-title';
    titleSpan.textContent = journey.destination || journey.country || 'Travel Chapter';

    const hintSpan = document.createElement('span');
    hintSpan.className = 'album-cover-placeholder-hint';
    hintSpan.textContent = 'No cover photograph yet';

    placeholder.append(titleSpan, hintSpan);
    return placeholder;
  }

  function buildAlbumCard(journey, onToggleFavourite) {
    const article = document.createElement('article');
    article.className = 'album-cover';

    const media = document.createElement('div');
    media.className = 'album-cover-media';

    const resolvedCoverUrl =
      window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
        ? window.PostcardsAPI.resolveMediaUrl(journey.coverImagePath)
        : '';

    if (resolvedCoverUrl) {
      const img = document.createElement('img');
      img.src = resolvedCoverUrl;
      img.alt = `${journey.title} cover photograph`;
      img.loading = 'lazy';
      img.onerror = () => {
        img.remove();
        media.insertBefore(buildCoverPlaceholder(journey), media.firstChild);
      };
      media.appendChild(img);
    } else {
      media.appendChild(buildCoverPlaceholder(journey));
    }

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    const isFav = Boolean(journey.isFavourite);
    favBtn.className = `album-fav-btn${isFav ? ' is-favourite' : ''}`;
    favBtn.disabled = state.pendingFavouriteIds.has(journey.id);
    favBtn.setAttribute('aria-pressed', String(isFav));
    favBtn.setAttribute(
      'aria-label',
      isFav
        ? `Remove ${journey.title} from favourites`
        : `Add ${journey.title} to favourites`
    );
    favBtn.title = isFav ? 'Saved to Favourites' : 'Mark as Favourite';
    favBtn.appendChild(createHeartSvg());
    favBtn.addEventListener('click', () => onToggleFavourite(journey.id, favBtn));
    media.appendChild(favBtn);

    const body = document.createElement('div');
    body.className = 'album-cover-body';

    const topRow = document.createElement('div');
    topRow.className = 'album-cover-top-row';

    const destTag = document.createElement('span');
    destTag.className = 'tag tag--sage';
    destTag.textContent = formatLocationLabel(journey);

    const dateSpan = document.createElement('span');
    dateSpan.className = 'album-cover-meta';
    dateSpan.textContent = formatDateRange(journey.startDate, journey.endDate);

    topRow.append(destTag, dateSpan);

    const title = document.createElement('h2');
    title.className = 'album-cover-title';
    title.textContent = journey.title;

    body.append(topRow, title);

    if (journey.description) {
      const note = document.createElement('p');
      note.className = 'album-cover-note';
      note.textContent = journey.description;
      body.appendChild(note);
    }

    const footer = document.createElement('div');
    footer.className = 'album-cover-footer';

    const memoryCount = Number(journey.memoryCount || 0);
    const photoCount = Number(journey.photoCount || 0);
    const count = document.createElement('span');
    count.className = 'album-photo-count';
    count.textContent = `${memoryCount} ${memoryCount === 1 ? 'memory' : 'memories'} · ${photoCount} ${
      photoCount === 1 ? 'photo' : 'photos'
    }`;

    const openLink = document.createElement('a');
    openLink.href = `album.html?id=${encodeURIComponent(journey.id)}`;
    openLink.className = 'btn btn-secondary btn-sm';
    openLink.textContent = 'Open Album';

    footer.append(count, openLink);
    body.appendChild(footer);
    article.append(media, body);

    return article;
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

  function buildJourneysEndpoint() {
    const params = new URLSearchParams();
    const trimmedSearch = state.search.trim();
    if (trimmedSearch) params.set('search', trimmedSearch);
    if (state.filter && state.filter !== 'all') params.set('filter', state.filter);
    if (state.sort && state.sort !== 'newest') params.set('sort', state.sort);
    const qs = params.toString();
    return qs ? `/journeys?${qs}` : '/journeys';
  }

  function initJourneysPage() {
    initSidebarDrawerSync();

    const grid = document.getElementById('journeys-grid');
    const loadingState = document.getElementById('journeys-loading-state');
    const errorState = document.getElementById('journeys-error-state');
    const errorMessageEl = document.getElementById('journeys-error-message');
    const retryBtn = document.getElementById('journeys-retry-btn');
    const feedbackBanner = document.getElementById('journeys-feedback-banner');

    const searchInput = document.getElementById('journey-search');
    const sortSelect = document.getElementById('journey-sort');
    const filterButtons = Array.from(document.querySelectorAll('[data-filter]'));
    const resultsCount = document.getElementById('results-count');
    const emptySearchState = document.getElementById('empty-search-state');
    const emptyJourneysState = document.getElementById('empty-journeys-state');
    const resetBtn = document.getElementById('reset-filters-btn');
    const toolbar = document.getElementById('journeys-toolbar');

    if (!grid) return;

    let searchDebounceTimer = null;

    function clearFeedbackBanner() {
      if (!feedbackBanner) return;
      feedbackBanner.textContent = '';
      feedbackBanner.className = 'alert is-hidden';
    }

    function showFeedbackBanner(type, message) {
      if (!feedbackBanner) return;
      feedbackBanner.textContent = message;
      feedbackBanner.className = `alert alert--${type}`;
    }

    function setActiveFilterUI(activeFilter) {
      filterButtons.forEach((btn) => {
        const isActive = (btn.getAttribute('data-filter') || 'all') === activeFilter;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
      });
    }

    function showLoadingUI() {
      if (loadingState) loadingState.classList.remove('is-hidden');
      grid.classList.add('is-hidden');
      if (errorState) errorState.classList.add('is-hidden');
      if (emptySearchState) emptySearchState.classList.add('is-hidden');
      if (emptyJourneysState) emptyJourneysState.classList.add('is-hidden');
      if (resultsCount) resultsCount.textContent = 'Loading journeys...';
    }

    function showErrorUI(message) {
      if (loadingState) loadingState.classList.add('is-hidden');
      grid.classList.add('is-hidden');
      grid.innerHTML = '';
      if (emptySearchState) emptySearchState.classList.add('is-hidden');
      if (emptyJourneysState) emptyJourneysState.classList.add('is-hidden');
      if (errorState) errorState.classList.remove('is-hidden');
      if (errorMessageEl) {
        errorMessageEl.textContent =
          message || 'Unable to load your journeys right now. Please try again.';
      }
      if (resultsCount) resultsCount.textContent = 'Unable to load journeys';
    }

    function renderJourneys() {
      if (loadingState) loadingState.classList.add('is-hidden');
      if (errorState) errorState.classList.add('is-hidden');
      grid.innerHTML = '';

      const visible = state.journeys;
      const isUnfilteredAll = state.filter === 'all' && !state.search.trim();

      if (isUnfilteredAll && visible.length === 0) {
        if (toolbar) toolbar.classList.add('is-hidden');
        grid.classList.add('is-hidden');
        if (emptySearchState) emptySearchState.classList.add('is-hidden');
        if (emptyJourneysState) emptyJourneysState.classList.remove('is-hidden');
        if (resultsCount) resultsCount.textContent = '0 journeys';
        return;
      }

      if (toolbar) toolbar.classList.remove('is-hidden');
      if (emptyJourneysState) emptyJourneysState.classList.add('is-hidden');

      if (resultsCount) {
        const total =
          state.totalKnownCount !== null && state.totalKnownCount >= visible.length
            ? state.totalKnownCount
            : null;
        if (total !== null && !isUnfilteredAll) {
          resultsCount.textContent = `Showing ${visible.length} of ${total} ${
            total === 1 ? 'journey' : 'journeys'
          }`;
        } else {
          resultsCount.textContent = `Showing ${visible.length} ${
            visible.length === 1 ? 'journey' : 'journeys'
          }`;
        }
      }

      if (visible.length === 0) {
        grid.classList.add('is-hidden');
        if (emptySearchState) emptySearchState.classList.remove('is-hidden');
        return;
      }

      if (emptySearchState) emptySearchState.classList.add('is-hidden');
      grid.classList.remove('is-hidden');

      const fragment = document.createDocumentFragment();
      visible.forEach((journey) => {
        fragment.appendChild(buildAlbumCard(journey, handleToggleFavourite));
      });
      grid.appendChild(fragment);
    }

    async function fetchAndRenderJourneys() {
      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        showErrorUI('API client could not be loaded. Please refresh the page and try again.');
        return;
      }

      const requestId = ++state.activeRequestId;
      state.isLoading = true;
      showLoadingUI();

      try {
        const data = await window.PostcardsAPI.get(buildJourneysEndpoint());
        if (requestId !== state.activeRequestId) return;

        const journeys = data && Array.isArray(data.journeys) ? data.journeys : [];
        state.journeys = journeys;

        if (state.filter === 'all' && !state.search.trim()) {
          state.totalKnownCount = journeys.length;
          state.hasAnyJourneys = journeys.length > 0;
        } else if (journeys.length > 0) {
          state.hasAnyJourneys = true;
        }

        renderJourneys();
      } catch (error) {
        if (requestId !== state.activeRequestId) return;
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        showErrorUI(
          (error && error.message) || 'Unable to load your journeys right now. Please try again.'
        );
      } finally {
        if (requestId === state.activeRequestId) {
          state.isLoading = false;
        }
      }
    }

    async function handleToggleFavourite(journeyId, buttonEl) {
      if (state.pendingFavouriteIds.has(journeyId)) return;
      clearFeedbackBanner();

      const target = state.journeys.find((j) => j.id === journeyId);
      if (!target) return;

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.patch !== 'function') {
        showFeedbackBanner('error', 'API client could not be loaded. Please refresh and try again.');
        return;
      }

      const nextFavourite = !Boolean(target.isFavourite);
      state.pendingFavouriteIds.add(journeyId);
      if (buttonEl) buttonEl.disabled = true;

      try {
        const res = await window.PostcardsAPI.patch(`/journeys/${encodeURIComponent(journeyId)}/favourite`, {
          isFavourite: nextFavourite,
        });

        const confirmedFav =
          res && res.journey && typeof res.journey.isFavourite === 'boolean'
            ? res.journey.isFavourite
            : nextFavourite;

        target.isFavourite = confirmedFav;

        if (state.filter === 'favourites' && !confirmedFav) {
          state.journeys = state.journeys.filter((j) => j.id !== journeyId);
        }

        renderJourneys();
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        showFeedbackBanner(
          'error',
          (error && error.message) || 'Unable to update favourite status right now. Please try again.'
        );
      } finally {
        state.pendingFavouriteIds.delete(journeyId);
        if (buttonEl) buttonEl.disabled = false;
      }
    }

    if (searchInput) {
      searchInput.addEventListener('input', (event) => {
        state.search = event.target.value;
        clearFeedbackBanner();
        if (searchDebounceTimer) {
          window.clearTimeout(searchDebounceTimer);
        }
        searchDebounceTimer = window.setTimeout(() => {
          searchDebounceTimer = null;
          fetchAndRenderJourneys();
        }, SEARCH_DEBOUNCE_MS);
      });
    }

    filterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextFilter = btn.getAttribute('data-filter') || 'all';
        if (nextFilter === state.filter && !state.isLoading) return;
        if (searchDebounceTimer) {
          window.clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        state.filter = nextFilter;
        setActiveFilterUI(nextFilter);
        clearFeedbackBanner();
        fetchAndRenderJourneys();
      });
    });

    if (sortSelect) {
      sortSelect.addEventListener('change', (event) => {
        if (searchDebounceTimer) {
          window.clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        state.sort = event.target.value || 'newest';
        clearFeedbackBanner();
        fetchAndRenderJourneys();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (searchDebounceTimer) {
          window.clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        state.search = '';
        state.filter = 'all';
        state.sort = 'newest';
        if (searchInput) searchInput.value = '';
        if (sortSelect) sortSelect.value = 'newest';
        setActiveFilterUI('all');
        clearFeedbackBanner();
        fetchAndRenderJourneys();
        if (searchInput) searchInput.focus();
      });
    }

    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        clearFeedbackBanner();
        fetchAndRenderJourneys();
      });
    }

    showLoadingUI();

    if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
      window.PostcardsAuth.onAuthenticated(() => {
        fetchAndRenderJourneys();
      });
    } else if (window.PostcardsAPI && typeof window.PostcardsAPI.getCurrentUser === 'function') {
      window.PostcardsAPI.getCurrentUser()
        .then((session) => {
          if (!session || !session.authenticated) {
            window.location.href = 'login.html';
            return;
          }
          fetchAndRenderJourneys();
        })
        .catch((error) => {
          showErrorUI(
            (error && error.message) || 'Unable to verify your session right now. Please try again.'
          );
        });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initJourneysPage);
  } else {
    initJourneysPage();
  }
})();
