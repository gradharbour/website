(() => {
  'use strict';

  // The campus video behind the home page headline, on every screen size. The still under it is the video's own first
  // frame, so the page looks alive at once and nothing jumps when the video takes over. Phones get their own upright cut
  // (less than half the size). With reduced motion or data saver on, the still stays and nothing is downloaded.
  // The pause and play button is a real button (keyboard and screen reader), and its label says what it will do.
  const video = document.querySelector('.v6-video');
  const button = document.querySelector('.v6-video-toggle');
  if (!video || !button) return;
  const phone = matchMedia('(max-width: 720px)');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const saveData = Boolean(navigator.connection && navigator.connection.saveData);
  let file = '';
  let onScreen = true;

  function show(state) {
    button.dataset.state = state;
    button.setAttribute('aria-label', state === 'paused' ? 'Play background video' : 'Pause background video');
  }
  function stop() {
    video.pause();
    video.hidden = true;
    button.hidden = true;
  }
  function start() {
    if (reduce.matches || saveData) return;
    const wanted = phone.matches ? video.dataset.srcPhone : video.dataset.src;
    if (file !== wanted) {
      file = wanted;
      video.hidden = true;
      video.src = file;
    }
    // Hidden until it really plays: a phone in low power mode refuses, and then the still simply stays.
    Promise.resolve(video.play()).then(() => {
      if (file !== wanted || video.paused) return;
      video.hidden = false;
      button.hidden = false;
      show('playing');
    }, () => { if (file === wanted) stop(); });
  }
  const paused = () => button.dataset.state === 'paused';
  // Playing is refused or was cut off (low power mode, back from another app): try again when the visitor does something.
  const again = () => { if (!paused() && onScreen && video.paused) start(); };

  button.addEventListener('click', () => {
    if (video.paused) {
      Promise.resolve(video.play()).then(() => show('playing'), stop);
    } else {
      video.pause();
      show('paused');
    }
  });
  const changed = () => { if (reduce.matches) stop(); else if (!paused()) start(); };
  reduce.addEventListener('change', changed);
  phone.addEventListener('change', changed);
  for (const type of ['touchend', 'click', 'keydown']) document.addEventListener(type, again, { passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) again(); });
  // Scrolled out of sight it rests, which saves the battery.
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen) again(); else video.pause();
    }).observe(video.parentElement);
  }
  start();
})();
