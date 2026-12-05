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
  for (const menu of document.querySelectorAll('.gh-mobile-nav')) {
    menu.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !menu.open) return;
      menu.open = false;
      menu.querySelector('summary')?.focus();
    });
    menu.querySelectorAll('a').forEach((link) => link.addEventListener('click', () => { menu.open = false; }));
  }
})();
