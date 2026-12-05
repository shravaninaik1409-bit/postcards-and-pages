/* ==========================================================================
   Postcards & Pages — Travel Timeline Logic (Sample Data Only)
   ========================================================================== */

(function () {
  'use strict';

  const SAMPLE_TIMELINE_MEMORIES = [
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
      id: 'goa-terrace-morning',
      title: 'Morning Breeze Above the Shore',
      date: '2025-10-04',
      location: 'Fontainhas Coast, Goa',
      journeyName: 'Coastal Memories',
      journeyId: 'goa',
      caption: 'Warm stone terraces overlooking the quiet morning sea.',
      mood: 'Peaceful',
      image: '../assets/images/hero-coast.jpg',
      alt: 'Sunlit limestone terrace framed by olive leaves overlooking a calm sea',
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
      id: 'little-moments',
      title: 'Little Moments Along the Way',
      date: '2026-06-12',
      location: 'Himalayan Foothill Express, Manali',
      journeyName: 'Mountain Escape',
      journeyId: 'manali',
      caption: 'Watching wild hills drift slowly past an open carriage window.',
      mood: 'Golden',
      image: '../assets/images/hero-train.jpg',
      alt: 'View from an open vintage wooden train window looking across sunlit green hills',
    },
    {
      id: 'mumbai-cafe-break',
      title: 'Rainy Espresso & Pocket Notes',
      date: '2025-07-11',
      location: 'Colaba Lane, Mumbai',
      journeyName: 'A Weekend in the City',
      journeyId: 'mumbai',
      caption: 'Writing down the afternoon while monsoon light danced on stone.',
      mood: 'Peaceful',
      image: '../assets/images/memory-cafe.jpg',
      alt: 'Outdoor cafe table with ceramic espresso cup, pastry, and pocket notebook',
    },
    {
      id: 'jaipur-garden-ride',
      title: 'Morning Ride Past Stone Walls',
      date: '2025-02-19',
      location: 'Amer Road, Jaipur',
      journeyName: 'Streets of Jaipur',
      journeyId: 'jaipur',
      caption: 'Trailing greenery and warm limestone before the streets grew busy.',
      mood: 'Adventurous',
      image: '../assets/images/memory-bicycle.jpg',
      alt: 'Vintage bicycle with wicker basket resting beside an ivy-covered stone wall',
    },
  ];

  function parseIsoDate(iso) {
    const [year, month, day] = iso.split('-').map(Number);
    return new Date(year, month - 1, day);
  }

  function formatFullDate(iso) {
    return parseIsoDate(iso).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  function formatMonthYear(iso) {
    return parseIsoDate(iso).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }

  function getYear(iso) {
    return iso.slice(0, 4);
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

  function buildTimelineEntry(memory, sideIndex) {
    const wrapper = document.createElement('div');
    const sideClass = sideIndex % 2 === 0 ? 'timeline-entry--left' : 'timeline-entry--right';
    wrapper.className = `timeline-entry ${sideClass}`;

    const memoryHref = `memory.html?id=${encodeURIComponent(memory.id)}`;

    const card = document.createElement('article');
    card.className = 'timeline-card paper-grain';
    card.tabIndex = 0;
    card.setAttribute('aria-label', `${memory.title} — ${formatFullDate(memory.date)}`);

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

    const img = document.createElement('img');
    img.src = memory.image;
    img.alt = memory.alt;
    img.loading = 'lazy';
    media.appendChild(img);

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
    dateSpan.textContent = formatFullDate(memory.date);

    const journeySpan = document.createElement('span');
    journeySpan.className = 'timeline-card-journey';
    journeySpan.textContent = memory.journeyName;

    top.append(dateSpan, journeySpan);

    const title = document.createElement('h2');
    title.className = 'timeline-card-title';
    title.textContent = memory.title;

    const caption = document.createElement('p');
    caption.className = 'timeline-card-caption';
    caption.textContent = memory.caption;

    const footer = document.createElement('div');
    footer.className = 'timeline-card-footer';

    const locationTag = document.createElement('span');
    locationTag.className = 'tag tag--sage';
    locationTag.textContent = memory.location;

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

    // Sort chronologically, newest first
    const sortedMemories = [...SAMPLE_TIMELINE_MEMORIES].sort((a, b) =>
      b.date.localeCompare(a.date)
    );

    const state = {
      search: '',
      journeyId: 'all',
      year: 'all',
    };

    // Summary stats
    const totalEl = document.getElementById('stat-total-memories');
    const journeysEl = document.getElementById('stat-journeys-count');
    const yearsEl = document.getElementById('stat-years-count');

    if (totalEl) totalEl.textContent = String(sortedMemories.length);
    if (journeysEl) {
      journeysEl.textContent = String(new Set(sortedMemories.map((m) => m.journeyId)).size);
    }
    if (yearsEl) {
      yearsEl.textContent = String(new Set(sortedMemories.map((m) => getYear(m.date))).size);
    }

    // Controls
    const searchInput = document.getElementById('timeline-search');
    const journeySelect = document.getElementById('timeline-journey-filter');
    const yearSelect = document.getElementById('timeline-year-filter');
    const resetBtn = document.getElementById('timeline-reset-btn');
    const emptyResetBtn = document.getElementById('timeline-empty-reset');
    const resultsCount = document.getElementById('timeline-results-count');
    const track = document.getElementById('timeline-track');
    const emptyState = document.getElementById('timeline-empty-state');

    // Populate journey & year filters dynamically
    if (journeySelect) {
      const seenJourneys = new Map();
      sortedMemories.forEach((m) => {
        if (!seenJourneys.has(m.journeyId)) seenJourneys.set(m.journeyId, m.journeyName);
      });
      seenJourneys.forEach((name, id) => {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = name;
        journeySelect.appendChild(opt);
      });
    }

    if (yearSelect) {
      const years = Array.from(new Set(sortedMemories.map((m) => getYear(m.date)))).sort((a, b) =>
        b.localeCompare(a)
      );
      years.forEach((yr) => {
        const opt = document.createElement('option');
        opt.value = yr;
        opt.textContent = yr;
        yearSelect.appendChild(opt);
      });
    }

    function getFilteredMemories() {
      const query = state.search.trim().toLowerCase();
      return sortedMemories.filter((m) => {
        if (state.journeyId !== 'all' && m.journeyId !== state.journeyId) return false;
        if (state.year !== 'all' && getYear(m.date) !== state.year) return false;
        if (!query) return true;
        return (
          m.title.toLowerCase().includes(query) ||
          m.location.toLowerCase().includes(query)
        );
      });
    }

    function render() {
      if (!track) return;
      track.innerHTML = '';

      const visible = getFilteredMemories();

      if (resultsCount) {
        resultsCount.textContent = `Showing ${visible.length} of ${sortedMemories.length} memories`;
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
        const periodLabel = formatMonthYear(memory.date);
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

    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTimelinePage);
  } else {
    initTimelinePage();
  }
})();
