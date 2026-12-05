/* ==========================================================================
   Postcards & Pages — Journey Albums Interactions (Sample Data)
   ========================================================================== */

(function () {
  'use strict';

  const SAMPLE_JOURNEYS = [
    {
      id: 'manali',
      title: 'Mountain Escape',
      destination: 'Manali, India',
      dateRange: 'Nov 14 – 19, 2025',
      sortDate: '2025-11-14',
      photoCount: 38,
      isRecent: true,
      isFavourite: true,
      tagClass: 'tag--sage',
      note: 'Cedar mist & chai on wooden balconies',
      image: '../assets/images/journey-mountains.jpg',
      alt: 'Misty pine valley and distant mountain peaks with a timber cottage at morning light',
    },
    {
      id: 'goa',
      title: 'Coastal Memories',
      destination: 'Goa, India',
      dateRange: 'Oct 03 – 08, 2025',
      sortDate: '2025-10-03',
      photoCount: 52,
      isRecent: true,
      isFavourite: true,
      tagClass: 'tag--terracotta',
      note: 'Palm shadows & amber evenings by the tide',
      image: '../assets/images/journey-goa.jpg',
      alt: 'Golden hour sunset over swaying coconut palms and a quiet sandy cove in Goa',
    },
    {
      id: 'coorg',
      title: 'The Quiet Hills',
      destination: 'Coorg, India',
      dateRange: 'Sep 19 – 22, 2025',
      sortDate: '2025-09-19',
      photoCount: 41,
      isRecent: true,
      isFavourite: false,
      tagClass: 'tag--sage',
      note: 'Rain-washed coffee trails & quiet mornings',
      image: '../assets/images/journey-coorg.jpg',
      alt: 'Misty emerald coffee estate hills and winding trail through tall trees in Coorg',
    },
    {
      id: 'mumbai',
      title: 'A Weekend in the City',
      destination: 'Mumbai, India',
      dateRange: 'Jul 11 – 13, 2025',
      sortDate: '2025-07-11',
      photoCount: 29,
      isRecent: false,
      isFavourite: false,
      tagClass: 'tag--sand',
      note: 'Afternoon light through quiet bookstalls & heritage squares',
      image: '../assets/images/memory-market.jpg',
      alt: 'Sunlit historic city square with an outdoor book and paper stall under warm shade',
    },
    {
      id: 'jaipur',
      title: 'Streets of Jaipur',
      destination: 'Jaipur, India',
      dateRange: 'Feb 18 – 23, 2025',
      sortDate: '2025-02-18',
      photoCount: 64,
      isRecent: false,
      isFavourite: true,
      tagClass: 'tag--terracotta',
      note: 'Warm terracotta walls in quiet morning light',
      image: '../assets/images/journey-streets.jpg',
      alt: 'Quiet sunlit historic lane with warm ochre and terracotta walls and potted plants',
    },
    {
      id: 'kerala',
      title: 'Beyond the Ordinary',
      destination: 'Kerala, India',
      dateRange: 'Dec 21 – 27, 2024',
      sortDate: '2024-12-21',
      photoCount: 73,
      isRecent: false,
      isFavourite: true,
      tagClass: 'tag--sage',
      note: 'Slow waters & wooden boats at golden hour',
      image: '../assets/images/journey-sea.jpg',
      alt: 'Serene calm waters with a weathered wooden boat dock reflecting golden sunset light',
    },
  ];

  const state = {
    search: '',
    filter: 'all',
    sort: 'newest',
    journeys: SAMPLE_JOURNEYS.map((item) => ({ ...item })),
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

  function buildAlbumCard(journey, onToggleFavourite) {
    const article = document.createElement('article');
    article.className = 'album-cover';

    const media = document.createElement('div');
    media.className = 'album-cover-media';

    const img = document.createElement('img');
    img.src = journey.image;
    img.alt = journey.alt;
    img.loading = 'lazy';
    media.appendChild(img);

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = `album-fav-btn${journey.isFavourite ? ' is-favourite' : ''}`;
    favBtn.setAttribute('aria-pressed', String(journey.isFavourite));
    favBtn.setAttribute(
      'aria-label',
      journey.isFavourite
        ? `Remove ${journey.title} from favourites`
        : `Add ${journey.title} to favourites`
    );
    favBtn.title = journey.isFavourite ? 'Saved to Favourites' : 'Mark as Favourite';
    favBtn.appendChild(createHeartSvg());
    favBtn.addEventListener('click', () => onToggleFavourite(journey.id));
    media.appendChild(favBtn);

    const body = document.createElement('div');
    body.className = 'album-cover-body';

    const topRow = document.createElement('div');
    topRow.className = 'album-cover-top-row';

    const destTag = document.createElement('span');
    destTag.className = `tag ${journey.tagClass}`;
    destTag.textContent = journey.destination;

    const dateSpan = document.createElement('span');
    dateSpan.className = 'album-cover-meta';
    dateSpan.textContent = journey.dateRange;

    topRow.append(destTag, dateSpan);

    const title = document.createElement('h2');
    title.className = 'album-cover-title';
    title.textContent = journey.title;

    const note = document.createElement('p');
    note.className = 'album-cover-note';
    note.textContent = `“${journey.note}”`;

    const footer = document.createElement('div');
    footer.className = 'album-cover-footer';

    const count = document.createElement('span');
    count.className = 'album-photo-count';
    count.textContent = `${journey.photoCount} photographs`;

    const openLink = document.createElement('a');
    openLink.href = `album.html?id=${encodeURIComponent(journey.id)}`;
    openLink.className = 'btn btn-secondary btn-sm';
    openLink.textContent = 'Open Album';

    footer.append(count, openLink);
    body.append(topRow, title, note, footer);
    article.append(media, body);

    return article;
  }

  function getFilteredAndSortedJourneys() {
    const query = state.search.trim().toLowerCase();

    const filtered = state.journeys.filter((journey) => {
      if (state.filter === 'recent' && !journey.isRecent) return false;
      if (state.filter === 'favourites' && !journey.isFavourite) return false;

      if (!query) return true;
      return (
        journey.title.toLowerCase().includes(query) ||
        journey.destination.toLowerCase().includes(query)
      );
    });

    return filtered.sort((a, b) => {
      if (state.sort === 'oldest') {
        return a.sortDate.localeCompare(b.sortDate);
      }
      if (state.sort === 'alphabetical') {
        return a.title.localeCompare(b.title);
      }
      return b.sortDate.localeCompare(a.sortDate);
    });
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

  function initJourneysPage() {
    initSidebarDrawerSync();

    const grid = document.getElementById('journeys-grid');
    const searchInput = document.getElementById('journey-search');
    const sortSelect = document.getElementById('journey-sort');
    const filterButtons = Array.from(document.querySelectorAll('[data-filter]'));
    const resultsCount = document.getElementById('results-count');
    const emptySearchState = document.getElementById('empty-search-state');
    const emptyJourneysState = document.getElementById('empty-journeys-state');
    const resetBtn = document.getElementById('reset-filters-btn');
    const toolbar = document.getElementById('journeys-toolbar');

    if (!grid) return;

    const toggleFavourite = (journeyId) => {
      const target = state.journeys.find((j) => j.id === journeyId);
      if (!target) return;
      target.isFavourite = !target.isFavourite;
      render();
    };

    function render() {
      grid.innerHTML = '';

      if (state.journeys.length === 0) {
        if (toolbar) toolbar.classList.add('is-hidden');
        grid.classList.add('is-hidden');
        if (emptySearchState) emptySearchState.classList.add('is-hidden');
        if (emptyJourneysState) emptyJourneysState.classList.remove('is-hidden');
        return;
      }

      if (toolbar) toolbar.classList.remove('is-hidden');
      if (emptyJourneysState) emptyJourneysState.classList.add('is-hidden');

      const visible = getFilteredAndSortedJourneys();

      if (resultsCount) {
        resultsCount.textContent = `Showing ${visible.length} of ${state.journeys.length} ${
          state.journeys.length === 1 ? 'journey' : 'journeys'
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
      visible.forEach((journey) => {
        fragment.appendChild(buildAlbumCard(journey, toggleFavourite));
      });
      grid.appendChild(fragment);
    }

    if (searchInput) {
      searchInput.addEventListener('input', (event) => {
        state.search = event.target.value;
        render();
      });
    }

    filterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filter = btn.getAttribute('data-filter') || 'all';
        filterButtons.forEach((item) => {
          const isActive = item === btn;
          item.classList.toggle('is-active', isActive);
          item.setAttribute('aria-pressed', String(isActive));
        });
        render();
      });
    });

    if (sortSelect) {
      sortSelect.addEventListener('change', (event) => {
        state.sort = event.target.value;
        render();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.search = '';
        state.filter = 'all';
        state.sort = 'newest';
        if (searchInput) searchInput.value = '';
        if (sortSelect) sortSelect.value = 'newest';
        filterButtons.forEach((btn) => {
          const isAll = btn.getAttribute('data-filter') === 'all';
          btn.classList.toggle('is-active', isAll);
          btn.setAttribute('aria-pressed', String(isAll));
        });
        render();
        if (searchInput) searchInput.focus();
      });
    }

    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initJourneysPage);
  } else {
    initJourneysPage();
  }
})();
