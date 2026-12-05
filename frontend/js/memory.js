/* ==========================================================================
   Postcards & Pages — Individual Memory Detail Logic (Sample Data Only)
   ========================================================================== */

(function () {
  'use strict';

  const SAMPLE_JOURNEY = {
    id: 'manali',
    title: 'A Weekend in the Mountains',
  };

  const SAMPLE_MEMORIES = [
    {
      id: 'little-moments',
      title: 'Little Moments Along the Way',
      date: '12 June 2026',
      location: 'Himalayan Foothill Express',
      mood: 'Golden',
      caption: 'Watching wild hills drift slowly past an open carriage window.',
      story:
        'Before even reaching the valley, the train climbed through bends of pine and wild grass. With the wooden window latched open, every mile felt unhurried—warm sunbeams across our notebooks and the quiet hum of rails carrying us toward the hills.',
      tags: ['Train', 'Journey', 'Hills', 'Travel'],
      isFavourite: false,
      image: '../assets/images/hero-train.jpg',
      alt: 'View from an open vintage wooden train window looking across sunlit green hills and wildflowers',
    },
    {
      id: 'morning-mountains',
      title: 'Morning in the Mountains',
      date: '13 June 2026',
      location: 'Solang Valley, Manali',
      mood: 'Peaceful',
      caption: 'Some mornings are too beautiful to rush.',
      story:
        'We woke up early to catch the first light falling over the mountains. The air was cold, the surroundings were quiet, and for a moment everything felt peaceful. It was one of those little moments I wish I could keep forever.',
      tags: ['Mountains', 'Nature', 'Morning', 'Travel'],
      isFavourite: true,
      image: '../assets/images/journey-coorg.jpg',
      alt: 'Misty forested mountain trail winding through tall trees in soft early morning light',
    },
    {
      id: 'peaceful-afternoon',
      title: 'A Peaceful Afternoon',
      date: '13 June 2026',
      location: 'Naggar Village Café',
      mood: 'Reflective',
      caption: 'Warm espresso and unhurried pages in dappled shade.',
      story:
        'After walking down from the cedar ridge, we found a small wooden table tucked under dappled leaf shadows. With a warm cup beside my pocket notebook, I jotted down the names of peaks and small conversations from the morning.',
      tags: ['Cafe', 'Journaling', 'Afternoon', 'Slow Travel'],
      isFavourite: false,
      image: '../assets/images/memory-cafe.jpg',
      alt: 'Sunlit outdoor wooden table with ceramic espresso cup, pastry, and pocket notebook',
    },
    {
      id: 'streets-stories',
      title: 'Streets Full of Stories',
      date: '13 June 2026',
      location: 'Vashisht Lane, Manali',
      mood: 'Curious',
      caption: 'Every weathered doorway felt like a story half-told.',
      story:
        'Wandering away from the main road led us into narrow stone lanes lined with warm plastered walls, potted blossoms, and wooden shutters catching the late afternoon sun. We stayed until the shadows stretched across the cobbles.',
      tags: ['Streets', 'Architecture', 'Walking', 'Local Life'],
      isFavourite: true,
      image: '../assets/images/journey-streets.jpg',
      alt: 'Quiet sunlit cobblestone lane lined with warm plastered walls and potted plants',
    },
    {
      id: 'chasing-sunset',
      title: 'Chasing the Sunset',
      date: '14 June 2026',
      location: 'Beas Riverside Path',
      mood: 'Nostalgic',
      caption: 'Soft lanterns waking along the water as dusk settled in.',
      story:
        'As evening cooled the valley, paper lanterns flickered on along the riverside walk. The sky faded to muted sage and indigo while the water held onto the last golden reflections of the day.',
      tags: ['Sunset', 'Lanterns', 'Evening', 'River'],
      isFavourite: true,
      image: '../assets/images/memory-lanterns.jpg',
      alt: 'Twilight dusk along a quiet riverside lane with warm glowing paper lanterns reflected in water',
    },
    {
      id: 'view-remembering',
      title: 'A View Worth Remembering',
      date: '15 June 2026',
      location: 'Apple Orchard Stone Wall',
      mood: 'Peaceful',
      caption: 'One last slow ride past the garden walls before heading home.',
      story:
        'On our final morning before packing up, we lingered by an ivy-covered stone wall at the edge of an orchard. Nothing hurried us—just quiet light, trailing greenery, and the feeling of wanting to stay one day longer.',
      tags: ['Orchard', 'Morning', 'Bicycles', 'Memories'],
      isFavourite: false,
      image: '../assets/images/memory-bicycle.jpg',
      alt: 'Vintage bicycle with wicker basket resting beside an ivy-draped stone wall in golden light',
    },
  ];

  function resolveMemoryState() {
    const params = new URLSearchParams(window.location.search);
    const idParam = params.get('id');

    if (!idParam) {
      const defaultIdx = SAMPLE_MEMORIES.findIndex((m) => m.id === 'morning-mountains');
      return { index: defaultIdx >= 0 ? defaultIdx : 0, found: true };
    }

    const idx = SAMPLE_MEMORIES.findIndex((m) => m.id === idParam);
    return { index: idx, found: idx !== -1 };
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

  function configurePagerCard(el, targetMemory) {
    if (!el) return;
    const titleEl = el.querySelector('.pager-title');

    if (!targetMemory) {
      el.classList.add('is-disabled');
      el.setAttribute('aria-disabled', 'true');
      el.removeAttribute('href');
      if (titleEl) titleEl.textContent = 'No further entry';
      return;
    }

    el.classList.remove('is-disabled');
    el.removeAttribute('aria-disabled');
    el.href = `memory.html?id=${encodeURIComponent(targetMemory.id)}`;
    if (titleEl) titleEl.textContent = targetMemory.title;
  }

  function initMemoryPage() {
    initSidebarDrawerSync();

    const albumHref = `album.html?id=${encodeURIComponent(SAMPLE_JOURNEY.id)}`;
    document.querySelectorAll('[data-album-link]').forEach((link) => {
      link.href = albumHref;
    });

    const { index, found } = resolveMemoryState();
    const detailView = document.getElementById('memory-detail-view');
    const notFoundView = document.getElementById('memory-not-found');
    const breadcrumbTitle = document.getElementById('breadcrumb-memory-title');

    if (!found) {
      if (detailView) detailView.classList.add('is-hidden');
      if (notFoundView) notFoundView.classList.remove('is-hidden');
      if (breadcrumbTitle) breadcrumbTitle.textContent = 'Memory Not Found';
      document.title = 'Memory Not Found — Postcards & Pages';
      return;
    }

    if (notFoundView) notFoundView.classList.add('is-hidden');
    if (detailView) detailView.classList.remove('is-hidden');

    const memory = { ...SAMPLE_MEMORIES[index] };

    // Populate main presentation
    const photoEl = document.getElementById('memory-photo');
    const frameCaptionEl = document.getElementById('memory-frame-caption');
    const moodEl = document.getElementById('memory-mood');
    const dateBadgeEl = document.getElementById('memory-date');
    const titleEl = document.getElementById('memory-title');
    const locationEl = document.getElementById('memory-location');
    const captionEl = document.getElementById('memory-caption');
    const storyEl = document.getElementById('memory-story');
    const tagsEl = document.getElementById('memory-tags-list');
    const journeyLinkEl = document.getElementById('memory-journey-link');
    const editLinkEl = document.getElementById('edit-memory-link');
    const favBtn = document.getElementById('memory-fav-btn');
    const favBtnLabel = document.getElementById('memory-fav-btn-label');
    const favStatusEl = document.getElementById('memory-fav-status');

    if (breadcrumbTitle) breadcrumbTitle.textContent = memory.title;
    document.title = `${memory.title} — Postcards & Pages`;

    if (photoEl) {
      photoEl.src = memory.image;
      photoEl.alt = memory.alt;
    }
    if (frameCaptionEl) frameCaptionEl.textContent = `${memory.location} · ${memory.date}`;
    if (moodEl) moodEl.textContent = memory.mood;
    if (dateBadgeEl) dateBadgeEl.textContent = memory.date;
    if (titleEl) titleEl.textContent = memory.title;
    if (locationEl) locationEl.textContent = memory.location;
    if (captionEl) captionEl.textContent = `“${memory.caption}”`;
    if (storyEl) storyEl.textContent = memory.story;

    if (journeyLinkEl) {
      journeyLinkEl.textContent = SAMPLE_JOURNEY.title;
      journeyLinkEl.href = albumHref;
    }

    if (editLinkEl) {
      editLinkEl.href = `add-memory.html?mode=edit&id=${encodeURIComponent(memory.id)}&journey=${encodeURIComponent(SAMPLE_JOURNEY.id)}`;
    }

    if (tagsEl) {
      tagsEl.innerHTML = '';
      memory.tags.forEach((tagText, idx) => {
        const span = document.createElement('span');
        span.className = `tag ${idx % 2 === 0 ? 'tag--sage' : 'tag--sand'}`;
        span.textContent = tagText;
        tagsEl.appendChild(span);
      });
    }

    function syncFavouriteUI() {
      if (favBtn) {
        favBtn.classList.toggle('is-saved', memory.isFavourite);
        favBtn.setAttribute('aria-pressed', String(memory.isFavourite));
      }
      if (favBtnLabel) {
        favBtnLabel.textContent = memory.isFavourite ? 'Saved to Favourites' : 'Add to Favourites';
      }
      if (favStatusEl) {
        favStatusEl.textContent = memory.isFavourite ? 'Saved in Favourites' : 'Not in Favourites';
      }
    }

    if (favBtn) {
      favBtn.addEventListener('click', () => {
        memory.isFavourite = !memory.isFavourite;
        syncFavouriteUI();
      });
    }
    syncFavouriteUI();

    // Previous / Next navigation
    const prevLink = document.getElementById('prev-memory-link');
    const nextLink = document.getElementById('next-memory-link');
    configurePagerCard(prevLink, index > 0 ? SAMPLE_MEMORIES[index - 1] : null);
    configurePagerCard(
      nextLink,
      index < SAMPLE_MEMORIES.length - 1 ? SAMPLE_MEMORIES[index + 1] : null
    );

    // Delete demonstration modal confirmation
    const confirmDeleteBtn = document.getElementById('confirm-demo-delete-memory');
    const demoBanner = document.getElementById('memory-demo-banner');

    if (confirmDeleteBtn) {
      confirmDeleteBtn.addEventListener('click', () => {
        if (window.PostcardsUI && typeof window.PostcardsUI.closeModal === 'function') {
          window.PostcardsUI.closeModal(document.getElementById('delete-memory-modal'));
        }
        if (demoBanner) {
          demoBanner.textContent =
            'Demonstration only: no real memory was deleted. Backend deletion will be enabled once API integration is implemented.';
          demoBanner.classList.remove('is-hidden');
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMemoryPage);
  } else {
    initMemoryPage();
  }
})();
