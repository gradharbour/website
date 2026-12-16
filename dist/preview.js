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
  // The 90-day plan is static cards now; this step widget only runs when its markup exists.
  if (tabList) {
  const tabs =[...tabList.querySelectorAll('[role="tab"]')];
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
  }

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

  // Result view: a score ring that also shows the score the top fixes can reach, points per part,
  // and the fixes ranked by the points they can add.
  const VERDICTS = [[90, 'Excellent'], [75, 'Strong'], [50, 'Good start'], [0, 'Needs work']];
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  let countRun = 0;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // Rows rise in one after another. The delay stops growing after eight rows.
  function stagger(item, index) {
    item.style.setProperty('--i', String(Math.min(index, 8)));
    return item;
  }

  // The visible number counts up with the ring. Screen readers and the email form read #score-value.
  function countUp(element, to) {
    const run = ++countRun;
    if (!element) return;
    if (!motion.matches) {
      element.textContent = String(to);
      return;
    }
    const begin = performance.now();
    const step = (now) => {
      if (run !== countRun) return;
      const t = Math.min(1, (now - begin) / 1000);
      element.textContent = String(Math.round(to * (1 - (1 - t) ** 3)));
      if (t < 1) requestAnimationFrame(step);
    };
    element.textContent = '0';
    requestAnimationFrame(step);
  }

  function partItem(part, fills, index) {
    const item = stagger(node('li', 'cv-part'), index);
    // Irish CV rules has no points to earn, only points lost (max 0): it shows as a minus number.
    const lost = part.max === 0;
    item.dataset.level = lost ? 'low' : part.points >= part.max ? 'full' : part.points * 2 >= part.max ? 'mid' : 'low';
    const slash = node('span', '', lost ? '' : '/' + part.max);
    slash.setAttribute('aria-hidden', 'true');
    const points = node('span', 'cv-part-pts');
    points.append(node('b', '', lost ? '\u2212' + Math.abs(part.points) : String(part.points)), slash,
      node('span', 'visually-hidden', lost ? ' points lost' : ` of ${part.max} points`));
    const bar = node('span', 'cv-part-bar');
    bar.setAttribute('aria-hidden', 'true');
    const fill = node('span');
    bar.append(fill);
    fills.push([fill, part.max ? part.points / part.max : 0]);
    item.append(node('span', 'cv-part-name', part.name), points, bar);
    return item;
  }

  function fixItem(fix, gain, index) {
    const item = stagger(node('li'), index);
    item.dataset.fix = fix;
    item.append(node('span', 'cv-fix-text', fix));
    if (gain > 0) {
      const tag = node('span', 'cv-fix-gain', '+' + gain);
      tag.append(node('span', 'visually-hidden', gain === 1 ? ' point at most' : ' points at most'));
      item.append(tag);
    }
    return item;
  }

  // Phones show the top three fixes; one tap opens the rest (site-v3.css hides them below 900 px).
  // The email form still sends every fix, because cv-lead.js reads all the list items.
  const FIXES_SHOWN = 3;
  let moreFixes;

  function setFixesOpen(open) {
    const list = byId('score-fixes');
    list.classList.toggle('is-open', open);
    moreFixes.setAttribute('aria-expanded', String(open));
    moreFixes.textContent = open ? 'Show fewer fixes' : `Show all ${list.children.length} fixes`;
  }

  function resetFixesToggle(count) {
    if (!moreFixes) {
      moreFixes = node('button', 'cv-fixes-more');
      moreFixes.type = 'button';
      moreFixes.setAttribute('aria-controls', 'score-fixes');
      moreFixes.addEventListener('click', () => {
        const open = moreFixes.getAttribute('aria-expanded') !== 'true';
        setFixesOpen(open);
        if (!open) moreFixes.scrollIntoView({ block: 'nearest' });
      });
      byId('score-fixes').after(moreFixes);
    }
    moreFixes.hidden = count <= FIXES_SHOWN;
    setFixesOpen(false);
  }

  // Keyword match: only when a job advert was pasted. It lists the advert's skills the CV does not name.
  function showKeywords(text) {
    const box = byId('score-keywords');
    if (!box) return;
    const advert = byId('cv-advert-text')?.value.trim() || '';
    box.hidden = !advert;
    if (!advert) return box.replaceChildren();
    const match = window.HBScore.match(text, advert);
    const title = node('h4', 'cv-sub', 'Keyword match');
    if (match.percent === null) {
      return box.replaceChildren(title, node('p', '', 'We found no skills from our list in this advert. Check that you pasted the whole advert.'));
    }
    const parts = [title, node('p', '', `Your CV names ${match.found.length} of the ${match.keywords.length} skills in this advert (${match.percent}%).`)];
    if (match.missing.length) {
      const chips = node('ul', 'cv-chips');
      chips.append(...match.missing.map((term) => node('li', '', term)));
      parts.push(node('p', '', 'Not in your CV:'), chips, node('p', 'cv-paste-hint', 'Add a skill only if you have used it.'));
    }
    box.replaceChildren(...parts);
  }

  function showScore(text, source, info) {
    if ((text.match(/[\p{L}]{2,}/gu) || []).length < 40) throw new Error('scan');
    const sourceLabel = byId('cv-review-source');
    if (sourceLabel) {
      sourceLabel.textContent = source;
      sourceLabel.hidden = !source;
    }
    const score = window.HBScore.score(text, info);
    const value = score.score;
    byId('score-value').textContent = value;
    result.dataset.band = value >= 75 ? 'high' : value >= 50 ? 'mid' : 'low';
    const verdict = byId('score-verdict');
    if (verdict) verdict.textContent = VERDICTS.find(([floor]) => value >= floor)[1];
    const fills = [];
    byId('score-parts')?.replaceChildren(...(score.parts || []).map((part, index) => partItem(part, fills, index)));
    const fields = score.fields.map((field) => field.name);
    if (fields.length) {
      const chips = node('ul', 'cv-chips');
      chips.append(...fields.map((name) => node('li', '', name)));
      byId('score-fields').replaceChildren(node('h4', 'cv-sub', 'Skills in this CV match these fields'), chips);
    } else {
      byId('score-fields').replaceChildren(node('h4', 'cv-sub', 'Skills'),
        node('p', '', 'Add more detail about the skills you used and what you achieved.'));
    }
    showKeywords(text);
    const fixes = score.fixes.length ? score.fixes : ['Review your CV against the requirements of the specific role.'];
    const gains = score.fixes.length ? score.gains || [] : [];
    byId('score-fixes').replaceChildren(...fixes.map((fix, index) => fixItem(fix, gains[index], index)));
    resetFixesToggle(fixes.length);
    // The most the top three fixes can add: a faint arc past the score and one line under the verdict.
    const top = gains.slice(0, 3);
    const goal = Math.min(100, value + top.reduce((sum, gain) => sum + gain, 0));
    const goalLine = byId('score-goal');
    if (goalLine) {
      goalLine.textContent = top.length === 1 ? `Up to ${goal} with the top fix` : `Up to ${goal} with the top ${top.length} fixes`;
      goalLine.hidden = goal <= value;
    }
    // The ring and bars start empty and fill once the result is on screen.
    const ring = byId('cv-score');
    const fill = () => {
      ring?.style.setProperty('--score', String(value));
      ring?.style.setProperty('--goal', String(goal));
      fills.forEach(([bar, share]) => bar.style.setProperty('--fill', String(share)));
    };
    ring?.style.setProperty('--score', '0');
    ring?.style.setProperty('--goal', '0');
    fills.forEach(([bar]) => bar.style.setProperty('--fill', '0'));
    start.hidden = true;
    result.hidden = false;
    setMessage('');
    result.focus();
    countUp(byId('score-count'), value);
    if (motion.matches) {
      void result.offsetWidth;
      requestAnimationFrame(fill);
    } else {
      fill();
    }
  }

  byId('cv-file-control').hidden = false;
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.disabled = true;
    setMessage(file.name ? 'Reading ' + file.name + '…' : 'Reading your CV…');
    try {
      const { text, pages, photo } = await window.HBScore.readFile(file);
      const filename = file.name || 'your CV';
      showScore(text, pages > 8 ? 'Checked the first 8 pages of ' + filename : 'Checked ' + filename, { photo });
    } catch (error) {
      setMessage(errors[error.message] || 'This file could not be read. Please choose another CV.', true);
    } finally {
      fileInput.value = '';
      fileInput.disabled = false;
    }
  });

  const paste = byId('cv-paste');
  const pasteText = byId('cv-paste-text');
  // The 40-word minimum shows next to the box, with a running count, so nobody learns it only after pressing Check.
  const pasteCount = byId('cv-paste-count');
  const countWords = () => {
    if (!pasteCount) return;
    const words = (pasteText.value.match(/[\p{L}]{2,}/gu) || []).length;
    pasteCount.textContent = words >= 40 ? words + ' words' : words + ' of 40 words';
    pasteCount.classList.toggle('is-ready', words >= 40);
  };
  const advertBox = byId('cv-advert');
  if (advertBox) advertBox.hidden = false;
  if (paste) {
    paste.hidden = false;
    pasteText.addEventListener('input', countWords);
    byId('cv-paste-check').addEventListener('click', () => {
      if (fileInput.disabled) return;
      try {
        showScore(pasteText.value, 'Checked the text you pasted');
        pasteText.value = '';
        countWords();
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
