/* ==========================================================================
   Postcards & Pages — Travel Timeline Integration (MySQL + Express API)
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

  function formatFullDate(iso) {
    const date = parseIsoDate(iso);
    if (!date) return String(iso || '');
    return date.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  function formatMonthYear(iso) {
    const date = parseIsoDate(iso);
    if (!date) return 'Undated';
    return date.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }

  function getYear(iso) {
    const match = /^(\d{4})-/.exec(String(iso || '').trim());
    return match ? match[1] : '';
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

  function createTimelinePhotoPlaceholder(titleText) {
    const box = document.createElement('div');
    box.className = 'timeline-photo-placeholder';

    const title = document.createElement('span');
    title.className = 'timeline-photo-placeholder-title';
    title.textContent = titleText || 'Journal Entry';

    const hint = document.createElement('span');
    hint.textContent = 'No photograph added yet';

    box.append(title, hint);
    return box;
  }

  function buildTimelineEntry(memory, sideIndex) {
    const wrapper = document.createElement('div');
    const sideClass = sideIndex % 2 === 0 ? 'timeline-entry--left' : 'timeline-entry--right';
    wrapper.className = `timeline-entry ${sideClass}`;

    const memoryHref = `memory.html?id=${encodeURIComponent(memory.id)}`;

    const card = document.createElement('article');
    card.className = 'timeline-card paper-grain';
    card.tabIndex = 0;
    card.setAttribute('aria-label', `${memory.title} — ${formatFullDate(memory.memoryDate)}`);

    card.addEventListener('click', () => {
      window.location.href = memoryHref;
    });
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        window.location.href = memoryHref;
      }
    });

    const media = document.createElement('div');
    media.className = 'timeline-card-media';

    const resolvedPhoto =
      window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
        ? window.PostcardsAPI.resolveMediaUrl(memory.primaryPhotoPath)
        : '';

    if (resolvedPhoto) {
      const img = document.createElement('img');
      img.src = resolvedPhoto;
      img.alt = memory.title || memory.shortCaption || 'Memory photograph';
      img.loading = 'lazy';
      img.onerror = () => {
        img.onerror = null;
        media.innerHTML = '';
        media.appendChild(createTimelinePhotoPlaceholder(memory.title));
        if (memory.mood) {
          const moodBadge = document.createElement('span');
          moodBadge.className = 'badge badge--mood timeline-card-mood';
          moodBadge.textContent = memory.mood;
          media.appendChild(moodBadge);
        }
      };
      media.appendChild(img);
    } else {
      media.appendChild(createTimelinePhotoPlaceholder(memory.title));
    }

    if (memory.mood) {
      const moodBadge = document.createElement('span');
      moodBadge.className = 'badge badge--mood timeline-card-mood';
      moodBadge.textContent = memory.mood;
      media.appendChild(moodBadge);
    }

    const body = document.createElement('div');
    body.className = 'timeline-card-body';

    const top = document.createElement('div');
    top.className = 'timeline-card-top';

    const dateSpan = document.createElement('span');
    dateSpan.className = 'timeline-card-date';
    dateSpan.textContent = formatFullDate(memory.memoryDate);

    const journeySpan = document.createElement('span');
    journeySpan.className = 'timeline-card-journey';
    journeySpan.textContent = memory.journeyTitle || '';

    top.append(dateSpan, journeySpan);

    const title = document.createElement('h2');
    title.className = 'timeline-card-title';
    title.textContent = memory.title || '';

    const caption = document.createElement('p');
    caption.className = 'timeline-card-caption';
    caption.textContent = memory.shortCaption || '';

    const footer = document.createElement('div');
    footer.className = 'timeline-card-footer';

    const locationTag = document.createElement('span');
    locationTag.className = 'tag tag--sage';
    locationTag.textContent = memory.locationName || '';

    const viewLink = document.createElement('a');
    viewLink.href = memoryHref;
    viewLink.className = 'btn btn-secondary btn-sm';
    viewLink.textContent = 'View Memory';
    viewLink.addEventListener('click', (event) => event.stopPropagation());

    footer.append(locationTag, viewLink);
    body.append(top, title, caption, footer);
    card.append(media, body);
    wrapper.appendChild(card);

    return wrapper;
  }

  function initTimelinePage() {
    initSidebarDrawerSync();

    const state = {
      memories: [],
      search: '',
      journeyId: 'all',
      year: 'all',
    };

    // Summary stats
    const totalEl = document.getElementById('stat-total-memories');
    const journeysEl = document.getElementById('stat-journeys-count');
    const yearsEl = document.getElementById('stat-years-count');

    // Page states & controls
    const toolbar = document.getElementById('timeline-toolbar');
    const loadingState = document.getElementById('timeline-loading-state');
    const errorState = document.getElementById('timeline-error-state');
    const errorMessageEl = document.getElementById('timeline-error-message');
    const retryBtn = document.getElementById('timeline-retry-btn');
    const searchInput = document.getElementById('timeline-search');
    const journeySelect = document.getElementById('timeline-journey-filter');
    const yearSelect = document.getElementById('timeline-year-filter');
    const resetBtn = document.getElementById('timeline-reset-btn');
    const emptyResetBtn = document.getElementById('timeline-empty-reset');
    const resultsCount = document.getElementById('timeline-results-count');
    const track = document.getElementById('timeline-track');
    const emptyState = document.getElementById('timeline-empty-state');
    const emptyAllState = document.getElementById('timeline-empty-all');

    function showSection(target) {
      if (loadingState) loadingState.classList.toggle('is-hidden', target !== 'loading');
      if (errorState) errorState.classList.toggle('is-hidden', target !== 'error');
      if (emptyAllState) emptyAllState.classList.toggle('is-hidden', target !== 'empty-all');
      if (toolbar) toolbar.classList.toggle('is-hidden', target !== 'content');
      if (target !== 'content') {
        if (track) track.classList.add('is-hidden');
        if (emptyState) emptyState.classList.add('is-hidden');
      }
    }

    function updateSummaryStats() {
      const list = state.memories;
      if (totalEl) totalEl.textContent = String(list.length);
      if (journeysEl) {
        journeysEl.textContent = String(new Set(list.map((m) => String(m.journeyId))).size);
      }
      if (yearsEl) {
        yearsEl.textContent = String(
          new Set(list.map((m) => getYear(m.memoryDate)).filter(Boolean)).size
        );
      }
    }

    function populateFilterOptions() {
      if (journeySelect) {
        const current = state.journeyId;
        journeySelect.innerHTML = '<option value="all">All Journeys</option>';
        const seenJourneys = new Map();
        state.memories.forEach((m) => {
          const key = String(m.journeyId);
          if (!seenJourneys.has(key)) {
            seenJourneys.set(key, m.journeyTitle || `Journey #${key}`);
          }
        });
        seenJourneys.forEach((name, id) => {
          const opt = document.createElement('option');
          opt.value = id;
          opt.textContent = name;
          journeySelect.appendChild(opt);
        });
        journeySelect.value = seenJourneys.has(current) ? current : 'all';
        state.journeyId = journeySelect.value;
      }

      if (yearSelect) {
        const currentYear = state.year;
        yearSelect.innerHTML = '<option value="all">All Years</option>';
        const years = Array.from(
          new Set(state.memories.map((m) => getYear(m.memoryDate)).filter(Boolean))
        ).sort((a, b) => b.localeCompare(a));
        years.forEach((yr) => {
          const opt = document.createElement('option');
          opt.value = yr;
          opt.textContent = yr;
          yearSelect.appendChild(opt);
        });
        yearSelect.value = years.includes(currentYear) ? currentYear : 'all';
        state.year = yearSelect.value;
      }
    }

    function getFilteredMemories() {
      const query = state.search.trim().toLowerCase();
      return state.memories.filter((m) => {
        if (state.journeyId !== 'all' && String(m.journeyId) !== state.journeyId) return false;
        if (state.year !== 'all' && getYear(m.memoryDate) !== state.year) return false;
        if (!query) return true;
        return (
          (m.title || '').toLowerCase().includes(query) ||
          (m.locationName || '').toLowerCase().includes(query) ||
          (m.shortCaption || '').toLowerCase().includes(query)
        );
      });
    }

    function render() {
      updateSummaryStats();
      if (!track) return;
      track.innerHTML = '';

      if (state.memories.length === 0) {
        showSection('empty-all');
        return;
      }

      showSection('content');
      const visible = getFilteredMemories();

      if (resultsCount) {
        resultsCount.textContent = `Showing ${visible.length} of ${state.memories.length} ${
          state.memories.length === 1 ? 'memory' : 'memories'
        }`;
      }

      if (visible.length === 0) {
        track.classList.add('is-hidden');
        if (emptyState) emptyState.classList.remove('is-hidden');
        return;
      }

      if (emptyState) emptyState.classList.add('is-hidden');
      track.classList.remove('is-hidden');

      const fragment = document.createDocumentFragment();
      let currentPeriod = '';

      visible.forEach((memory, idx) => {
        const periodLabel = formatMonthYear(memory.memoryDate);
        if (periodLabel !== currentPeriod) {
          currentPeriod = periodLabel;
          const marker = document.createElement('div');
          marker.className = 'timeline-period-marker';
          marker.textContent = periodLabel;
          fragment.appendChild(marker);
        }

        fragment.appendChild(buildTimelineEntry(memory, idx));
      });

      track.appendChild(fragment);

      if (window.PostcardsUI && typeof window.PostcardsUI.refreshReveal === 'function') {
        window.PostcardsUI.refreshReveal();
      }
    }

    function resetFilters() {
      state.search = '';
      state.journeyId = 'all';
      state.year = 'all';
      if (searchInput) searchInput.value = '';
      if (journeySelect) journeySelect.value = 'all';
      if (yearSelect) yearSelect.value = 'all';
      render();
    }

    async function loadTimeline() {
      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        if (errorMessageEl) {
          errorMessageEl.textContent = 'API client could not be loaded. Please refresh and try again.';
        }
        showSection('error');
        return;
      }

      showSection('loading');

      try {
        const res = await window.PostcardsAPI.get('/memories?sort=newest');
        const rows = res && Array.isArray(res.memories) ? res.memories : [];
        state.memories = rows.slice().sort((a, b) => {
          const cmp = String(b.memoryDate || '').localeCompare(String(a.memoryDate || ''));
          return cmp !== 0 ? cmp : Number(b.id || 0) - Number(a.id || 0);
        });
        populateFilterOptions();
        render();
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        if (errorMessageEl) {
          errorMessageEl.textContent =
            (error && error.message) || 'Unable to load your travel timeline right now.';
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

    if (yearSelect) {
      yearSelect.addEventListener('change', (event) => {
        state.year = event.target.value;
        render();
      });
    }

    if (resetBtn) resetBtn.addEventListener('click', resetFilters);
    if (emptyResetBtn) emptyResetBtn.addEventListener('click', resetFilters);
    if (retryBtn) retryBtn.addEventListener('click', loadTimeline);

    if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
      showSection('loading');
      window.PostcardsAuth.onAuthenticated(() => {
        loadTimeline();
      });
    } else {
      loadTimeline();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTimelinePage);
  } else {
    initTimelinePage();
  }
})();
