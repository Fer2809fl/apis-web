/* ═══ web.js — Micro-interacciones globales (Elite Skin v2) ═══
   Vanilla JS, sin dependencias.
   - Scroll reveal: los elementos .elite-reveal entran con .elite-visible
     cuando aparecen en el viewport (IntersectionObserver).
   - Auto-reveal: marca componentes principales con .elite-reveal salvo que
     el usuario prefiera menos movimiento.
   - Feedback táctil: clase .elite-pressed al pulsar botones/tarjetas.
   Todo envuelto en try/catch: nunca rompe la página si algo falla. */
(function () {
  'use strict';

  function prefersReducedMotion() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      return false;
    }
  }

  var supportsIO = typeof window.IntersectionObserver === 'function';
  var reduced = prefersReducedMotion();
  var activeIO = null;

  /* ── Scroll reveal ── */
  function initReveal() {
    var targets = document.querySelectorAll('.elite-reveal:not([data-elite-ready="1"])');
    if (!targets.length) return;

    // Sin IO o con movimiento reducido: mostrar todo de inmediato
    if (!supportsIO || reduced) {
      for (var f = 0; f < targets.length; f++) {
        targets[f].classList.add('elite-visible');
        targets[f].classList.remove('elite-reveal');
      }
      return;
    }

    activeIO = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (!entry.isIntersecting) continue;
        var el = entry.target;
        el.classList.add('elite-visible');
        // Al terminar la entrada se limpian las clases para no interferir
        // con las transiciones de hover que define cada componente.
        setTimeout(function () {
          el.classList.remove('elite-visible');
          el.classList.remove('elite-reveal');
          el.removeAttribute('data-elite-ready');
        }, 760);
        activeIO.unobserve(el);
      }
    }, { rootMargin: '0px 0px -36px 0px', threshold: 0.06 });

    for (var j = 0; j < targets.length; j++) {
      targets[j].setAttribute('data-elite-ready', '1');
      activeIO.observe(targets[j]);
    }
  }

  /* ── Auto-marca componentes principales (solo si hay movimiento) ── */
  function autoEnhance() {
    if (reduced || !supportsIO) return;

    var selector = [
      '.page-header',
      '.alert',
      '.card',
      '.stat-card',
      '.feature-card',
      '.market-card',
      '.feed-post',
      '.user-card',
      '.command-card',
      '.subbot-mini-card',
      '.empty-state',
      '.quick-post',
      '.destacadas-section',
      '.marketplace-toolbar',
      '.creators-strip > .creator-tile',
      '.pairing-method'
    ].join(',');

    var els = document.querySelectorAll(selector);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.classList.contains('elite-reveal')) continue;
      // Evitar reveals anidados (p. ej. .empty-state dentro de .card)
      if (el.closest && el.closest('.elite-reveal')) continue;
      // Nunca animar overlay/modal ni elementos fijos o sticky
      if (el.closest && el.closest('.modal-overlay, .sidebar, .topbar-mobile')) continue;
      var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (cs && (cs.position === 'fixed' || cs.position === 'sticky')) continue;
      el.classList.add('elite-reveal');
    }
  }

  /* ── Feedback táctil al pulsar ── */
  function initPressFeedback() {
    if (reduced) return;
    document.addEventListener('pointerdown', function (e) {
      var src = e.target;
      if (!src || typeof src.closest !== 'function') return;
      var el = src.closest('.btn, .category-chip, .feed-action-btn, .sidebar-link, .amigo-card, .creator-tile, .user-card, .market-card, .stat-card');
      if (!el || el.disabled === true || el.hasAttribute('disabled')) return;
      el.classList.add('elite-pressed');
      setTimeout(function () { el.classList.remove('elite-pressed'); }, 170);
    }, { passive: true });
  }

  function onReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn);
    } else {
      fn();
    }
  }

  onReady(function () {
    try { autoEnhance(); } catch (e) {}
    try { initReveal(); } catch (e) {}
    try { initPressFeedback(); } catch (e) {}
  });

  // API mínima para usar desde las vistas cuando haga falta
  window.EliteUI = window.EliteUI || {};
  window.EliteUI.reveal = function (el) {
    if (!el || !el.classList) return;
    if (reduced || !supportsIO) return;
    if (el.classList.contains('elite-visible') || el.classList.contains('elite-reveal')) return;
    el.classList.add('elite-reveal');
    initReveal();
  };
})();