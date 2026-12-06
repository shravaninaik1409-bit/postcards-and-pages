/* ==========================================================================
   Postcards & Pages — Individual Memory Detail Integration (MySQL + Express API)
   ========================================================================== */

(function () {
  'use strict';

  function parsePositiveIntId(rawId) {
    if (typeof rawId !== 'string' || !/^[1-9]\d*$/.test(rawId.trim())) {
      return null;
    }
    const num = Number(rawId.trim());
    if (!Number.isSafeInteger(num) || num <= 0 || num > 4294967295) {
      return null;
    }
    return num;
  }

  function formatCalendarDate(isoDate) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
    if (!match) return '';
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  function formatJourneyDisplay(journey) {
    if (!journey) return 'Journey Album';
    const parts = [];
    [journey.destination, journey.state, journey.country].forEach((raw) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      if (!parts.some((p) => p.toLowerCase() === clean.toLowerCase())) {
        parts.push(clean);
      }
    });
    return parts.length > 0 ? `${journey.title} — ${parts.join(', ')}` : journey.title;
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

    if (!targetMemory || !targetMemory.id) {
      el.classList.add('is-disabled');
      el.setAttribute('aria-disabled', 'true');
      el.removeAttribute('href');
      if (titleEl) titleEl.textContent = 'No further entry';
      return;
    }

    el.classList.remove('is-disabled');
    el.removeAttribute('aria-disabled');
    el.href = `memory.html?id=${encodeURIComponent(targetMemory.id)}`;
    if (titleEl) titleEl.textContent = targetMemory.title || 'Untitled Memory';
  }

  function initMemoryPage() {
    initSidebarDrawerSync();

    const params = new URLSearchParams(window.location.search);
    const memoryId = parsePositiveIntId(params.get('id') || '');

    // Page-level views
    const loadingState = document.getElementById('memory-loading-state');
    const errorState = document.getElementById('memory-error-state');
    const errorMessageEl = document.getElementById('memory-error-message');
    const retryBtn = document.getElementById('memory-retry-btn');
    const notFoundView = document.getElementById('memory-not-found');
    const detailView = document.getElementById('memory-detail-view');
    const statusBanner = document.getElementById('memory-status-banner');

    // Breadcrumb & header elements
    const breadcrumbAlbumLink = document.getElementById('breadcrumb-album-link');
    const breadcrumbTitle = document.getElementById('breadcrumb-memory-title');

    // Hero photo & multi-photo gallery elements
    const photoEl = document.getElementById('memory-photo');
    const photoPlaceholderEl = document.getElementById('memory-photo-placeholder');
    const placeholderTitleEl = document.getElementById('memory-placeholder-title');
    const frameCaptionEl = document.getElementById('memory-frame-caption');
    const galleryStripEl = document.getElementById('memory-gallery-strip');
    const galleryCountEl = document.getElementById('memory-gallery-count');
    const thumbsRowEl = document.getElementById('memory-thumbs-row');

    // Detail fields
    const moodEl = document.getElementById('memory-mood');
    const dateBadgeEl = document.getElementById('memory-date');
    const titleEl = document.getElementById('memory-title');
    const locationEl = document.getElementById('memory-location');
    const captionEl = document.getElementById('memory-caption');
    const storyEl = document.getElementById('memory-story');
    const tagsEl = document.getElementById('memory-tags-list');
    const journeyLinkEl = document.getElementById('memory-journey-link');
    const editLinkEl = document.getElementById('edit-memory-link');

    // Favourite & Delete controls
    const favBtn = document.getElementById('memory-fav-btn');
    const favBtnLabel = document.getElementById('memory-fav-btn-label');
    const favStatusEl = document.getElementById('memory-fav-status');
    const confirmDeleteBtn = document.getElementById('confirm-delete-memory-btn');
    const deleteErrorEl = document.getElementById('delete-memory-error');
    const prevLink = document.getElementById('prev-memory-link');
    const nextLink = document.getElementById('next-memory-link');

    let loadedMemory = null;
    let activePhotoIndex = 0;
    let isUpdatingFavourite = false;
    let isDeleting = false;

    function showSection(target) {
      if (loadingState) loadingState.classList.toggle('is-hidden', target !== 'loading');
      if (errorState) errorState.classList.toggle('is-hidden', target !== 'error');
      if (notFoundView) notFoundView.classList.toggle('is-hidden', target !== 'not-found');
      if (detailView) detailView.classList.toggle('is-hidden', target !== 'detail');
    }

    function clearStatusBanner() {
      if (!statusBanner) return;
      statusBanner.textContent = '';
      statusBanner.className = 'alert is-hidden';
    }

    function showStatusBanner(type, message) {
      if (!statusBanner) return;
      statusBanner.textContent = message;
      statusBanner.className = `alert alert--${type}`;
    }

    function showHeroPlaceholder(titleText) {
      if (photoEl) {
        photoEl.hidden = true;
        photoEl.removeAttribute('src');
      }
      if (placeholderTitleEl) {
        placeholderTitleEl.textContent = titleText || 'Journal Entry';
      }
      if (photoPlaceholderEl) {
        photoPlaceholderEl.classList.remove('is-hidden');
      }
    }

    function selectGalleryPhoto(index) {
      if (!loadedMemory) return;
      const photos = Array.isArray(loadedMemory.photos) ? loadedMemory.photos : [];
      if (photos.length === 0) {
        showHeroPlaceholder(loadedMemory.title);
        return;
      }

      const safeIdx = index >= 0 && index < photos.length ? index : 0;
      activePhotoIndex = safeIdx;
      const photo = photos[safeIdx];
      const resolvedUrl =
        window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
          ? window.PostcardsAPI.resolveMediaUrl(photo.filePath)
          : '';

      if (photoEl && resolvedUrl) {
        if (photoPlaceholderEl) photoPlaceholderEl.classList.add('is-hidden');
        photoEl.alt = photo.originalName
          ? `${loadedMemory.title} — ${photo.originalName}`
          : loadedMemory.title || 'Memory photograph';
        photoEl.onerror = () => showHeroPlaceholder(loadedMemory.title);
        photoEl.src = resolvedUrl;
        photoEl.hidden = false;
      } else {
        showHeroPlaceholder(loadedMemory.title);
      }

      if (galleryCountEl) {
        galleryCountEl.textContent = `${photos.length} ${
          photos.length === 1 ? 'photograph' : 'photographs'
        } · Viewing ${safeIdx + 1} of ${photos.length}`;
      }

      if (thumbsRowEl) {
        Array.from(thumbsRowEl.children).forEach((btn, idx) => {
          const isActive = idx === safeIdx;
          btn.classList.toggle('is-active', isActive);
          btn.setAttribute('aria-pressed', String(isActive));
        });
      }
    }

    function renderGallery(memory) {
      const photos = Array.isArray(memory.photos) ? memory.photos : [];
      if (thumbsRowEl) thumbsRowEl.innerHTML = '';

      if (photos.length === 0) {
        if (galleryStripEl) galleryStripEl.classList.add('is-hidden');
        showHeroPlaceholder(memory.title);
        return;
      }

      selectGalleryPhoto(0);

      if (!galleryStripEl || !thumbsRowEl) return;
      if (photos.length <= 1) {
        galleryStripEl.classList.add('is-hidden');
        return;
      }

      galleryStripEl.classList.remove('is-hidden');
      const fragment = document.createDocumentFragment();

      photos.forEach((photo, idx) => {
        const thumbUrl =
          window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
            ? window.PostcardsAPI.resolveMediaUrl(photo.filePath)
            : '';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `memory-thumb-btn${idx === 0 ? ' is-active' : ''}`;
        btn.setAttribute('aria-pressed', String(idx === 0));
        btn.setAttribute('aria-label', `View photograph ${idx + 1} of ${photos.length}`);
        btn.addEventListener('click', () => selectGalleryPhoto(idx));

        if (thumbUrl) {
          const img = document.createElement('img');
          img.src = thumbUrl;
          img.alt = photo.originalName || `${memory.title} photograph ${idx + 1}`;
          img.loading = 'lazy';
          img.onerror = () => {
            img.onerror = null;
            btn.textContent = `#${idx + 1}`;
          };
          btn.appendChild(img);
        } else {
          btn.textContent = `#${idx + 1}`;
        }

        fragment.appendChild(btn);
      });

      thumbsRowEl.appendChild(fragment);
    }

    function syncFavouriteUI() {
      if (!loadedMemory) return;
      const isFav = Boolean(loadedMemory.isFavourite);
      if (favBtn) {
        favBtn.classList.toggle('is-saved', isFav);
        favBtn.setAttribute('aria-pressed', String(isFav));
      }
      if (favBtnLabel) {
        favBtnLabel.textContent = isFav ? 'Saved to Favourites' : 'Add to Favourites';
      }
      if (favStatusEl) {
        favStatusEl.textContent = isFav ? 'Saved in Favourites' : 'Not in Favourites';
      }
    }

    function renderMemory(memory) {
      loadedMemory = memory;
      const journey = memory.journey || {
        id: memory.journeyId,
        title: memory.journeyTitle || 'Journey Album',
      };
      const albumHref = `album.html?id=${encodeURIComponent(journey.id)}`;
      const formattedDate = formatCalendarDate(memory.memoryDate) || memory.memoryDate || '';

      document.title = `${memory.title} — Postcards & Pages`;
      if (breadcrumbTitle) breadcrumbTitle.textContent = memory.title;
      if (breadcrumbAlbumLink) breadcrumbAlbumLink.textContent = journey.title || 'Journey Album';
      document.querySelectorAll('[data-album-link]').forEach((link) => {
        link.href = albumHref;
      });

      if (moodEl) {
        if (memory.mood) {
          moodEl.textContent = memory.mood;
          moodEl.classList.remove('is-hidden');
        } else {
          moodEl.textContent = '';
          moodEl.classList.add('is-hidden');
        }
      }

      if (dateBadgeEl) dateBadgeEl.textContent = formattedDate;
      if (titleEl) titleEl.textContent = memory.title || '';
      if (locationEl) locationEl.textContent = memory.locationName || '';
      if (frameCaptionEl) {
        frameCaptionEl.textContent = [memory.locationName, formattedDate].filter(Boolean).join(' · ');
      }
      if (captionEl) captionEl.textContent = memory.shortCaption ? `“${memory.shortCaption}”` : '';

      if (storyEl) {
        storyEl.textContent = memory.story
          ? memory.story
          : 'No extended story was written for this memory yet.';
      }

      if (journeyLinkEl) {
        journeyLinkEl.textContent = formatJourneyDisplay(journey);
        journeyLinkEl.href = albumHref;
      }

      if (editLinkEl) {
        editLinkEl.href = `add-memory.html?mode=edit&id=${encodeURIComponent(memory.id)}`;
      }

      if (tagsEl) {
        tagsEl.innerHTML = '';
        const tags = Array.isArray(memory.tags) ? memory.tags : [];
        if (tags.length === 0) {
          const emptySpan = document.createElement('span');
          emptySpan.className = 'text-muted';
          emptySpan.textContent = 'No tags added';
          tagsEl.appendChild(emptySpan);
        } else {
          tags.forEach((tagText, idx) => {
            const label = typeof tagText === 'string' ? tagText : tagText && tagText.name;
            if (!label) return;
            const span = document.createElement('span');
            span.className = `tag ${idx % 2 === 0 ? 'tag--sage' : 'tag--sand'}`;
            span.textContent = label;
            tagsEl.appendChild(span);
          });
        }
      }

      renderGallery(memory);
      syncFavouriteUI();
      configurePagerCard(prevLink, memory.prevMemory || null);
      configurePagerCard(nextLink, memory.nextMemory || null);
    }

    async function loadMemory() {
      clearStatusBanner();

      if (!memoryId) {
        document.title = 'Memory Not Found — Postcards & Pages';
        showSection('not-found');
        return;
      }

      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        if (errorMessageEl) {
          errorMessageEl.textContent = 'API client could not be loaded. Please refresh and try again.';
        }
        showSection('error');
        return;
      }

      showSection('loading');

      try {
        const res = await window.PostcardsAPI.get(`/memories/${encodeURIComponent(memoryId)}`);
        const memory = res && res.memory ? res.memory : null;
        if (!memory) {
          document.title = 'Memory Not Found — Postcards & Pages';
          showSection('not-found');
          return;
        }

        renderMemory(memory);
        showSection('detail');

        if (window.PostcardsUI && typeof window.PostcardsUI.refreshReveal === 'function') {
          window.PostcardsUI.refreshReveal();
        }
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        if (error && (error.status === 404 || error.status === 400)) {
          document.title = 'Memory Not Found — Postcards & Pages';
          showSection('not-found');
          return;
        }
        if (errorMessageEl) {
          errorMessageEl.textContent =
            (error && error.message) || 'Unable to load this memory right now. Please try again.';
        }
        showSection('error');
      }
    }

    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        loadMemory();
      });
    }

    if (favBtn) {
      favBtn.addEventListener('click', async () => {
        if (isUpdatingFavourite || !loadedMemory) return;
        clearStatusBanner();

        if (!window.PostcardsAPI || typeof window.PostcardsAPI.patch !== 'function') {
          showStatusBanner('error', 'API client could not be loaded. Please refresh and try again.');
          return;
        }

        const nextFavouriteState = !loadedMemory.isFavourite;
        isUpdatingFavourite = true;
        favBtn.disabled = true;

        try {
          const res = await window.PostcardsAPI.patch(
            `/memories/${encodeURIComponent(loadedMemory.id)}/favourite`,
            { isFavourite: nextFavouriteState }
          );
          if (res && res.memory && typeof res.memory.isFavourite === 'boolean') {
            loadedMemory.isFavourite = res.memory.isFavourite;
          } else {
            loadedMemory.isFavourite = nextFavouriteState;
          }
          syncFavouriteUI();
        } catch (error) {
          if (error && error.status === 401) {
            window.location.href = 'login.html';
            return;
          }
          showStatusBanner(
            'error',
            (error && error.message) || 'Unable to update favourite status right now.'
          );
        } finally {
          isUpdatingFavourite = false;
          favBtn.disabled = false;
        }
      });
    }

    document.querySelectorAll('[data-modal-open="delete-memory-modal"]').forEach((trigger) => {
      trigger.addEventListener('click', () => {
        if (deleteErrorEl) {
          deleteErrorEl.textContent = '';
          deleteErrorEl.className = 'alert alert--error is-hidden';
        }
      });
    });

    if (confirmDeleteBtn) {
      confirmDeleteBtn.addEventListener('click', async () => {
        if (isDeleting || !loadedMemory) return;

        if (deleteErrorEl) {
          deleteErrorEl.textContent = '';
          deleteErrorEl.className = 'alert alert--error is-hidden';
        }

        if (!window.PostcardsAPI || typeof window.PostcardsAPI.del !== 'function') {
          if (deleteErrorEl) {
            deleteErrorEl.textContent = 'API client could not be loaded. Please refresh and try again.';
            deleteErrorEl.className = 'alert alert--error';
          }
          return;
        }

        isDeleting = true;
        confirmDeleteBtn.disabled = true;
        confirmDeleteBtn.classList.add('is-loading');

        try {
          const res = await window.PostcardsAPI.del(
            `/memories/${encodeURIComponent(loadedMemory.id)}`
          );
          if (window.PostcardsUI && typeof window.PostcardsUI.closeModal === 'function') {
            window.PostcardsUI.closeModal(document.getElementById('delete-memory-modal'));
          }
          const targetJourneyId =
            (res && res.journeyId) ||
            (loadedMemory.journey && loadedMemory.journey.id) ||
            loadedMemory.journeyId;
          window.location.href = targetJourneyId
            ? `album.html?id=${encodeURIComponent(targetJourneyId)}`
            : 'journeys.html';
        } catch (error) {
          isDeleting = false;
          confirmDeleteBtn.disabled = false;
          confirmDeleteBtn.classList.remove('is-loading');

          if (error && error.status === 401) {
            window.location.href = 'login.html';
            return;
          }

          const msg =
            (error && error.message) || 'Unable to delete this memory right now. Please try again.';
          if (deleteErrorEl) {
            deleteErrorEl.textContent = msg;
            deleteErrorEl.className = 'alert alert--error';
          } else {
            showStatusBanner('error', msg);
          }
        }
      });
    }

    if (!memoryId) {
      loadMemory();
    } else if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
      showSection('loading');
      window.PostcardsAuth.onAuthenticated(() => {
        loadMemory();
      });
    } else {
      loadMemory();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMemoryPage);
  } else {
    initMemoryPage();
  }
})();
