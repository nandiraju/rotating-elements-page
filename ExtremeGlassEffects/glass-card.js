/**
 * GlassCard — helper for the .glass-card component.
 *
 *   GlassCard.init();                       // enable sheen on every .glass-card in the page
 *   const el = GlassCard.create({           // build a new card from data
 *     icon: 'bolt',                         // key from GlassCard.icons OR raw <svg> string
 *     title: 'Fast',
 *     text: 'Some description.',
 *     badge: 'NEW',                         // optional
 *     wave: true,                           // optional, default true
 *     tints: ['#38bdf8', '#a855f7', '#fb923c'] // optional [cool, mid, warm]
 *   });
 *   container.appendChild(el);
 */
class GlassCard {
  static icons = {
    sparkle:
      '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c.35 5.2 4.8 9.65 10 10-5.2.35-9.65 4.8-10 10-.35-5.2-4.8-9.65-10-10 5.2-.35 9.65-4.8 10-10Z"/></svg>',
    bolt:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/></svg>',
    layers:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/><path d="m3 17.5 9 5 9-5" opacity=".6"/></svg>',
    shield:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 2.5 4 5.5v6c0 5 3.4 8.6 8 10 4.6-1.4 8-5 8-10v-6l-8-3Z"/><path d="m8.5 12 2.5 2.5 4.5-5" stroke-linecap="round"/></svg>',
    cloud:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5Z"/></svg>',
    heart:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 20.5s-8-4.7-8-10.6A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 8 2.6c0 5.9-8 10.6-8 10.6Z"/></svg>',
  };

  static wave =
    '<svg class="glass-card__wave" viewBox="0 0 400 70" fill="none" preserveAspectRatio="none" aria-hidden="true"><path d="M-10 42C45 12 85 12 130 42s90 30 135-6 90-18 145 10" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/></svg>';

  static create({ icon = 'sparkle', title = '', text = '', badge, wave = true, tints, glare } = {}) {
    const el = document.createElement('article');
    el.className = 'glass-card';
    if (glare) el.dataset.glare = glare;
    if (tints) {
      const [a, b, c] = tints;
      if (a) el.style.setProperty('--tint-a', a);
      if (b) el.style.setProperty('--tint-b', b);
      if (c) el.style.setProperty('--tint-c', c);
    }

    const svg = GlassCard.icons[icon] ?? icon;
    el.innerHTML = `
      <div class="glass-card__icon" aria-hidden="true">${svg}</div>
      <span class="glass-card__menu" aria-hidden="true"><i></i><i></i><i></i></span>
      <div class="glass-card__body">
        <h3 class="glass-card__title"></h3>
        <p class="glass-card__text"></p>
      </div>
      ${wave ? GlassCard.wave : ''}
      ${badge ? '<span class="glass-card__badge"></span>' : ''}`;

    // textContent keeps user-supplied text safe from HTML injection
    el.querySelector('.glass-card__title').textContent = title;
    el.querySelector('.glass-card__text').textContent = text;
    if (badge) el.querySelector('.glass-card__badge').textContent = badge;

    GlassCard.attach(el);
    return el;
  }

  /** Make the specular hotspot follow the pointer. */
  static attach(el) {
    if (el.dataset.glassReady) return;
    el.dataset.glassReady = '1';
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
      el.style.setProperty('--my', `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
    });
    el.addEventListener('pointerleave', () => {
      el.style.removeProperty('--mx');
      el.style.removeProperty('--my');
    });
  }

  static init(root = document) {
    root.querySelectorAll('.glass-card').forEach(GlassCard.attach);
  }

  /**
   * Switch glare style: 'line' | 'wave'.
   * Uses a View Transition (when supported) so the swap is a smooth GPU cross-fade.
   *   GlassCard.setGlare('wave');                 // every card
   *   GlassCard.setGlare('line', someCardEl);     // a single card
   */
  static setGlare(style, target = document.documentElement) {
    const apply = () => { target.dataset.glare = style; };
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (document.startViewTransition && !reduce) document.startViewTransition(apply);
    else apply();
  }

  /**
   * Staggered entrance using the Web Animations API.
   * Only `transform` + `opacity` are animated, so the browser runs everything
   * on the compositor thread — no layout/paint per frame, locked to the
   * display refresh rate (120Hz on ProMotion screens).
   *
   *   GlassCard.reveal();                                   // all .glass-card
   *   GlassCard.reveal(cards, { stagger: 120, duration: 1000 });
   *
   * Cards animate as they scroll into view; cards entering together are staggered.
   */
  static reveal(cards = document.querySelectorAll('.glass-card'), opts = {}) {
    const { stagger = 110, duration = 1000, distance = 56, threshold = 0.15 } = opts;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Expo-out: fast launch, long silky settle
    const ease = 'cubic-bezier(0.16, 1, 0.3, 1)';
    const PARTS = '.glass-card__icon, .glass-card__menu, .glass-card__title, .glass-card__text, .glass-card__wave, .glass-card__badge';

    // Build every animation up-front, paused at t=0. `fill: backwards` holds the
    // hidden first keyframe during the delay, and `fill` ends there so the
    // element returns to its own CSS afterwards (hover transforms keep working).
    const build = (card) => {
      const anims = [];
      if (reduce) {
        anims.push({ a: card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, easing: 'ease-out', fill: 'backwards' }), offset: 0 });
      } else {
        anims.push({
          a: card.animate(
            [
              { opacity: 0, transform: `translate3d(0, ${distance}px, 0) scale(0.92)` },
              { opacity: 1, offset: 0.45 },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            { duration, easing: ease, fill: 'backwards' }
          ),
          offset: 0,
        });
        // Inner content cascades in after the glass slab lands.
        // A lone keyframe defaults to offset 1 (an END state) — pin it to 0 so the
        // part animates FROM hidden TO its own CSS value (keeps the wave's 0.4 opacity).
        card.querySelectorAll(PARTS).forEach((part, j) => {
          anims.push({
            a: part.animate(
              [{ opacity: 0, transform: 'translate3d(0, 16px, 0)', offset: 0 }],
              { duration: duration * 0.75, easing: ease, fill: 'backwards' }
            ),
            offset: 200 + j * 65,
          });
        });
      }
      anims.forEach(({ a }) => a.pause());
      return anims;
    };

    const registry = new Map();
    const order = new Map();
    cards.forEach((card, i) => {
      registry.set(card, build(card));
      order.set(card, i);
    });

    const play = (card, index) => {
      const base = index * stagger;
      registry.get(card).forEach(({ a, offset }) => {
        a.effect.updateTiming({ delay: base + offset });
        a.play();
      });
      registry.delete(card);
    };

    if (!('IntersectionObserver' in window)) {
      [...registry.keys()].forEach(play);
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        // Cards entering together are staggered in DOM (reading) order.
        // (Don't sort by boundingClientRect — it includes the in-flight transform.)
        entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => order.get(a.target) - order.get(b.target))
          .forEach((e, i) => {
            io.unobserve(e.target);
            play(e.target, i);
          });
      },
      { threshold }
    );
    registry.forEach((_, card) => io.observe(card));
  }
}

window.GlassCard = GlassCard;
