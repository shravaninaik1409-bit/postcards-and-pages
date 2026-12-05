/* ==========================================================================
   Postcards & Pages — Individual Journey Album Logic (Sample Data Only)
   ========================================================================== */

(function () {
  'use strict';

  const SAMPLE_ALBUMS = {
    manali: {
      id: 'manali',
      title: 'A Weekend in the Mountains',
      destination: 'Manali, Himachal Pradesh, India',
      dates: '12 June – 15 June 2026',
      description:
        'A little escape into the mountains, surrounded by beautiful views, peaceful mornings and unforgettable moments.',
      note: 'Cedar air & unhurried mornings',
      coverImage: '../assets/images/journey-mountains.jpg',
      coverAlt: 'Misty mountain valley framed by pine trees and a wooden cottage at early morning light',
      memories: [
        {
          id: 'morning-mountains',
          caption: 'Morning in the Mountains',
          location: 'Old Manali Ridge',
          date: '12 June 2026',
          mood: 'Peaceful',
          image: '../assets/images/journey-coorg.jpg',
          alt: 'Misty forested mountain trail winding through tall trees in soft morning light',
          tiltClass: '',
        },
        {
          id: 'peaceful-afternoon',
          caption: 'A Peaceful Afternoon',
          location: 'Naggar Village Café',
          date: '13 June 2026',
          mood: 'Reflective',
          image: '../assets/images/memory-cafe.jpg',
          alt: 'Warm outdoor wooden table with ceramic coffee cup, pastry, and pocket notebook',
          tiltClass: 'photo-frame--tilted-right',
        },
        {
          id: 'streets-stories',
          caption: 'Streets Full of Stories',
          location: 'Vashisht Lane',
          date: '13 June 2026',
          mood: 'Curious',
          image: '../assets/images/journey-streets.jpg',
          alt: 'Quiet sunlit cobblestone lane lined with warm plastered walls and potted plants',
          tiltClass: '',
        },
        {
          id: 'chasing-sunset',
          caption: 'Chasing the Sunset',
          location: 'Beas Riverside Path',
          date: '14 June 2026',
          mood: 'Nostalgic',
          image: '../assets/images/memory-lanterns.jpg',
          alt: 'Twilight dusk along a quiet riverside lane with warm glowing lanterns',
          tiltClass: '',
        },
        {
          id: 'little-moments',
          caption: 'Little Moments Along the Way',
          location: 'Himalayan Foothill Express',
          date: '14 June 2026',
          mood: 'Golden',
          image: '../assets/images/hero-train.jpg',
          alt: 'View from an open vintage wooden train window looking across sunlit green hills and wildflowers',
          tiltClass: 'photo-frame--tilted-left',
        },
        {
          id: 'view-remembering',
          caption: 'A View Worth Remembering',
          location: 'Apple Orchard Stone Wall',
          date: '15 June 2026',
          mood: 'Peaceful',
          image: '../assets/images/memory-bicycle.jpg',
          alt: 'Vintage bicycle with wicker basket resting beside an ivy-draped stone wall in golden afternoon light',
          tiltClass: '',
        },
      ],
    },
  };

  function resolveSampleAlbum() {
    const params = new URLSearchParams(window.location.search);
    const requestedId = params.get('id');
    if (requestedId && SAMPLE_ALBUMS[requestedId]) {
      return SAMPLE_ALBUMS[requestedId];
    }
    return SAMPLE_ALBUMS.manali;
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

  function buildMemoryCard(memory) {
    const figure = document.createElement('figure');
    const tilt = memory.tiltClass ? ` ${memory.tiltClass}` : '';
    figure.className = `photo-frame photo-frame--polaroid memory-card${tilt}`;

    const mediaWrap = document.createElement('div');
    mediaWrap.className = 'photo-frame-media';

    const photoLink = document.createElement('a');
    photoLink.className = 'memory-photo-link';
    photoLink.href = `memory.html?id=${encodeURIComponent(memory.id)}`;
    photoLink.setAttribute('aria-label', `View memory: ${memory.caption}`);

    const img = document.createElement('img');
    img.src = memory.image;
    img.alt = memory.alt;
    img.loading = 'lazy';

    photoLink.appendChild(img);
    mediaWrap.appendChild(photoLink);

    const caption = document.createElement('figcaption');
    caption.className = 'photo-frame-caption';
    caption.textContent = memory.caption;

    const meta = document.createElement('div');
    meta.className = 'photo-frame-meta';

    const locSpan = document.createElement('span');
    locSpan.textContent = memory.location;

    const dateSpan = document.createElement('span');
    dateSpan.textContent = memory.date;

    meta.append(locSpan, dateSpan);

    const footer = document.createElement('div');
    footer.className = 'memory-card-footer';

    if (memory.mood) {
      const moodBadge = document.createElement('span');
      moodBadge.className = 'badge badge--mood';
      moodBadge.textContent = memory.mood;
      footer.appendChild(moodBadge);
    }

    const viewLink = document.createElement('a');
    viewLink.className = 'memory-view-link';
    viewLink.href = `memory.html?id=${encodeURIComponent(memory.id)}`;
    viewLink.textContent = 'View Memory';

    footer.appendChild(viewLink);
    figure.append(mediaWrap, caption, meta, footer);
    return figure;
  }

  function initAlbumPage() {
    initSidebarDrawerSync();

    const album = resolveSampleAlbum();
    const state = {
      search: '',
      mood: 'all',
    };

    // Cover & Breadcrumb elements
    const breadcrumbTitle = document.getElementById('breadcrumb-title');
    const coverImg = document.getElementById('album-cover-img');
    const coverDest = document.getElementById('album-destination');
    const coverDates = document.getElementById('album-dates');
    const coverTitle = document.getElementById('album-title');
    const coverDesc = document.getElementById('album-description');
    const coverCount = document.getElementById('album-photo-count');
    const coverNote = document.getElementById('album-note');
    const editLink = document.getElementById('edit-journey-link');

    if (breadcrumbTitle) breadcrumbTitle.textContent = album.title;
    if (coverImg) {
      coverImg.src = album.coverImage;
      coverImg.alt = album.coverAlt;
    }
    if (coverDest) coverDest.textContent = album.destination;
    if (coverDates) coverDates.textContent = album.dates;
    if (coverTitle) coverTitle.textContent = album.title;
    if (coverDesc) coverDesc.textContent = album.description;
    if (coverCount) {
      coverCount.textContent = `${album.memories.length} photographs`;
    }
    if (coverNote) coverNote.textContent = `“${album.note}”`;
    if (editLink) {
      editLink.href = `create-journey.html?mode=edit&id=${encodeURIComponent(album.id)}`;
    }
    document.title = `${album.title} — Postcards & Pages`;

    // Gallery elements
    const galleryGrid = document.getElementById('album-memories-grid');
    const searchInput = document.getElementById('memory-search');
    const moodFilterContainer = document.getElementById('mood-filters');
    const countLabel = document.getElementById('memories-count');
    const emptySearchState = document.getElementById('album-empty-search');
    const resetFiltersBtn = document.getElementById('reset-album-filters');

    // Delete demonstration modal feedback
    const confirmDemoDeleteBtn = document.getElementById('confirm-demo-delete');
    const demoDeleteBanner = document.getElementById('album-demo-banner');

    if (confirmDemoDeleteBtn) {
      confirmDemoDeleteBtn.addEventListener('click', () => {
        if (window.PostcardsUI && typeof window.PostcardsUI.closeModal === 'function') {
          window.PostcardsUI.closeModal(document.getElementById('delete-journey-modal'));
        }
        if (demoDeleteBanner) {
          demoDeleteBanner.textContent =
            'Demonstration only: no real journey was deleted. Backend deletion will be wired in the API integration phase.';
          demoDeleteBanner.classList.remove('is-hidden');
        }
      });
    }

    // Build Mood filter pills dynamically from available moods
    const moods = Array.from(new Set(album.memories.map((m) => m.mood).filter(Boolean)));
    const moodButtons = [];

    if (moodFilterContainer) {
      moodFilterContainer.innerHTML = '';
      const createMoodBtn = (label, value, active) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `mood-pill${active ? ' is-active' : ''}`;
        btn.setAttribute('data-mood-filter', value);
        btn.setAttribute('aria-pressed', String(active));
        btn.textContent = label;
        btn.addEventListener('click', () => {
          state.mood = value;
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

      const query = state.search.trim().toLowerCase();
      const filtered = album.memories.filter((memory) => {
        if (state.mood !== 'all' && (memory.mood || '').toLowerCase() !== state.mood) {
          return false;
        }
        if (!query) return true;
        return (
          memory.caption.toLowerCase().includes(query) ||
          memory.location.toLowerCase().includes(query)
        );
      });

      if (countLabel) {
        countLabel.textContent = `Showing ${filtered.length} of ${album.memories.length} memories`;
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

    if (searchInput) {
      searchInput.addEventListener('input', (event) => {
        state.search = event.target.value;
        renderMemories();
      });
    }

    if (resetFiltersBtn) {
      resetFiltersBtn.addEventListener('click', () => {
        state.search = '';
        state.mood = 'all';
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

    renderMemories();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAlbumPage);
  } else {
    initAlbumPage();
  }
})();
