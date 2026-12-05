/* ==========================================================================
   Postcards & Pages — Landing Page Navigation & Section Sync
   ========================================================================== */

(function () {
  'use strict';

  function initLandingNav() {
    const navPanel = document.querySelector('[data-nav-panel]');
    const navToggle = document.querySelector('[data-nav-toggle]');
    const navLinks = Array.from(document.querySelectorAll('.navbar-nav .nav-link'));
    const sections = navLinks
      .map((link) => {
        const href = link.getAttribute('href');
        if (!href || !href.startsWith('#')) return null;
        return document.querySelector(href);
      })
      .filter(Boolean);

    // Close mobile menu after selecting an anchor link
    navLinks.forEach((link) => {
      link.addEventListener('click', () => {
        if (navPanel && navPanel.classList.contains('is-open')) {
          navPanel.classList.remove('is-open');
          if (navToggle) navToggle.setAttribute('aria-expanded', 'false');
        }
      });
    });

    // Highlight active section link while scrolling
    if (!sections.length || !('IntersectionObserver' in window)) return;

    const setActiveLink = (id) => {
      navLinks.forEach((link) => {
        const isMatch = link.getAttribute('href') === `#${id}`;
        link.classList.toggle('is-active', isMatch);
        if (isMatch) {
          link.setAttribute('aria-current', 'page');
        } else {
          link.removeAttribute('aria-current');
        }
      });
    };

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveLink(entry.target.id);
          }
        });
      },
      { rootMargin: '-35% 0px -50% 0px' }
    );

    sections.forEach((section) => observer.observe(section));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLandingNav);
  } else {
    initLandingNav();
  }
})();
