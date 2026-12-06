(() => {
  'use strict';
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  if (motion.matches && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('gh-entered');
        observer.unobserve(entry.target);
      }
    }, { threshold: .12 });
    document.querySelectorAll('[data-enter]').forEach((item) => observer.observe(item));
  }

  // Scroll reveal on public pages: blocks and cards that start below the first screen rise in once when
  // they reach it, cards in a grid one after another. Only those blocks are hidden, and only by this script,
  // so nothing is hidden without JavaScript, with reduced motion, or when it is already on screen at load.
  // The look is .gh-reveal / .gh-revealed in grad-motion.css.
  const main = document.querySelector('body.gh-public main');
  if (main && motion.matches && 'IntersectionObserver' in window) {
    const grids = '.v3-plan-grid, .v3-get-grid, .v5-service-grid, .v3-tour-grid, .v3-report-grid, .gh-price-grid, .faq-list';
    const usable = (item) => !item.hidden && !item.matches('script, style, template, [data-enter]') && !item.querySelector('[data-enter]');
    // While a block fades, the browser drops the blur of glass cards inside it and the blur pops back at the
    // end, so a block that holds glass cards rises card by card instead, the same as a grid.
    const glass = (item) => {
      const style = getComputedStyle(item);
      return (style.backdropFilter || style.webkitBackdropFilter || 'none') !== 'none';
    };
    const split = (item) => (item.matches(grids) || (!glass(item) && [...item.querySelectorAll('*')].some(glass))
      ? [...item.children].filter(usable).flatMap(split) : [item]);
    const holders = [...main.querySelectorAll(':scope > section:not(.gh-hero, .gh-inner-hero)')];
    if (main.classList.contains('section')) holders.push(main);
    const items = holders.filter((holder) => !holder.hidden).flatMap((holder) => [...holder.children].filter(usable).flatMap(split));
    const settle = (item) => {
      item.classList.remove('gh-reveal', 'gh-revealed');
      item.style.removeProperty('--gh-reveal-delay');
    };
    const reveal = new IntersectionObserver((entries) => {
      entries.filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left)
        .forEach((entry, order) => show(entry.target, order));
    }, { rootMargin: '0px 0px -6% 0px' });
    const show = (item, order = 0) => {
      reveal.unobserve(item);
      if (!item.classList.contains('gh-reveal')) return;
      item.style.setProperty('--gh-reveal-delay', Math.min(order, 4) * 70 + 'ms');
      item.classList.add('gh-revealed');
    };
    for (const item of items.filter((candidate) => candidate.getBoundingClientRect().top > innerHeight)) {
      item.classList.add('gh-reveal');
      item.addEventListener('animationend', function done(event) {
        if (event.target !== item || event.animationName !== 'gh-reveal-in') return;
        item.removeEventListener('animationend', done);
        settle(item);
      });
      // Keyboard focus shows a block at once, with no fade.
      item.addEventListener('focusin', () => {
        reveal.unobserve(item);
        settle(item);
      }, { once: true });
      reveal.observe(item);
    }
    // Safety nets: at the very bottom of the page, and before printing, everything still waiting shows.
    addEventListener('scroll', () => {
      if (innerHeight + scrollY < document.documentElement.scrollHeight - 4) return;
      document.querySelectorAll('.gh-reveal:not(.gh-revealed)').forEach((item) => show(item));
    }, { passive: true });
    addEventListener('beforeprint', () => document.querySelectorAll('.gh-reveal').forEach(settle));
  }

  const demo = document.querySelector('[data-hero-demo]');
  if (demo) {
    const summary = demo.querySelector('[data-hero-summary]');
    const interactive = demo.querySelector('[data-hero-interactive]');
    const tabList = interactive.querySelector('[role="tablist"]');
    const tabs = Array.from(tabList.querySelectorAll('[role="tab"]'));
    const panels = tabs.map((tab) => document.getElementById(tab.getAttribute('aria-controls')));
    let active = 0;
    let autoplay;
    let previewStopped = false;
    const timers = [];

    function stopPreview() {
      previewStopped = true;
      timers.forEach(clearTimeout);
      timers.length = 0;
      autoplay?.disconnect();
    }

    function selectStage(index) {
      active = index;
      demo.style.setProperty('--gh-demo-progress', (index + 1) / tabs.length);
      tabs.forEach((tab, position) => {
        const selected = position === index;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        panels[position].hidden = !selected;
      });
    }

    tabs.forEach((tab, index) => tab.addEventListener('click', () => {
      stopPreview();
      selectStage(index);
    }));
    tabList.addEventListener('keydown', (event) => {
      const destinations = {
        ArrowLeft: (active + tabs.length - 1) % tabs.length,
        ArrowRight: (active + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      if (!Object.hasOwn(destinations, event.key)) return;
      event.preventDefault();
      stopPreview();
      selectStage(destinations[event.key]);
      tabs[active].focus();
    });
    demo.addEventListener('focusin', stopPreview);
    demo.addEventListener('pointerenter', stopPreview);
    demo.addEventListener('pointerdown', stopPreview);
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopPreview(); });
    motion.addEventListener('change', stopPreview);

    selectStage(0);
    interactive.hidden = false;
    summary.hidden = true;

    if (motion.matches && !document.hidden && 'IntersectionObserver' in window) {
      autoplay = new IntersectionObserver((entries) => {
        if (previewStopped || !entries.some((entry) => entry.isIntersecting)) return;
        autoplay.disconnect();
        for (let step = 1; step < tabs.length; step++) {
          timers.push(setTimeout(() => selectStage(step), step * 1550));
        }
      }, { threshold: .35 });
      autoplay.observe(demo);
    }
  }

  const finePointer = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  for (const scene of document.querySelectorAll('[data-tilt]')) {
    let frame = 0;
    const clamp = (value) => Math.max(-1, Math.min(1, value));
    function reset() {
      cancelAnimationFrame(frame);
      frame = 0;
      for (const prop of ['--gh-rx', '--gh-ry', '--gh-photo-x', '--gh-photo-y']) scene.style.removeProperty(prop);
    }
    scene.addEventListener('pointermove', (event) => {
      if (!finePointer.matches || event.pointerType !== 'mouse' || event.target.closest('[data-hero-demo]')) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        const bounds = scene.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        const x = clamp((event.clientX - bounds.left) / bounds.width * 2 - 1);
        const y = clamp((event.clientY - bounds.top) / bounds.height * 2 - 1);
        scene.style.setProperty('--gh-rx', (-y * 8) + 'deg');
        scene.style.setProperty('--gh-ry', (x * 10) + 'deg');
        scene.style.setProperty('--gh-photo-x', (x * 11) + 'px');
        scene.style.setProperty('--gh-photo-y', (y * 9) + 'px');
      });
    }, { passive: true });
    scene.addEventListener('pointerleave', reset);
    scene.addEventListener('focusin', reset);
    scene.querySelector('[data-hero-demo]')?.addEventListener('pointerenter', reset);
    finePointer.addEventListener('change', reset);
  }
  // The mobile menu is handled in site-v3.js (loaded on every public page).
})();
