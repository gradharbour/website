(() => {
  'use strict';

  // Home page campus video. It loads only on screens wider than a phone, with motion allowed and data saver off; otherwise
  // the campus photo behind it stays and nothing is downloaded. The pause and play button is a real button (keyboard and
  // screen reader), and its label says what it will do.
  const video = document.querySelector('.v6-video');
  const button = document.querySelector('.v6-video-toggle');
  if (!video || !button) return;
  const wide = matchMedia('(min-width: 721px)');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const saveData = Boolean(navigator.connection && navigator.connection.saveData);
  let started = false;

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
    if (reduce.matches || !wide.matches || saveData) return;
    if (!started) {
      started = true;
      video.poster = video.dataset.poster;
      video.src = video.dataset.src;
      video.load();
    }
    Promise.resolve(video.play()).then(() => {
      video.hidden = false;
      button.hidden = false;
      show('playing');
    }, stop);
  }

  button.addEventListener('click', () => {
    if (video.paused) {
      Promise.resolve(video.play()).then(() => show('playing'), stop);
    } else {
      video.pause();
      show('paused');
    }
  });
  const changed = () => { if (reduce.matches || !wide.matches) stop(); else if (button.dataset.state !== 'paused') start(); };
  reduce.addEventListener('change', changed);
  wide.addEventListener('change', changed);
  start();
})();
