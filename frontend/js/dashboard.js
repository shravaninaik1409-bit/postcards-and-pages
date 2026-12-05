/* ==========================================================================
   Postcards & Pages — Personal Dashboard Interactions (Sample UI Only)
   ========================================================================== */

(function () {
  'use strict';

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

  function initFavouriteToggle() {
    const toggleBtn = document.querySelector('[data-favourite-toggle]');
    if (!toggleBtn) return;

    toggleBtn.addEventListener('click', () => {
      const isSaved = toggleBtn.getAttribute('aria-pressed') === 'true';
      const nextState = !isSaved;
      toggleBtn.setAttribute('aria-pressed', String(nextState));
      toggleBtn.classList.toggle('is-saved', nextState);
      toggleBtn.textContent = nextState ? 'Saved to Favourites' : 'Save to Favourites';
    });
  }

  function init() {
    initSidebarDrawerSync();
    initFavouriteToggle();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
