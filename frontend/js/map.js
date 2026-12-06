/* ==========================================================================
   Postcards & Pages — Travel Map Integration (MySQL + Express API)
   ========================================================================== */

(function () {
  'use strict';

  function hasValidCoordinates(journey) {
    if (!journey) return false;
    const lat = journey.latitude;
    const lng = journey.longitude;
    return (
      typeof lat === 'number' &&
      Number.isFinite(lat) &&
      typeof lng === 'number' &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    );
  }

  /**
   * Projects real saved latitude & longitude onto the parchment canvas percentage box
   * without ever inventing coordinates for unlocated journeys.
   */
  function projectCoordinatesToPercent(latitude, longitude) {
    const padX = 8;
    const padY = 12;
    const mapX = padX + ((longitude + 180) / 360) * (100 - 2 * padX);
    const mapY = padY + ((90 - latitude) / 180) * (100 - 2 * padY);
    return {
      mapX: Math.round(mapX * 100) / 100,
      mapY: Math.round(mapY * 100) / 100,
    };
  }

  function formatCalendarDate(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
    if (!match) return '';
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  function formatDateRange(startDate, endDate) {
    const s = formatCalendarDate(startDate);
    const e = formatCalendarDate(endDate);
    if (s && e) return s === e ? s : `${s} – ${e}`;
    if (s) return `From ${s}`;
    if (e) return `Until ${e}`;
    return 'Dates not set';
  }

  function formatRegionSubtitle(journey) {
    const parts = [];
    [journey.state, journey.country].forEach((raw) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      if (!parts.some((p) => p.toLowerCase() === clean.toLowerCase())) {
        parts.push(clean);
      }
    });
    return parts.join(', ');
  }

  function createCoverPlaceholder(titleText) {
    const box = document.createElement('div');
    box.className = 'map-photo-placeholder';

    const title = document.createElement('span');
    title.className = 'map-photo-placeholder-title';
    title.textContent = titleText || 'Travel Chapter';

    const hint = document.createElement('span');
    hint.textContent = 'No cover photograph uploaded yet';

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

  function initTravelMap() {
    initSidebarDrawerSync();

    const state = {
      journeys: [],
      search: '',
      journeyId: 'all',
      selectedId: null,
    };

    // Statistics elements
    const statPlaces = document.getElementById('stat-places');
    const statJourneys = document.getElementById('stat-journeys');
    const statStates = document.getElementById('stat-states');

    // Page-level views & toolbar
    const loadingState = document.getElementById('map-loading-state');
    const errorState = document.getElementById('map-error-state');
    const errorMessageEl = document.getElementById('map-error-message');
    const retryBtn = document.getElementById('map-retry-btn');
    const emptyAllState = document.getElementById('map-empty-all');
    const toolbar = document.getElementById('map-toolbar');
    const workspace = document.getElementById('map-workspace');
    const emptyState = document.getElementById('map-empty-state');
    const destinationsSection = document.getElementById('destinations-section');
    const unlocatedSection = document.getElementById('unlocated-journeys-section');
    const unlocatedList = document.getElementById('unlocated-journeys-list');

    // Filter controls
    const searchInput = document.getElementById('map-search');
    const journeySelect = document.getElementById('map-journey-filter');
    const resetBtn = document.getElementById('map-reset-btn');
    const emptyResetBtn = document.getElementById('map-empty-reset');
    const resultsCount = document.getElementById('map-results-count');

    // Map & detail elements
    const atlasModeBadge = document.getElementById('atlas-mode-badge');
    const markersLayer = document.getElementById('atlas-markers-layer');
    const noCoordsState = document.getElementById('atlas-no-coords-state');
    const routeSvg = document.getElementById('atlas-route-path');
    const collectionGrid = document.getElementById('destinations-grid');

    const detailImg = document.getElementById('detail-photo');
    const detailPlaceholder = document.getElementById('detail-photo-placeholder');
    const detailPlaceholderTitle = document.getElementById('detail-placeholder-title');
    const detailBadge = document.getElementById('detail-country');
    const detailDate = document.getElementById('detail-date');
    const detailTitle = document.getElementById('detail-title');
    const detailState = document.getElementById('detail-state');
    const detailDesc = document.getElementById('detail-description');
    const detailCounts = document.getElementById('detail-counts');
    const detailJourney = document.getElementById('detail-journey-name');
    const detailLink = document.getElementById('detail-view-journey');

    function showSection(target) {
      if (loadingState) loadingState.classList.toggle('is-hidden', target !== 'loading');
      if (errorState) errorState.classList.toggle('is-hidden', target !== 'error');
      if (emptyAllState) emptyAllState.classList.toggle('is-hidden', target !== 'empty-all');
      if (toolbar) toolbar.classList.toggle('is-hidden', target !== 'content');
      if (target !== 'content') {
        if (workspace) workspace.classList.add('is-hidden');
        if (destinationsSection) destinationsSection.classList.add('is-hidden');
        if (unlocatedSection) unlocatedSection.classList.add('is-hidden');
        if (emptyState) emptyState.classList.add('is-hidden');
      }
    }

    function updateStatistics() {
      const list = state.journeys;
      if (statPlaces) {
        statPlaces.textContent = String(
          new Set(
            list.map((j) => String(j.destination || '').trim().toLowerCase()).filter(Boolean)
          ).size
        );
      }
      if (statJourneys) {
        statJourneys.textContent = String(list.length);
      }
      if (statStates) {
        statStates.textContent = String(
          new Set(list.map((j) => String(j.state || '').trim().toLowerCase()).filter(Boolean)).size
        );
      }
    }

    function populateJourneyFilter() {
      if (!journeySelect) return;
      const current = state.journeyId;
      journeySelect.innerHTML = '<option value="all">All Journeys</option>';
      state.journeys.forEach((journey) => {
        const opt = document.createElement('option');
        opt.value = String(journey.id);
        opt.textContent = journey.title || journey.destination || `Journey #${journey.id}`;
        journeySelect.appendChild(opt);
      });
      journeySelect.value = state.journeys.some((j) => String(j.id) === current) ? current : 'all';
      state.journeyId = journeySelect.value;
    }

    function getFilteredJourneys() {
      const query = state.search.trim().toLowerCase();
      return state.journeys.filter((journey) => {
        if (state.journeyId !== 'all' && String(journey.id) !== state.journeyId) {
          return false;
        }
        if (!query) return true;
        return (
          (journey.destination || '').toLowerCase().includes(query) ||
          (journey.state || '').toLowerCase().includes(query) ||
          (journey.country || '').toLowerCase().includes(query) ||
          (journey.title || '').toLowerCase().includes(query)
        );
      });
    }

    function showDetailPlaceholder(titleText) {
      if (detailImg) {
        detailImg.hidden = true;
        detailImg.removeAttribute('src');
      }
      if (detailPlaceholderTitle) {
        detailPlaceholderTitle.textContent = titleText || 'Travel Chapter';
      }
      if (detailPlaceholder) {
        detailPlaceholder.classList.remove('is-hidden');
      }
    }

    function renderSelectedDetail(journey) {
      if (!journey) return;
      const resolvedUrl =
        window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
          ? window.PostcardsAPI.resolveMediaUrl(journey.coverImagePath)
          : '';

      if (detailImg && resolvedUrl) {
        if (detailPlaceholder) detailPlaceholder.classList.add('is-hidden');
        detailImg.alt = `${journey.title || journey.destination} cover photograph`;
        detailImg.onerror = () => showDetailPlaceholder(journey.title || journey.destination);
        detailImg.src = resolvedUrl;
        detailImg.hidden = false;
      } else {
        showDetailPlaceholder(journey.title || journey.destination);
      }

      if (detailBadge) detailBadge.textContent = journey.country || 'Travel';
      if (detailDate) detailDate.textContent = formatDateRange(journey.startDate, journey.endDate);
      if (detailTitle) detailTitle.textContent = journey.destination || journey.title || '';
      if (detailState) detailState.textContent = formatRegionSubtitle(journey);
      if (detailDesc) {
        detailDesc.textContent =
          journey.description || 'Open this album to explore its saved memories and stories.';
      }
      if (detailCounts) {
        const memCount = Number(journey.memoryCount || 0);
        const photoCount = Number(journey.photoCount || 0);
        const coordLabel = hasValidCoordinates(journey)
          ? `Pinned (${journey.latitude.toFixed(2)}, ${journey.longitude.toFixed(2)})`
          : 'No saved coordinates';
        detailCounts.textContent = `${memCount} ${memCount === 1 ? 'memory' : 'memories'} · ${photoCount} ${
          photoCount === 1 ? 'photo' : 'photos'
        } · ${coordLabel}`;
      }
      if (detailJourney) detailJourney.textContent = journey.title || '';
      if (detailLink) {
        detailLink.href = `album.html?id=${encodeURIComponent(journey.id)}`;
      }
    }

    function selectJourney(journeyId) {
      state.selectedId = journeyId;
      render();
    }

    function buildDestinationCard(journey, isSelected) {
      const located = hasValidCoordinates(journey);
      const card = document.createElement('article');
      card.className = `card card--interactive destination-card${isSelected ? ' is-selected' : ''}`;
      card.tabIndex = 0;
      card.setAttribute('data-dest-card', String(journey.id));
      card.setAttribute(
        'aria-label',
        `Select ${journey.destination || journey.title} details`
      );

      const media = document.createElement('div');
      media.className = 'destination-card-media';

      const resolvedUrl =
        window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
          ? window.PostcardsAPI.resolveMediaUrl(journey.coverImagePath)
          : '';

      if (resolvedUrl) {
        const img = document.createElement('img');
        img.src = resolvedUrl;
        img.alt = `${journey.title || journey.destination} cover photograph`;
        img.loading = 'lazy';
        img.onerror = () => {
          img.onerror = null;
          media.innerHTML = '';
          media.appendChild(createCoverPlaceholder(journey.title || journey.destination));
        };
        media.appendChild(img);
      } else {
        media.appendChild(createCoverPlaceholder(journey.title || journey.destination));
      }

      const body = document.createElement('div');
      body.className = 'destination-card-body';

      const top = document.createElement('div');
      top.className = 'destination-card-top';
      const stateSpan = document.createElement('span');
      stateSpan.className = 'destination-card-state';
      stateSpan.textContent = formatRegionSubtitle(journey) || journey.country || 'Destination';
      const dateSpan = document.createElement('span');
      dateSpan.textContent = formatDateRange(journey.startDate, journey.endDate);
      top.append(stateSpan, dateSpan);

      const title = document.createElement('h3');
      title.className = 'destination-card-title';
      title.textContent = journey.destination || journey.title || '';

      const journeyLabel = document.createElement('p');
      journeyLabel.className = 'destination-card-journey';
      journeyLabel.textContent = `Journey: ${journey.title || ''} · ${Number(
        journey.memoryCount || 0
      )} ${Number(journey.memoryCount || 0) === 1 ? 'memory' : 'memories'}`;

      const actions = document.createElement('div');
      actions.className = 'destination-card-actions';

      const selectHint = document.createElement('span');
      selectHint.className = 'text-muted';
      selectHint.style.fontSize = 'var(--text-xs)';
      selectHint.textContent = isSelected
        ? 'Selected'
        : located
          ? 'Pinned on map'
          : 'No saved coordinates';

      const viewLink = document.createElement('a');
      viewLink.href = `album.html?id=${encodeURIComponent(journey.id)}`;
      viewLink.className = 'btn btn-secondary btn-sm';
      viewLink.textContent = 'View Album';
      viewLink.addEventListener('click', (event) => event.stopPropagation());

      actions.append(selectHint, viewLink);
      body.append(top, title, journeyLabel, actions);
      card.append(media, body);

      card.addEventListener('click', () => selectJourney(journey.id));
      card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectJourney(journey.id);
        }
      });

      return card;
    }

    function render() {
      updateStatistics();

      if (state.journeys.length === 0) {
        showSection('empty-all');
        return;
      }

      showSection('content');
      const visible = getFilteredJourneys();

      if (resultsCount) {
        resultsCount.textContent = `Showing ${visible.length} of ${state.journeys.length} ${
          state.journeys.length === 1 ? 'journey' : 'journeys'
        }`;
      }

      if (visible.length === 0) {
        if (workspace) workspace.classList.add('is-hidden');
        if (destinationsSection) destinationsSection.classList.add('is-hidden');
        if (unlocatedSection) unlocatedSection.classList.add('is-hidden');
        if (emptyState) emptyState.classList.remove('is-hidden');
        if (markersLayer) markersLayer.innerHTML = '';
        if (collectionGrid) collectionGrid.innerHTML = '';
        return;
      }

      if (emptyState) emptyState.classList.add('is-hidden');
      if (workspace) workspace.classList.remove('is-hidden');
      if (destinationsSection) destinationsSection.classList.remove('is-hidden');

      if (!visible.some((j) => j.id === state.selectedId)) {
        const firstLocated = visible.find(hasValidCoordinates);
        state.selectedId = firstLocated ? firstLocated.id : visible[0].id;
      }
      const selectedJourney = visible.find((j) => j.id === state.selectedId) || visible[0];
      renderSelectedDetail(selectedJourney);

      const located = visible.filter(hasValidCoordinates);
      const unlocated = visible.filter((j) => !hasValidCoordinates(j));

      if (atlasModeBadge) {
        atlasModeBadge.textContent =
          located.length > 0
            ? `Showing ${located.length} pinned ${located.length === 1 ? 'location' : 'locations'}`
            : 'No saved coordinates yet';
      }

      if (noCoordsState) {
        noCoordsState.classList.toggle('is-hidden', located.length > 0);
      }

      if (routeSvg) {
        if (located.length >= 2) {
          const pts = located
            .map((j) => {
              const pos = projectCoordinatesToPercent(j.latitude, j.longitude);
              return `${pos.mapX * 10},${pos.mapY * 6}`;
            })
            .join(' L ');
          routeSvg.setAttribute('d', `M ${pts}`);
        } else {
          routeSvg.setAttribute('d', '');
        }
      }

      if (markersLayer) {
        markersLayer.innerHTML = '';
        located.forEach((journey) => {
          const pos = projectCoordinatesToPercent(journey.latitude, journey.longitude);
          const isSelected = journey.id === selectedJourney.id;

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `atlas-marker${isSelected ? ' is-selected' : ''}`;
          btn.style.left = `${pos.mapX}%`;
          btn.style.top = `${pos.mapY}%`;
          btn.setAttribute('data-dest-id', String(journey.id));
          btn.setAttribute('aria-pressed', String(isSelected));
          btn.setAttribute(
            'aria-label',
            `${journey.destination || journey.title} — Open or highlight journey`
          );

          const dot = document.createElement('span');
          dot.className = 'atlas-marker-dot';
          dot.setAttribute('aria-hidden', 'true');

          const label = document.createElement('span');
          label.textContent = journey.destination || journey.title;

          btn.append(dot, label);
          btn.addEventListener('click', () => {
            if (isSelected) {
              window.location.href = `album.html?id=${encodeURIComponent(journey.id)}`;
            } else {
              selectJourney(journey.id);
            }
          });
          markersLayer.appendChild(btn);
        });
      }

      if (unlocatedSection && unlocatedList) {
        unlocatedList.innerHTML = '';
        if (unlocated.length === 0) {
          unlocatedSection.classList.add('is-hidden');
        } else {
          unlocatedSection.classList.remove('is-hidden');
          const chipFrag = document.createDocumentFragment();
          unlocated.forEach((journey) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = `unlocated-chip-btn${
              journey.id === selectedJourney.id ? ' is-selected' : ''
            }`;
            chip.setAttribute('data-unlocated-id', String(journey.id));
            chip.textContent = `${journey.destination || journey.title} (${journey.title})`;
            chip.addEventListener('click', () => selectJourney(journey.id));
            chipFrag.appendChild(chip);
          });
          unlocatedList.appendChild(chipFrag);
        }
      }

      if (collectionGrid) {
        collectionGrid.innerHTML = '';
        const fragment = document.createDocumentFragment();
        visible.forEach((journey) => {
          fragment.appendChild(buildDestinationCard(journey, journey.id === selectedJourney.id));
        });
        collectionGrid.appendChild(fragment);
      }

      if (window.PostcardsUI && typeof window.PostcardsUI.refreshReveal === 'function') {
        window.PostcardsUI.refreshReveal();
      }
    }

    function resetFilters() {
      state.search = '';
      state.journeyId = 'all';
      if (searchInput) searchInput.value = '';
      if (journeySelect) journeySelect.value = 'all';
      render();
    }

    async function loadMapJourneys() {
      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        if (errorMessageEl) {
          errorMessageEl.textContent = 'API client could not be loaded. Please refresh and try again.';
        }
        showSection('error');
        return;
      }

      showSection('loading');

      try {
        const res = await window.PostcardsAPI.get('/journeys?sort=newest');
        state.journeys = res && Array.isArray(res.journeys) ? res.journeys.slice() : [];
        populateJourneyFilter();
        render();
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        if (errorMessageEl) {
          errorMessageEl.textContent =
            (error && error.message) || 'Unable to load your travel map right now.';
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

    if (resetBtn) resetBtn.addEventListener('click', resetFilters);
    if (emptyResetBtn) emptyResetBtn.addEventListener('click', resetFilters);
    if (retryBtn) retryBtn.addEventListener('click', loadMapJourneys);

    if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
      showSection('loading');
      window.PostcardsAuth.onAuthenticated(() => {
        loadMapJourneys();
      });
    } else {
      loadMapJourneys();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTravelMap);
  } else {
    initTravelMap();
  }
})();
