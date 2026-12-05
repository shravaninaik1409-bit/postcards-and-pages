/* ==========================================================================
   Postcards & Pages — Reusable Design System Interactions (Vanilla JS)
   ========================================================================== */

(function () {
  'use strict';

  document.documentElement.classList.add('js-ready');

  const prefersReducedMotion = () =>
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ------------------------------------------------------------------------
     1. Mobile Navigation Toggle
     ------------------------------------------------------------------------ */
  function initNavigation() {
    const toggle = document.querySelector('[data-nav-toggle]');
    const panel = document.querySelector('[data-nav-panel]');
    if (!toggle || !panel) return;

    const closeNav = () => {
      panel.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
    };

    toggle.addEventListener('click', () => {
      const isOpen = panel.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(isOpen));
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && panel.classList.contains('is-open')) {
        closeNav();
        toggle.focus();
      }
    });

    document.addEventListener('click', (event) => {
      if (
        panel.classList.contains('is-open') &&
        !panel.contains(event.target) &&
        !toggle.contains(event.target)
      ) {
        closeNav();
      }
    });
  }

  /* ------------------------------------------------------------------------
     2. Dropdown Menus
     ------------------------------------------------------------------------ */
  function initDropdowns() {
    const dropdowns = document.querySelectorAll('[data-dropdown]');
    if (!dropdowns.length) return;

    const closeAll = (except = null) => {
      dropdowns.forEach((dropdown) => {
        if (dropdown === except) return;
        dropdown.classList.remove('is-open');
        const trigger = dropdown.querySelector('[data-dropdown-trigger]');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
      });
    };

    dropdowns.forEach((dropdown) => {
      const trigger = dropdown.querySelector('[data-dropdown-trigger]');
      if (!trigger) return;

      trigger.addEventListener('click', (event) => {
        event.stopPropagation();
        const willOpen = !dropdown.classList.contains('is-open');
        closeAll(dropdown);
        dropdown.classList.toggle('is-open', willOpen);
        trigger.setAttribute('aria-expanded', String(willOpen));
      });
    });

    document.addEventListener('click', (event) => {
      if (!event.target.closest('[data-dropdown]')) {
        closeAll();
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeAll();
    });
  }

  /* ------------------------------------------------------------------------
     3. Modal Windows
     ------------------------------------------------------------------------ */
  function openModal(modal) {
    if (!modal) return;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.modal-backdrop.is-open')) {
      document.body.style.overflow = '';
    }
  }

  function initModals() {
    document.addEventListener('click', (event) => {
      const openTrigger = event.target.closest('[data-modal-open]');
      if (openTrigger) {
        const targetId = openTrigger.getAttribute('data-modal-open');
        openModal(document.getElementById(targetId));
        return;
      }

      const closeTrigger = event.target.closest('[data-modal-close]');
      if (closeTrigger) {
        closeModal(closeTrigger.closest('.modal-backdrop'));
        return;
      }

      if (event.target.classList.contains('modal-backdrop')) {
        closeModal(event.target);
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const activeModal = document.querySelector('.modal-backdrop.is-open');
      if (activeModal) closeModal(activeModal);
    });
  }

  /* ------------------------------------------------------------------------
     4. Scroll Reveal Animations
     ------------------------------------------------------------------------ */
  function initScrollReveal() {
    const items = document.querySelectorAll('.reveal');
    if (!items.length) return;

    if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver(
      (entries, obs) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          obs.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    );

    items.forEach((el) => observer.observe(el));
  }

  /* ------------------------------------------------------------------------
     5. Subtle Parallax & Photo-Card Perspective Tilt
     ------------------------------------------------------------------------ */
  function initParallax() {
    const elements = document.querySelectorAll('[data-parallax]');
    if (!elements.length || prefersReducedMotion()) return;

    let ticking = false;

    const updateParallax = () => {
      const viewportMid = window.innerHeight / 2;
      elements.forEach((el) => {
        const speed = Number(el.getAttribute('data-parallax')) || 0.08;
        const rect = el.getBoundingClientRect();
        const offset = (rect.top + rect.height / 2 - viewportMid) * speed;
        const clamped = Math.max(-28, Math.min(28, offset));
        el.style.setProperty('--parallax-y', `${clamped.toFixed(2)}px`);
      });
      ticking = false;
    };

    window.addEventListener(
      'scroll',
      () => {
        if (!ticking) {
          window.requestAnimationFrame(updateParallax);
          ticking = true;
        }
      },
      { passive: true }
    );

    updateParallax();
  }

  function initCardTilt() {
    const cards = document.querySelectorAll('[data-tilt]');
    if (!cards.length || prefersReducedMotion()) return;

    const maxTilt = 3; // Subtle scrapbook tilt in degrees

    cards.forEach((card) => {
      card.addEventListener('pointermove', (event) => {
        if (event.pointerType === 'touch') return;
        const rect = card.getBoundingClientRect();
        const xRatio = (event.clientX - rect.left) / rect.width - 0.5;
        const yRatio = (event.clientY - rect.top) / rect.height - 0.5;
        const tiltX = (-yRatio * maxTilt * 2).toFixed(2);
        const tiltY = (xRatio * maxTilt * 2).toFixed(2);
        card.style.setProperty('--tilt-x', `${tiltX}deg`);
        card.style.setProperty('--tilt-y', `${tiltY}deg`);
      });

      card.addEventListener('pointerleave', () => {
        card.style.setProperty('--tilt-x', '0deg');
        card.style.setProperty('--tilt-y', '0deg');
      });
    });
  }

  /* ------------------------------------------------------------------------
     6. Initialize & Expose Minimal Public API
     ------------------------------------------------------------------------ */
  function init() {
    initNavigation();
    initDropdowns();
    initModals();
    initScrollReveal();
    initParallax();
    initCardTilt();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.PostcardsUI = {
    openModal,
    closeModal,
    refreshReveal: initScrollReveal,
  };
})();
