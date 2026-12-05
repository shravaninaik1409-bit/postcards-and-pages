/* ==========================================================================
   Postcards & Pages — Travel Map Logic (Illustrative Sample Data)
   ========================================================================== */

(function () {
  'use strict';

  const SAMPLE_DESTINATIONS = [
    {
      id: 'manali',
      name: 'Manali',
      state: 'Himachal Pradesh',
      country: 'India',
      journeyId: 'manali',
      journeyTitle: 'Mountain Escape',
      date: 'Nov 14 – 19, 2025',
      description:
        'Crisp pine valleys, misty mornings above Solang, and wooden balconies overlooking snow-dusted ridges.',
      image: '../assets/images/journey-mountains.jpg',
      alt: 'Misty cedar valley and alpine cottage in Manali at early morning light',
      lat: 32.2432,
      lng: 77.1892,
      mapX: 56,
      mapY: 18,
    },
    {
      id: 'jaipur',
      name: 'Jaipur',
      state: 'Rajasthan',
      country: 'India',
      journeyId: 'jaipur',
      journeyTitle: 'Streets of Jaipur',
      date: 'Feb 18 – 23, 2025',
      description:
        'Terracotta-pink sandstone facades, quiet courtyards, and warm morning sun spilling down old lanes.',
      image: '../assets/images/journey-streets.jpg',
      alt: 'Quiet sunlit cobblestone street in Jaipur with terracotta walls and potted plants',
      lat: 26.9124,
      lng: 75.7873,
      mapX: 33,
      mapY: 36,
    },
    {
      id: 'mumbai',
      name: 'Mumbai',
      state: 'Maharashtra',
      country: 'India',
      journeyId: 'mumbai',
      journeyTitle: 'A Weekend in the City',
      date: 'Jul 11 – 13, 2025',
      description:
        'Shaded heritage stone arcades, sunlit book stalls, and late afternoon walks beside the Arabian Sea.',
      image: '../assets/images/memory-market.jpg',
      alt: 'Sunlit historic city square with an outdoor vintage book and postcard stall',
      lat: 19.076,
      lng: 72.8777,
      mapX: 21,
      mapY: 57,
    },
    {
      id: 'goa',
      name: 'Goa',
      state: 'Goa',
      country: 'India',
      journeyId: 'goa',
      journeyTitle: 'Coastal Memories',
      date: 'Oct 03 – 08, 2025',
      description:
        'Leaning coconut palms, quiet sandy coves, and amber sunsets reflecting softly along the tide.',
      image: '../assets/images/journey-goa.jpg',
      alt: 'Golden hour sunset over swaying coconut palms and a peaceful Goa beach cove',
      lat: 15.2993,
      lng: 74.124,
      mapX: 36,
      mapY: 71,
    },
    {
      id: 'coorg',
      name: 'Coorg',
      state: 'Karnataka',
      country: 'India',
      journeyId: 'coorg',
      journeyTitle: 'The Quiet Hills',
      date: 'Sep 19 – 22, 2025',
      description:
        'Emerald coffee estates wrapped in morning fog and winding silver-oak trails after gentle rain.',
      image: '../assets/images/journey-coorg.jpg',
      alt: 'Misty green coffee plantation hills and winding forest trail in Coorg',
      lat: 12.3375,
      lng: 75.8069,
      mapX: 69,
      mapY: 67,
    },
    {
      id: 'kerala',
      name: 'Alleppey',
      state: 'Kerala',
      country: 'India',
      journeyId: 'kerala',
      journeyTitle: 'Beyond the Ordinary',
      date: 'Dec 21 – 27, 2024',
      description:
        'Slow wooden boat journeys across glassy palm-fringed backwaters as twilight turns the sky warm.',
      image: '../assets/images/journey-sea.jpg',
      alt: 'Serene backwater inlet with a weathered wooden dock at golden hour',
      lat: 9.4981,
      lng: 76.3388,
      mapX: 54,
      mapY: 86,
    },
  ];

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
      search: '',
      journeyId: 'all',
      selectedId: SAMPLE_DESTINATIONS[0].id,
    };

    // Statistics elements
    const statPlaces = document.getElementById('stat-places');
    const statJourneys = document.getElementById('stat-journeys');
    const statStates = document.getElementById('stat-states');

    // Filter controls
    const searchInput = document.getElementById('map-search');
    const journeySelect = document.getElementById('map-journey-filter');
    const resetBtn = document.getElementById('map-reset-btn');
    const emptyResetBtn = document.getElementById('map-empty-reset');
    const resultsCount = document.getElementById('map-results-count');

    // Map & detail elements
    const markersLayer = document.getElementById('atlas-markers-layer');
    const routeSvg = document.getElementById('atlas-route-path');
    const workspace = document.getElementById('map-workspace');
    const emptyState = document.getElementById('map-empty-state');
    const collectionGrid = document.getElementById('destinations-grid');

    const detailImg = document.getElementById('detail-photo');
    const detailBadge = document.getElementById('detail-country');
    const detailDate = document.getElementById('detail-date');
    const detailTitle = document.getElementById('detail-title');
    const detailState = document.getElementById('detail-state');
    const detailDesc = document.getElementById('detail-description');
    const detailJourney = document.getElementById('detail-journey-name');
    const detailLink = document.getElementById('detail-view-journey');

    // Calculate and display statistics from sample dataset
    if (statPlaces) statPlaces.textContent = String(SAMPLE_DESTINATIONS.length);
    if (statJourneys) {
      statJourneys.textContent = String(new Set(SAMPLE_DESTINATIONS.map((d) => d.journeyId)).size);
    }
    if (statStates) {
      statStates.textContent = String(new Set(SAMPLE_DESTINATIONS.map((d) => d.state)).size);
    }

    // Populate journey filter dropdown
    if (journeySelect) {
      const seen = new Set();
      SAMPLE_DESTINATIONS.forEach((dest) => {
        if (seen.has(dest.journeyId)) return;
        seen.add(dest.journeyId);
        const opt = document.createElement('option');
        opt.value = dest.journeyId;
        opt.textContent = dest.journeyTitle;
        journeySelect.appendChild(opt);
      });
    }

    function getFilteredDestinations() {
      const query = state.search.trim().toLowerCase();
      return SAMPLE_DESTINATIONS.filter((dest) => {
        if (state.journeyId !== 'all' && dest.journeyId !== state.journeyId) {
          return false;
        }
        if (!query) return true;
        return (
          dest.name.toLowerCase().includes(query) ||
          dest.state.toLowerCase().includes(query) ||
          dest.journeyTitle.toLowerCase().includes(query)
        );
      });
    }

    function renderSelectedDetail(dest) {
      if (!dest) return;
      if (detailImg) {
        detailImg.src = dest.image;
        detailImg.alt = dest.alt;
      }
      if (detailBadge) detailBadge.textContent = dest.country;
      if (detailDate) detailDate.textContent = dest.date;
      if (detailTitle) detailTitle.textContent = dest.name;
      if (detailState) detailState.textContent = `${dest.state}, ${dest.country}`;
      if (detailDesc) detailDesc.textContent = dest.description;
      if (detailJourney) detailJourney.textContent = dest.journeyTitle;
      if (detailLink) {
        detailLink.href = `album.html?id=${encodeURIComponent(dest.journeyId)}`;
      }
    }

    function selectDestination(destId) {
      state.selectedId = destId;
      render();
    }

    function buildDestinationCard(dest, isSelected) {
      const card = document.createElement('article');
      card.className = `card card--interactive destination-card${isSelected ? ' is-selected' : ''}`;
      card.tabIndex = 0;
      card.setAttribute('data-dest-card', dest.id);
      card.setAttribute('aria-label', `Select ${dest.name}, ${dest.state} on map`);

      const media = document.createElement('div');
      media.className = 'destination-card-media';
      const img = document.createElement('img');
      img.src = dest.image;
      img.alt = dest.alt;
      img.loading = 'lazy';
      media.appendChild(img);

      const body = document.createElement('div');
      body.className = 'destination-card-body';

      const top = document.createElement('div');
      top.className = 'destination-card-top';
      const stateSpan = document.createElement('span');
      stateSpan.className = 'destination-card-state';
      stateSpan.textContent = dest.state;
      const dateSpan = document.createElement('span');
      dateSpan.textContent = dest.date;
      top.append(stateSpan, dateSpan);

      const title = document.createElement('h3');
      title.className = 'destination-card-title';
      title.textContent = dest.name;

      const journey = document.createElement('p');
      journey.className = 'destination-card-journey';
      journey.textContent = `Journey: ${dest.journeyTitle}`;

      const actions = document.createElement('div');
      actions.className = 'destination-card-actions';

      const selectHint = document.createElement('span');
      selectHint.className = 'text-muted';
      selectHint.style.fontSize = 'var(--text-xs)';
      selectHint.textContent = isSelected ? 'Selected on map' : 'Click to highlight';

      const viewLink = document.createElement('a');
      viewLink.href = `album.html?id=${encodeURIComponent(dest.journeyId)}`;
      viewLink.className = 'btn btn-secondary btn-sm';
      viewLink.textContent = 'View Journey';
      viewLink.addEventListener('click', (event) => event.stopPropagation());

      actions.append(selectHint, viewLink);
      body.append(top, title, journey, actions);
      card.append(media, body);

      card.addEventListener('click', () => selectDestination(dest.id));
      card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectDestination(dest.id);
        }
      });

      return card;
    }

    function render() {
      const visible = getFilteredDestinations();

      if (resultsCount) {
        resultsCount.textContent = `Showing ${visible.length} of ${SAMPLE_DESTINATIONS.length} destinations`;
      }

      if (visible.length === 0) {
        if (workspace) workspace.classList.add('is-hidden');
        if (collectionGrid) collectionGrid.classList.add('is-hidden');
        if (emptyState) emptyState.classList.remove('is-hidden');
        if (markersLayer) markersLayer.innerHTML = '';
        if (collectionGrid) collectionGrid.innerHTML = '';
        return;
      }

      if (emptyState) emptyState.classList.add('is-hidden');
      if (workspace) workspace.classList.remove('is-hidden');
      if (collectionGrid) collectionGrid.classList.remove('is-hidden');

      // Ensure selectedId belongs to visible list
      if (!visible.some((d) => d.id === state.selectedId)) {
        state.selectedId = visible[0].id;
      }
      const selectedDest = visible.find((d) => d.id === state.selectedId) || visible[0];
      renderSelectedDetail(selectedDest);

      // Update illustrative route line SVG path across visible markers
      if (routeSvg) {
        if (visible.length >= 2) {
          const points = visible.map((d) => `${d.mapX * 10},${d.mapY * 6}`).join(' L ');
          routeSvg.setAttribute('d', `M ${points}`);
        } else {
          routeSvg.setAttribute('d', '');
        }
      }

      // Render map markers
      if (markersLayer) {
        markersLayer.innerHTML = '';
        visible.forEach((dest) => {
          const isSelected = dest.id === selectedDest.id;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `atlas-marker${isSelected ? ' is-selected' : ''}`;
          btn.style.left = `${dest.mapX}%`;
          btn.style.top = `${dest.mapY}%`;
          btn.setAttribute('data-dest-id', dest.id);
          btn.setAttribute('aria-pressed', String(isSelected));
          btn.setAttribute('aria-label', `${dest.name}, ${dest.state}`);

          const dot = document.createElement('span');
          dot.className = 'atlas-marker-dot';
          dot.setAttribute('aria-hidden', 'true');

          const label = document.createElement('span');
          label.textContent = dest.name;

          btn.append(dot, label);
          btn.addEventListener('click', () => selectDestination(dest.id));
          markersLayer.appendChild(btn);
        });
      }

      // Render destination cards
      if (collectionGrid) {
        collectionGrid.innerHTML = '';
        const fragment = document.createDocumentFragment();
        visible.forEach((dest) => {
          fragment.appendChild(buildDestinationCard(dest, dest.id === selectedDest.id));
        });
        collectionGrid.appendChild(fragment);
      }
    }

    function resetFilters() {
      state.search = '';
      state.journeyId = 'all';
      if (searchInput) searchInput.value = '';
      if (journeySelect) journeySelect.value = 'all';
      render();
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

    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTravelMap);
  } else {
    initTravelMap();
  }
})();
