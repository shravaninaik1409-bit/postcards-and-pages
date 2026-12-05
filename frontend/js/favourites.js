/* ==========================================================================
   Postcards & Pages — Favourites Page Logic (Sample Data Only)
   ========================================================================== */

(function () {
  'use strict';

  const INITIAL_FAVOURITES = [
    {
      id: 'chasing-sunset',
      title: 'Chasing the Sunset',
      date: '2026-06-14',
      location: 'Beas Riverside Path, Manali',
      journeyName: 'Mountain Escape',
      journeyId: 'manali',
      caption: 'Soft lanterns waking along the water as dusk settled in.',
      mood: 'Nostalgic',
      image: '../assets/images/memory-lanterns.jpg',
      alt: 'Twilight dusk along a riverside lane with warm glowing paper lanterns',
    },
    {
      id: 'morning-mountains',
      title: 'Morning in the Mountains',
      date: '2026-06-13',
      location: 'Solang Valley, Manali',
      journeyName: 'Mountain Escape',
      journeyId: 'manali',
      caption: 'Some mornings are too beautiful to rush.',
      mood: 'Peaceful',
      image: '../assets/images/journey-mountains.jpg',
      alt: 'Misty alpine mountain valley with pine forest and timber cabin at morning light',
    },
    {
      id: 'goa-cove-sunset',
      title: 'Amber Tide at Palolem',
      date: '2025-10-06',
      location: 'Palolem Cove, Goa',
      journeyName: 'Coastal Memories',
      journeyId: 'goa',
      caption: 'Coconut palms leaning quietly into a golden Konkan dusk.',
      mood: 'Happy',
      image: '../assets/images/journey-goa.jpg',
      alt: 'Golden hour sunset over swaying coconut palms and a peaceful Goa beach cove',
    },
    {
      id: 'coorg-misty-trails',
      title: 'Walking Through Coffee Mist',
      date: '2025-09-20',
      location: 'Madikeri Ridge, Coorg',
      journeyName: 'The Quiet Hills',
      journeyId: 'coorg',
      caption: 'Rain-washed silver oaks and soft fog along the hill path.',
      mood: 'Reflective',
      image: '../assets/images/journey-coorg.jpg',
      alt: 'Misty emerald coffee plantation hills and winding forest trail in Coorg',
    },
    {
      id: 'mumbai-bookstalls',
      title: 'Afternoon by the Book Stalls',
      date: '2025-07-12',
      location: 'Kala Ghoda, Mumbai',
      journeyName: 'A Weekend in the City',
      journeyId: 'mumbai',
      caption: 'Old paperbacks and sunlit awnings tucked away from city noise.',
      mood: 'Curious',
      image: '../assets/images/memory-market.jpg',
      alt: 'Sunlit outdoor vintage book and antique paper stall in a quiet square',
    },
    {
      id: 'streets-stories',
      title: 'Streets Full of Stories',
      date: '2025-02-20',
      location: 'Old Walled City, Jaipur',
      journeyName: 'Streets of Jaipur',
      journeyId: 'jaipur',
      caption: 'Terracotta-pink walls and quiet doorways bathed in morning light.',
      mood: 'Curious',
      image: '../assets/images/journey-streets.jpg',
      alt: 'Quiet sunlit historic street lined with warm ochre and terracotta walls',
    },
    {
      id: 'kerala-backwater-dock',
      title: 'Quiet Waters at Dusk',
      date: '2024-12-23',
      location: 'Alleppey Backwaters, Kerala',
      journeyName: 'Beyond the Ordinary',
      journeyId: 'kerala',
      caption: 'Timber docks and warm sky reflections before nightfall.',
      mood: 'Nostalgic',
      image: '../assets/images/journey-sea.jpg',
      alt: 'Serene calm backwaters with a weathered wooden dock at golden sunset',
    },
  ];

  function formatDisplayDate(iso) {
    const [year, month, day] = iso.split('-').map(Number);
    const d = new Date(year, month - 1, day);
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
    figure.setAttribute('data-fav-card', memory.id);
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

    const img = document.createElement('img');
    img.src = memory.image;
    img.alt = memory.alt;
    img.loading = 'lazy';
    media.appendChild(img);

    const heartBtn = document.createElement('button');
    heartBtn.type = 'button';
    heartBtn.className = 'fav-heart-btn';
    heartBtn.setAttribute('data-remove-fav', memory.id);
    heartBtn.setAttribute('aria-pressed', 'true');
    heartBtn.setAttribute('aria-label', `Remove ${memory.title} from favourites`);
    heartBtn.title = 'Remove from Favourites';
    heartBtn.appendChild(createHeartSvg());
    heartBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      onRemove(memory.id);
    });
    heartBtn.addEventListener('keydown', (event) => event.stopPropagation());
    media.appendChild(heartBtn);

    if (memory.mood) {
      const moodBadge = document.createElement('span');
      moodBadge.className = 'badge badge--mood fav-mood-badge';
      moodBadge.textContent = memory.mood;
      media.appendChild(moodBadge);
    }

    const top = document.createElement('div');
    top.className = 'fav-card-top';

    const dateSpan = document.createElement('span');
    dateSpan.className = 'fav-card-date';
    dateSpan.textContent = formatDisplayDate(memory.date);

    const journeySpan = document.createElement('span');
    journeySpan.className = 'fav-card-journey';
    journeySpan.textContent = memory.journeyName;

    top.append(dateSpan, journeySpan);

    const title = document.createElement('h2');
    title.className = 'fav-card-title';
    title.textContent = memory.title;

    const caption = document.createElement('p');
    caption.className = 'fav-card-caption';
    caption.textContent = memory.caption;

    const footer = document.createElement('div');
    footer.className = 'fav-card-footer';

    const locTag = document.createElement('span');
    locTag.className = 'tag tag--sage';
    locTag.textContent = memory.location;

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
      favourites: INITIAL_FAVOURITES.map((item) => ({ ...item })),
      search: '',
      journeyId: 'all',
      mood: 'all',
      sort: 'newest',
    };

    // Stat & feedback elements
    const totalStatEl = document.getElementById('stat-fav-total');
    const journeysStatEl = document.getElementById('stat-fav-journeys');
    const recentStatEl = document.getElementById('stat-fav-recent');
    const feedbackBanner = document.getElementById('fav-feedback-banner');

    // Toolbar & gallery elements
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

    function populateFilterOptions() {
      if (journeySelect) {
        const current = state.journeyId;
        journeySelect.innerHTML = '<option value="all">All Journeys</option>';
        const seen = new Map();
        state.favourites.forEach((m) => {
          if (!seen.has(m.journeyId)) seen.set(m.journeyId, m.journeyName);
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
        journeysStatEl.textContent = String(new Set(state.favourites.map((m) => m.journeyId)).size);
      }
      if (recentStatEl) {
        if (count === 0) {
          recentStatEl.textContent = '—';
        } else {
          const newest = [...state.favourites].sort((a, b) => b.date.localeCompare(a.date))[0];
          recentStatEl.textContent = formatDisplayDate(newest.date);
        }
      }
    }

    function getFilteredAndSorted() {
      const query = state.search.trim().toLowerCase();
      const filtered = state.favourites.filter((m) => {
        if (state.journeyId !== 'all' && m.journeyId !== state.journeyId) return false;
        if (state.mood !== 'all' && (m.mood || '').toLowerCase() !== state.mood) return false;
        if (!query) return true;
        return (
          m.title.toLowerCase().includes(query) ||
          m.location.toLowerCase().includes(query)
        );
      });

      return filtered.sort((a, b) => {
        if (state.sort === 'oldest') return a.date.localeCompare(b.date);
        return b.date.localeCompare(a.date);
      });
    }

    function showRemovalMessage(title) {
      if (!feedbackBanner) return;
      feedbackBanner.textContent = `"${title}" was removed from your favourites (frontend demonstration only).`;
      feedbackBanner.className = 'alert alert--info';
    }

    function removeFavourite(memoryId) {
      const idx = state.favourites.findIndex((m) => m.id === memoryId);
      if (idx === -1) return;
      const [removed] = state.favourites.splice(idx, 1);
      populateFilterOptions();
      showRemovalMessage(removed.title);
      render();
    }

    function render() {
      updateSummaryStats();
      if (!grid) return;
      grid.innerHTML = '';

      if (state.favourites.length === 0) {
        if (toolbar) toolbar.classList.add('is-hidden');
        grid.classList.add('is-hidden');
        if (emptySearchState) emptySearchState.classList.add('is-hidden');
        if (emptyAllState) emptyAllState.classList.remove('is-hidden');
        return;
      }

      if (toolbar) toolbar.classList.remove('is-hidden');
      if (emptyAllState) emptyAllState.classList.add('is-hidden');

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

    populateFilterOptions();
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFavouritesPage);
  } else {
    initFavouritesPage();
  }
})();
