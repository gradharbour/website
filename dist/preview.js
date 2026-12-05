import { mountBridge } from './bridge.js';

(() => {
  'use strict';

  if ('IntersectionObserver' in window && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-in-view');
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.35 });
    document.querySelectorAll('.hero-preview, .tracking-mock').forEach((panel) => observer.observe(panel));
  }

  const byId = (id) => document.getElementById(id);
  const tabList = byId('journey-tabs');
  const tabs = [...tabList.querySelectorAll('[role="tab"]')];
  const panels = tabs.map((tab) => byId(tab.getAttribute('aria-controls')));
  const panelGroup = byId('journey-panels');
  const moveBridge = mountBridge(byId('application-bridge'));
  let activeStep = 0;

  function goToStep(index, direction) {
    const next = (index + tabs.length) % tabs.length;
    if (next === activeStep) return;
    panelGroup.dataset.move = direction < 0 ? 'back' : 'forward';
    activeStep = next;
    moveBridge(next);
    tabs.forEach((tab, i) => {
      const active = i === activeStep;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[i].hidden = !active;
    });
    byId('journey-count').textContent = `${activeStep + 1} / ${tabs.length}`;
  }

  byId('previous-step').addEventListener('click', () => goToStep(activeStep - 1, -1));
  byId('next-step').addEventListener('click', () => goToStep(activeStep + 1, 1));
  tabs.forEach((tab, index) => tab.addEventListener('click', () => goToStep(index, index - activeStep)));
  tabList.addEventListener('keydown', (event) => {
    const destinations = {ArrowLeft: activeStep - 1, ArrowRight: activeStep + 1, Home: 0, End: tabs.length - 1};
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    const next = destinations[event.key];
    goToStep(next, next - activeStep);
    tabs[activeStep].focus();
  });
  document.querySelectorAll('[data-journey-controls]').forEach((control) => { control.hidden = false; });

  const fileInput = byId('cv-file');
  const message = byId('cv-message');
  const start = byId('cv-start');
  const result = byId('cv-result');
  const errors = {
    big: 'This file is over 5 MB. Please choose a smaller CV.',
    doc: 'Choose a .docx, PDF or text file.',
    docx: 'This Word file could not be read. Save it as a .docx or paste the text below.',
    pdf: 'This PDF could not be read. Try saving a fresh copy or paste the text below.',
    password: 'This PDF is password-protected. Choose an unlocked copy or paste the text below.',
    image: 'Choose a text-based CV file instead of an image.',
    load: 'The file reader could not load. Try again or paste the CV text below.',
    scan: 'We need at least 40 words to check a CV. If this file is a scan, paste its text below.',
  };

  function setMessage(text, isError = false) {
    message.textContent = text;
    message.hidden = !text;
    message.classList.toggle('is-error', isError);
  }

  function showScore(text, source) {
    if ((text.match(/[\p{L}]{2,}/gu) || []).length < 40) throw new Error('scan');
    const sourceLabel = byId('cv-review-source');
    if (sourceLabel) {
      sourceLabel.textContent = source;
      sourceLabel.hidden = !source;
    }
    const score = window.HBScore.score(text);
    byId('score-value').textContent = score.score;
    const fields = score.fields.map((field) => field.name);
    byId('score-fields').textContent = fields.length
      ? `Skills in this CV match these fields: ${fields.join(', ')}.`
      : 'Add more detail about the skills you used and what you achieved.';
    const fixes = score.fixes.length ? score.fixes : ['Review your CV against the requirements of the specific role.'];
    const items = fixes.map((fix) => {
      const item = document.createElement('li');
      item.textContent = fix;
      return item;
    });
    byId('score-fixes').replaceChildren(...items);
    start.hidden = true;
    result.hidden = false;
    setMessage('');
    result.focus();
  }

  byId('cv-file-control').hidden = false;
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.disabled = true;
    setMessage(file.name ? 'Reading ' + file.name + '…' : 'Reading your CV…');
    try {
      const { text, pages } = await window.HBScore.readFile(file);
      const filename = file.name || 'your CV';
      showScore(text, pages > 8 ? 'Checked the first 8 pages of ' + filename : 'Checked ' + filename);
    } catch (error) {
      setMessage(errors[error.message] || 'This file could not be read. Please choose another CV.', true);
    } finally {
      fileInput.value = '';
      fileInput.disabled = false;
    }
  });

  const paste = byId('cv-paste');
  const pasteText = byId('cv-paste-text');
  if (paste) {
    paste.hidden = false;
    byId('cv-paste-check').addEventListener('click', () => {
      if (fileInput.disabled) return;
      try {
        showScore(pasteText.value, 'Checked the text you pasted');
        pasteText.value = '';
      } catch (error) {
        setMessage(errors[error.message] || 'The text could not be checked. Try copying it again.', true);
      }
    });
  }

  byId('cv-reset').addEventListener('click', () => {
    result.hidden = true;
    start.hidden = false;
    fileInput.focus();
  });
})();
