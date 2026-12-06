/* ==========================================================================
   Postcards & Pages — Personal Dashboard Real Database Integration
   ========================================================================== */

(function () {
  'use strict';

  const MAX_RECENT_JOURNEYS = 3;
  const MAX_RECENT_MEMORIES = 4;

  function getTimeOfDayGreeting() {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  }

  function getInitials(fullName, email) {
    if (window.PostcardsAuth && typeof window.PostcardsAuth.getUserInitials === 'function') {
      return window.PostcardsAuth.getUserInitials(fullName, email);
    }
    const cleanName = String(fullName || '').trim();
    if (cleanName) return cleanName.slice(0, 2).toUpperCase();
    const cleanEmail = String(email || '').trim();
    return cleanEmail ? cleanEmail[0].toUpperCase() : '?';
  }

  function resolveAvatarUrl(pathValue) {
    if (window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function') {
      return window.PostcardsAPI.resolveMediaUrl(pathValue);
    }
    const clean = String(pathValue || '').trim();
    if (!clean) return '';
    return /^(\/(?!\/)|\.{1,2}\/|https?:\/\/)/i.test(clean) ? clean : '';
  }

  function parseIsoDate(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatCalendarDate(iso) {
    const d = parseIsoDate(iso);
    if (!d) return '';
    return d.toLocaleDateString('en-US', {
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

  function formatLocationLabel(journey) {
    const parts = [];
    [journey.destination, journey.state, journey.country].forEach((raw) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      if (!parts.some((p) => p.toLowerCase() === clean.toLowerCase())) {
        parts.push(clean);
      }
    });
    return parts.join(', ');
  }

  function truncateExcerpt(text, maxChars = 110) {
    const clean = String(text || '').trim().replace(/\s+/g, ' ');
    if (!clean) return '';
    if (clean.length <= maxChars) return clean;
    return `${clean.slice(0, maxChars - 1).trim()}…`;
  }

  function createMediaPlaceholder(className, titleText, hintText) {
    const box = document.createElement('div');
    box.className = className;

    const title = document.createElement('span');
    title.className = 'dashboard-placeholder-title';
    title.textContent = titleText || 'Journal Entry';

    const hint = document.createElement('span');
    hint.textContent = hintText || 'No photograph uploaded yet';

    box.append(title, hint);
    return box;
  }

  function renderUserProfile(user) {
    const safeUser = user && typeof user === 'object' ? user : {};
    const fullName = String(safeUser.fullName ?? safeUser.full_name ?? '').trim();
    const email = String(safeUser.email ?? '').trim();
    const bio = String(safeUser.bio ?? '').trim();
    const avatarPath = String(safeUser.avatarPath ?? safeUser.avatar_path ?? '').trim();

    const welcomeHeading = document.getElementById('welcome-heading');
    if (welcomeHeading) {
      const greeting = getTimeOfDayGreeting();
      welcomeHeading.textContent = fullName ? `${greeting}, ${fullName}!` : `${greeting}!`;
    }

    const welcomeSubtitle = document.getElementById('welcome-subtitle');
    if (welcomeSubtitle) {
      welcomeSubtitle.textContent =
        bio || 'Every journey has a story. Collect your destinations, photographs, and reflections here.';
    }

    const headerUserBadge = document.getElementById('header-user-badge');
    if (headerUserBadge) {
      headerUserBadge.textContent = fullName || email || 'Personal Journal';
    }

    const sidebarUserName = document.getElementById('sidebar-user-name');
    if (sidebarUserName) {
      sidebarUserName.textContent = fullName || email || 'Signed-in Account';
    }

    const sidebarUserEmail = document.getElementById('sidebar-user-email');
    if (sidebarUserEmail) {
      if (email) {
        sidebarUserEmail.textContent = email;
        sidebarUserEmail.hidden = false;
      } else {
        sidebarUserEmail.textContent = '';
        sidebarUserEmail.hidden = true;
      }
    }

    const avatarImg = document.getElementById('sidebar-user-avatar-img');
    const initialsEl = document.getElementById('sidebar-user-initials');
    const initials = getInitials(fullName, email);

    if (initialsEl) {
      initialsEl.textContent = initials;
    }

    const resolvedAvatar = resolveAvatarUrl(avatarPath);
    if (avatarImg && resolvedAvatar) {
      if (initialsEl) initialsEl.hidden = true;
      avatarImg.alt = fullName ? `${fullName}'s avatar` : 'Profile avatar';
      avatarImg.onerror = () => {
        avatarImg.hidden = true;
        avatarImg.removeAttribute('src');
        if (initialsEl) initialsEl.hidden = false;
      };
      avatarImg.src = resolvedAvatar;
      avatarImg.hidden = false;
    } else {
      if (avatarImg) {
        avatarImg.hidden = true;
        avatarImg.removeAttribute('src');
      }
      if (initialsEl) {
        initialsEl.hidden = false;
      }
    }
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

  function buildJourneyCard(journey) {
    const albumHref = `album.html?id=${encodeURIComponent(journey.id)}`;
    const article = document.createElement('article');
    article.className = 'album-cover reveal reveal--up';

    const media = document.createElement('div');
    media.className = 'album-cover-media';

    const resolvedCover =
      window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
        ? window.PostcardsAPI.resolveMediaUrl(journey.coverImagePath)
        : '';

    if (resolvedCover) {
      const img = document.createElement('img');
      img.src = resolvedCover;
      img.alt = `${journey.title || journey.destination} cover photograph`;
      img.loading = 'lazy';
      img.onerror = () => {
        img.onerror = null;
        media.innerHTML = '';
        media.appendChild(
          createMediaPlaceholder(
            'dashboard-cover-placeholder',
            journey.destination || journey.title,
            'No cover photograph uploaded yet'
          )
        );
      };
      media.appendChild(img);
    } else {
      media.appendChild(
        createMediaPlaceholder(
          'dashboard-cover-placeholder',
          journey.destination || journey.title,
          'No cover photograph uploaded yet'
        )
      );
    }

    const body = document.createElement('div');
    body.className = 'album-cover-body';

    const metaRow = document.createElement('div');
    metaRow.className = 'cluster';
    metaRow.style.justifyContent = 'space-between';

    const locationBadge = document.createElement('span');
    locationBadge.className = 'tag tag--sage';
    locationBadge.textContent = formatLocationLabel(journey) || 'Destination';

    const datesSpan = document.createElement('span');
    datesSpan.className = 'album-cover-meta';
    datesSpan.textContent = formatDateRange(journey.startDate, journey.endDate);

    metaRow.append(locationBadge, datesSpan);

    const title = document.createElement('h3');
    title.className = 'album-cover-title';
    title.textContent = journey.title || 'Untitled Journey';

    const excerptText = truncateExcerpt(journey.description);
    const note = document.createElement('p');
    note.className = 'album-cover-note';
    note.textContent = excerptText || 'Open album to view saved memories.';

    const footer = document.createElement('div');
    footer.className = 'journey-card-footer';

    const memCount = Number(journey.memoryCount || 0);
    const photoCount = Number(journey.photoCount || 0);
    const countsSpan = document.createElement('span');
    countsSpan.className = 'journey-photo-count';
    countsSpan.textContent = `${memCount} ${memCount === 1 ? 'memory' : 'memories'} · ${photoCount} ${
      photoCount === 1 ? 'photo' : 'photos'
    }`;

    const openLink = document.createElement('a');
    openLink.href = albumHref;
    openLink.className = 'btn btn-secondary btn-sm';
    openLink.textContent = 'Open Album';

    footer.append(countsSpan, openLink);
    body.append(metaRow, title, note, footer);
    article.append(media, body);
    return article;
  }

  function buildMemoryCard(memory) {
    const link = document.createElement('a');
    link.className = 'memory-link-card reveal reveal--up';
    link.href = `memory.html?id=${encodeURIComponent(memory.id)}`;

    const figure = document.createElement('figure');
    figure.className = 'photo-frame photo-frame--polaroid';

    const media = document.createElement('div');
    media.className = 'photo-frame-media';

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
        media.appendChild(
          createMediaPlaceholder(
            'dashboard-memory-placeholder',
            memory.title,
            'No photograph uploaded yet'
          )
        );
      };
      media.appendChild(img);
    } else {
      media.appendChild(
        createMediaPlaceholder(
          'dashboard-memory-placeholder',
          memory.title,
          'No photograph uploaded yet'
        )
      );
    }

    const cardTitle = document.createElement('h3');
    cardTitle.className = 'dashboard-memory-title';
    cardTitle.textContent = memory.title || 'Untitled Memory';

    const caption = document.createElement('figcaption');
    caption.className = 'photo-frame-caption';
    caption.textContent = memory.shortCaption || '';

    const meta = document.createElement('div');
    meta.className = 'photo-frame-meta';

    const locSpan = document.createElement('span');
    locSpan.textContent = memory.locationName || '';

    const dateSpan = document.createElement('span');
    dateSpan.textContent = formatCalendarDate(memory.memoryDate) || '';

    meta.append(locSpan, dateSpan);
    figure.append(media, cardTitle, caption, meta);
    link.appendChild(figure);
    return link;
  }

  function initDashboardData() {
    const loadingState = document.getElementById('dashboard-data-loading');
    const errorState = document.getElementById('dashboard-data-error');
    const errorMsgEl = document.getElementById('dashboard-data-error-message');
    const retryBtn = document.getElementById('dashboard-retry-data-btn');
    const dataBody = document.getElementById('dashboard-data-body');

    const secondaryWelcomeBtn = document.getElementById('welcome-secondary-btn');
    const statJourneysCount = document.getElementById('stat-journeys-count');
    const statJourneysCaption = document.getElementById('stat-journeys-caption');
    const statMemoriesCount = document.getElementById('stat-memories-count');
    const statMemoriesCaption = document.getElementById('stat-memories-caption');
    const statPhotosCount = document.getElementById('stat-photos-count');
    const statPhotosCaption = document.getElementById('stat-photos-caption');
    const statFavouritesCount = document.getElementById('stat-favourites-count');
    const statFavouritesCaption = document.getElementById('stat-favourites-caption');

    const emptyOnboardingSection = document.getElementById('dashboard-empty-onboarding');
    const recentJourneysSection = document.getElementById('recent-journeys-section');
    const journeysGrid = document.getElementById('dashboard-journeys-grid');

    const recentMemoriesSection = document.getElementById('recent-memories-section');
    const memoriesGrid = document.getElementById('dashboard-memories-grid');
    const noMemoriesInvite = document.getElementById('dashboard-no-memories-invite');
    const inviteAddMemoryLink = document.getElementById('invite-add-memory-link');

    const revisitSection = document.getElementById('revisit-section');
    const revisitBanner = document.getElementById('revisit-feedback-banner');
    const revisitPhoto = document.getElementById('revisit-photo');
    const revisitPlaceholder = document.getElementById('revisit-photo-placeholder');
    const revisitPlaceholderTitle = document.getElementById('revisit-placeholder-title');
    const revisitCaption = document.getElementById('revisit-caption');
    const revisitLocation = document.getElementById('revisit-location');
    const revisitDate = document.getElementById('revisit-date');
    const revisitJourneyBadge = document.getElementById('revisit-journey-badge');
    const revisitTitle = document.getElementById('revisit-title');
    const revisitStory = document.getElementById('revisit-story');
    const revisitStoryLink = document.getElementById('revisit-story-link');
    const revisitFavBtn = document.getElementById('revisit-fav-btn');

    let loadedJourneys = [];
    let loadedMemories = [];
    let revisitMemory = null;
    let isUpdatingFav = false;

    function showBodySection(target) {
      if (loadingState) loadingState.classList.toggle('is-hidden', target !== 'loading');
      if (errorState) errorState.classList.toggle('is-hidden', target !== 'error');
      if (dataBody) dataBody.classList.toggle('is-hidden', target !== 'ready');
    }

    function selectDeterministicRevisitMemory(memories) {
      if (!Array.isArray(memories) || memories.length === 0) return null;
      if (memories.length === 1) return memories[0];
      // Deterministic archive spotlight: prefer oldest memory with an extended story, else oldest overall
      const withStory = memories.filter((m) => String(m.story || '').trim().length > 0);
      if (withStory.length > 0) {
        return withStory[withStory.length - 1];
      }
      return memories[memories.length - 1];
    }

    function syncRevisitFavouriteUI() {
      if (!revisitFavBtn || !revisitMemory) return;
      const isFav = Boolean(revisitMemory.isFavourite);
      revisitFavBtn.setAttribute('aria-pressed', String(isFav));
      revisitFavBtn.classList.toggle('is-saved', isFav);
      revisitFavBtn.textContent = isFav ? 'Saved to Favourites' : 'Save to Favourites';
    }

    function showRevisitBanner(type, message) {
      if (!revisitBanner) return;
      revisitBanner.textContent = message;
      revisitBanner.className = `alert alert--${type}`;
    }

    function clearRevisitBanner() {
      if (!revisitBanner) return;
      revisitBanner.textContent = '';
      revisitBanner.className = 'alert is-hidden';
    }

    function renderStatistics() {
      const journeyCount = loadedJourneys.length;
      const memoryCount = loadedMemories.length;
      const photoCount = loadedJourneys.reduce((acc, j) => acc + Number(j.photoCount || 0), 0);
      const favCount = loadedMemories.filter((m) => Boolean(m.isFavourite)).length;
      const currentYear = String(new Date().getFullYear());
      const thisYearCount = loadedJourneys.filter((j) =>
        String(j.startDate || j.createdAt || '').startsWith(currentYear)
      ).length;
      const uniqueDestinations = new Set(
        loadedJourneys.map((j) => String(j.destination || '').trim().toLowerCase()).filter(Boolean)
      ).size;

      if (statJourneysCount) statJourneysCount.textContent = String(journeyCount);
      if (statJourneysCaption) {
        statJourneysCaption.textContent =
          journeyCount === 0
            ? 'Ready for chapter one'
            : `${thisYearCount} ${thisYearCount === 1 ? 'chapter' : 'chapters'} this year`;
      }

      if (statMemoriesCount) statMemoriesCount.textContent = String(memoryCount);
      if (statMemoriesCaption) {
        statMemoriesCaption.textContent =
          memoryCount === 0
            ? 'Stories await'
            : `Across ${uniqueDestinations} ${uniqueDestinations === 1 ? 'destination' : 'destinations'}`;
      }

      if (statPhotosCount) statPhotosCount.textContent = String(photoCount);
      if (statPhotosCaption) {
        statPhotosCaption.textContent =
          photoCount === 0 ? 'No photos uploaded yet' : 'Saved across your albums';
      }

      if (statFavouritesCount) statFavouritesCount.textContent = String(favCount);
      if (statFavouritesCaption) {
        statFavouritesCaption.textContent =
          favCount === 0 ? 'Heart memories to save' : 'Starred keepsakes';
      }
    }

    function renderRevisitSpotlight() {
      clearRevisitBanner();
      revisitMemory = selectDeterministicRevisitMemory(loadedMemories);

      if (!revisitSection) return;
      if (!revisitMemory) {
        revisitSection.classList.add('is-hidden');
        return;
      }

      revisitSection.classList.remove('is-hidden');

      const resolvedPhoto =
        window.PostcardsAPI && typeof window.PostcardsAPI.resolveMediaUrl === 'function'
          ? window.PostcardsAPI.resolveMediaUrl(revisitMemory.primaryPhotoPath)
          : '';

      const showRevisitPlaceholder = () => {
        if (revisitPhoto) {
          revisitPhoto.hidden = true;
          revisitPhoto.removeAttribute('src');
        }
        if (revisitPlaceholderTitle) {
          revisitPlaceholderTitle.textContent = revisitMemory.title || 'Journal Entry';
        }
        if (revisitPlaceholder) {
          revisitPlaceholder.classList.remove('is-hidden');
        }
      };

      if (revisitPhoto && resolvedPhoto) {
        if (revisitPlaceholder) revisitPlaceholder.classList.add('is-hidden');
        revisitPhoto.alt = revisitMemory.title || 'Memory photograph';
        revisitPhoto.onerror = showRevisitPlaceholder;
        revisitPhoto.src = resolvedPhoto;
        revisitPhoto.hidden = false;
      } else {
        showRevisitPlaceholder();
      }

      if (revisitCaption) {
        revisitCaption.textContent =
          revisitMemory.shortCaption || revisitMemory.locationName || revisitMemory.title || '';
      }
      if (revisitLocation) revisitLocation.textContent = revisitMemory.locationName || '';
      if (revisitDate) revisitDate.textContent = formatCalendarDate(revisitMemory.memoryDate);
      if (revisitJourneyBadge) {
        if (revisitMemory.journeyTitle) {
          revisitJourneyBadge.textContent = revisitMemory.journeyTitle;
          revisitJourneyBadge.classList.remove('is-hidden');
        } else {
          revisitJourneyBadge.classList.add('is-hidden');
        }
      }
      if (revisitTitle) revisitTitle.textContent = revisitMemory.title || '';
      if (revisitStory) {
        revisitStory.textContent =
          revisitMemory.story ||
          revisitMemory.shortCaption ||
          'Open this memory entry to revisit its full details.';
      }
      if (revisitStoryLink) {
        revisitStoryLink.href = `memory.html?id=${encodeURIComponent(revisitMemory.id)}`;
      }
      syncRevisitFavouriteUI();
    }

    function renderDashboardContent() {
      renderStatistics();

      const hasJourneys = loadedJourneys.length > 0;
      const hasMemories = loadedMemories.length > 0;
      const latestJourney = hasJourneys ? loadedJourneys[0] : null;

      if (secondaryWelcomeBtn) {
        if (latestJourney) {
          secondaryWelcomeBtn.href = `add-memory.html?journey=${encodeURIComponent(latestJourney.id)}`;
          secondaryWelcomeBtn.textContent = '+ Add Memory';
        } else {
          secondaryWelcomeBtn.href = 'map.html';
          secondaryWelcomeBtn.textContent = 'View Travel Map';
        }
      }

      // Scenario A: New user with zero journeys and zero memories
      if (!hasJourneys && !hasMemories) {
        if (emptyOnboardingSection) emptyOnboardingSection.classList.remove('is-hidden');
        if (recentJourneysSection) recentJourneysSection.classList.add('is-hidden');
        if (recentMemoriesSection) recentMemoriesSection.classList.add('is-hidden');
        if (revisitSection) revisitSection.classList.add('is-hidden');
        showBodySection('ready');
        if (window.PostcardsUI && typeof window.PostcardsUI.refreshReveal === 'function') {
          window.PostcardsUI.refreshReveal();
        }
        return;
      }

      if (emptyOnboardingSection) emptyOnboardingSection.classList.add('is-hidden');

      // Recent Journeys
      if (recentJourneysSection && journeysGrid) {
        journeysGrid.innerHTML = '';
        if (hasJourneys) {
          recentJourneysSection.classList.remove('is-hidden');
          const frag = document.createDocumentFragment();
          loadedJourneys.slice(0, MAX_RECENT_JOURNEYS).forEach((journey) => {
            frag.appendChild(buildJourneyCard(journey));
          });
          journeysGrid.appendChild(frag);
        } else {
          recentJourneysSection.classList.add('is-hidden');
        }
      }

      // Recent Memories (or Scenario B invitation if journeys exist without memories)
      if (recentMemoriesSection && memoriesGrid) {
        memoriesGrid.innerHTML = '';
        recentMemoriesSection.classList.remove('is-hidden');

        if (hasMemories) {
          memoriesGrid.classList.remove('is-hidden');
          if (noMemoriesInvite) noMemoriesInvite.classList.add('is-hidden');

          const memFrag = document.createDocumentFragment();
          loadedMemories.slice(0, MAX_RECENT_MEMORIES).forEach((memory) => {
            memFrag.appendChild(buildMemoryCard(memory));
          });
          memoriesGrid.appendChild(memFrag);
        } else {
          memoriesGrid.classList.add('is-hidden');
          if (noMemoriesInvite) noMemoriesInvite.classList.remove('is-hidden');
          if (inviteAddMemoryLink && latestJourney) {
            inviteAddMemoryLink.href = `add-memory.html?journey=${encodeURIComponent(latestJourney.id)}`;
          }
        }
      }

      renderRevisitSpotlight();
      showBodySection('ready');

      if (window.PostcardsUI && typeof window.PostcardsUI.refreshReveal === 'function') {
        window.PostcardsUI.refreshReveal();
      }
    }

    async function loadDashboard() {
      if (!window.PostcardsAPI || typeof window.PostcardsAPI.get !== 'function') {
        if (errorMsgEl) {
          errorMsgEl.textContent = 'API client could not be loaded. Please refresh and try again.';
        }
        showBodySection('error');
        return;
      }

      showBodySection('loading');

      try {
        const [journeysRes, memoriesRes] = await Promise.all([
          window.PostcardsAPI.get('/journeys?sort=newest'),
          window.PostcardsAPI.get('/memories?sort=newest'),
        ]);

        loadedJourneys =
          journeysRes && Array.isArray(journeysRes.journeys) ? journeysRes.journeys : [];
        loadedMemories =
          memoriesRes && Array.isArray(memoriesRes.memories) ? memoriesRes.memories : [];

        renderDashboardContent();
      } catch (error) {
        if (error && error.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        if (errorMsgEl) {
          errorMsgEl.textContent =
            (error && error.message) || 'Unable to load your dashboard overview right now.';
        }
        showBodySection('error');
      }
    }

    if (retryBtn) {
      retryBtn.addEventListener('click', loadDashboard);
    }

    if (revisitFavBtn) {
      revisitFavBtn.addEventListener('click', async () => {
        if (isUpdatingFav || !revisitMemory) return;
        clearRevisitBanner();

        if (!window.PostcardsAPI || typeof window.PostcardsAPI.patch !== 'function') {
          showRevisitBanner('error', 'API client could not be loaded. Please refresh and try again.');
          return;
        }

        const nextFav = !revisitMemory.isFavourite;
        isUpdatingFav = true;
        revisitFavBtn.disabled = true;

        try {
          const res = await window.PostcardsAPI.patch(
            `/memories/${encodeURIComponent(revisitMemory.id)}/favourite`,
            { isFavourite: nextFav }
          );
          const confirmedFav =
            res && res.memory && typeof res.memory.isFavourite === 'boolean'
              ? res.memory.isFavourite
              : nextFav;
          revisitMemory.isFavourite = confirmedFav;
          loadedMemories = loadedMemories.map((m) =>
            m.id === revisitMemory.id ? Object.assign({}, m, { isFavourite: confirmedFav }) : m
          );
          syncRevisitFavouriteUI();
          renderStatistics();
        } catch (error) {
          if (error && error.status === 401) {
            window.location.href = 'login.html';
            return;
          }
          showRevisitBanner(
            'error',
            (error && error.message) || 'Unable to update favourite status right now.'
          );
        } finally {
          isUpdatingFav = false;
          revisitFavBtn.disabled = false;
        }
      });
    }

    return { loadDashboard };
  }

  function init() {
    initSidebarDrawerSync();
    const { loadDashboard } = initDashboardData();

    if (window.PostcardsAuth && typeof window.PostcardsAuth.onAuthenticated === 'function') {
      window.PostcardsAuth.onAuthenticated((session) => {
        renderUserProfile(session.user);
        loadDashboard();
      });
    } else {
      loadDashboard();
    }

    if (window.PostcardsAuth && typeof window.PostcardsAuth.bindLogoutControl === 'function') {
      window.PostcardsAuth.bindLogoutControl({
        confirmButtonId: 'confirm-logout-btn',
        errorBannerId: 'logout-error-banner',
        modalOpenSelector: '[data-modal-open="logout-preview-modal"]',
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
