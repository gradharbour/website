// One tailored CV as the team judges it, the same in Jobs applied, CVs and the Apply queue: its real pages, its score with the parts, the words
// of the advert it has and lacks, what was checked, the other versions, a comparison, the files, "Edit" for its words (staff-cv-edit.js), and "Improve CV",
// which asks for a new one.
//   cvPanel(cvId, { asked, story })   the panel, which loads itself (GET /api/staff/cvs/:id). asked(): a new CV was asked for. story: false where
//   the page shows what happened with the role itself (staff-timeline.js).
// The limits and the words of a score are those of staff-scores.js. What was never measured is left out and never shown as a zero.
import { api } from '/portal-shared.js';
import { editForm, notKept } from '/staff-cv-edit.js';
import { cvPages, cvText, letterLinks, openLarge } from '/staff-cv-view.js';
import { act, copyButton, el, fold, labelled, meter, miniForm, note, outLink, person, plural, when } from '/staff-customer-kit.js';
import { roleStory } from '/staff-timeline.js';
import { KEPT_MISSING, limitsOf, points, scorer, scoreTone, scoreWord, wordsGained } from '/staff-scores.js';

const WORDS = 10; // words shown before "Show all N"
// What the tool calls its checks. A name that is not here is shown as it came.
const CHECKS = { title: 'Job title', titles: 'Official job titles', degree: 'Degree', wording: 'Wording', facts: 'Facts', words: 'Skills of the advert', read_back: 'The file reads back', format: 'Format', length: 'Length',
  pages: 'Pages', details: 'Personal details', lint: 'Layout', audit: 'Audit', ats_hound: 'ATS Hound', where: 'Place of the job',
  clean_text: 'No hidden characters', metadata: 'File details', red_flags: 'Warning signs', projects: 'Projects', humanise: 'Reads naturally', keywords: 'Keywords', people: 'Nobody else named' };
const OWN = 'own';
const cvHref = (customer, id) => person(customer, 'cv/' + encodeURIComponent(id));

// The score as a ring with its number, and beside it the word and who gave it: the colour is never the only sign.
function ring(value, kind, limits) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('aria-hidden', 'true');
  for (const part of ['track', 'fill']) {
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    for (const [name, now] of Object.entries({ class: 'cvp-' + part, cx: 18, cy: 18, r: 15.5, pathLength: 100, ...(part === 'fill' ? { 'stroke-dasharray': value + ' 100' } : {}) })) circle.setAttribute(name, now);
    svg.append(circle);
  }
  return el('span', { class: 'cvp-ring', 'data-tone': scoreTone(value, kind, limits) }, svg, el('strong', { text: points(value, kind) }));
}
const scoreHead = ({ value, kind, scorer: by, ...limits }) => (Number.isFinite(value) ? el('div', { class: 'cvp-score' }, ring(value, kind, limits),
  el('div', {}, el('strong', { text: [scoreWord(value, kind, limits), by || scorer(kind)].filter(Boolean).join(' · ') }),
    limitsOf(kind, limits) ? el('span', { class: 'cd-ws-sub', text: 'Goal ' + points(limitsOf(kind, limits).goal, kind) + ', lowest ' + points(limitsOf(kind, limits).lowest, kind) }) : null)) : note('This CV has no score.'));

// Words as small labels: the first ones, and the rest behind "Show all N".
function wordList(title, words, empty = '') {
  if (!words?.length) return words && empty ? el('div', { class: 'cvp-words' }, el('h4', { text: title }), note(empty)) : null;
  const list = el('ul', { class: 'cd-keywords' });
  const more = el('button', { type: 'button', class: 'gh-link-button' });
  const show = (all) => {
    list.replaceChildren(...(all ? words : words.slice(0, WORDS)).map((word) => el('li', { text: word })));
    more.textContent = all ? 'Show fewer' : 'Show all ' + words.length;
    more.setAttribute('aria-expanded', String(all));
  };
  more.addEventListener('click', () => show(more.getAttribute('aria-expanded') !== 'true'));
  show(words.length <= WORDS + 1);
  return el('div', { class: 'cvp-words' }, el('h4', { text: title }), list, words.length > WORDS + 1 ? more : null);
}

// What would raise the score, with its points, and the lines that could say more. Both only help the reader: nobody writes what is not true.
const GAINS = { title: 'The job title', degree: 'Degree' };
function gainList(gains) {
  if (!gains?.length) return null;
  return el('div', { class: 'cvp-words' }, el('h4', { text: 'What would raise the score' }), note('Add a word only when it is true for this customer.'),
    el('ul', { class: 'cvp-gains' }, gains.map((gain) => el('li', {}, el('span', { text: (Object.hasOwn(GAINS, gain.kind) ? GAINS[gain.kind] + ': ' : '') + gain.what }), el('span', { text: '+' + gain.points })))));
}
const WEAK = 3; // lines shown before "Show all N"
function weakList(weak) {
  if (!weak?.length) return null;
  const items = weak.map((item) => el('li', {}, el('span', { text: item.line }), el('span', { class: 'cd-ws-sub', text: item.tip.charAt(0).toUpperCase() + item.tip.slice(1) + '.' })));
  const list = el('ul', { class: 'cvp-weak' }, items.slice(0, WEAK));
  const more = weak.length > WEAK ? el('button', { type: 'button', class: 'gh-link-button', 'aria-expanded': 'false', text: 'Show all ' + weak.length, onclick: () => {
    const all = more.getAttribute('aria-expanded') !== 'true';
    more.setAttribute('aria-expanded', String(all));
    more.textContent = all ? 'Show fewer' : 'Show all ' + weak.length;
    list.replaceChildren(...(all ? items : items.slice(0, WEAK)));
  } }) : null;
  return el('div', { class: 'cvp-words' }, el('h4', { text: 'Lines that could say more' }), list, more);
}

const checkName = (check) => (Object.hasOwn(CHECKS, check.name) ? CHECKS[check.name] : check.name);
function checkList(checks) {
  if (!checks.length) return null;
  const passed = checks.filter((check) => check.ok), open = checks.filter((check) => !check.ok);
  return el('div', { class: 'cvp-checks' }, el('h4', { text: open.length ? plural(open.length, 'check') + ' to look at' : 'All checks passed' }),
    open.length ? el('ul', { class: 'cvp-open' }, open.map((check) => el('li', {}, el('strong', { text: checkName(check) }), check.note ? ': ' + check.note : ''))) : null,
    passed.length ? note((open.length ? 'Passed: ' : '') + passed.map((check) => checkName(check) + (check.note ? ' (' + check.note + ')' : '')).join(', ')) : null);
}

function details({ parts, keywords, matched, missing, checks, audit, pages, gains, weak, writer }) {
  const kept = [parts.length && el('ul', { class: 'cvp-parts' }, parts.map((part) => el('li', {}, el('span', { text: part.name }),
    el('span', { text: part.total === null || part.got === null ? part.pct + '%' : part.got + ' of ' + part.total }), meter(part.pct / 100, part.name)))),
  keywords?.total && note(keywords.found + ' of ' + keywords.total + ' words of the advert are in this CV.'),
  gainList(gains), wordList('In the advert, not in this CV', missing, 'Nothing is missing.'), wordList('In both', matched), weakList(weak), checkList(checks),
  (Number.isFinite(audit?.score) || audit?.verdict) && note(['Audit' + (Number.isFinite(audit.score) ? ' ' + audit.score + ' of 100' : ''), audit.verdict].filter(Boolean).join(': ')),
  Number.isFinite(pages) && note(plural(pages, 'page')), writtenWith(writer) && note(writtenWith(writer))].filter(Boolean);
  // An older CV has its number and at most the words it lacks.
  return parts.length || keywords?.total || checks.length ? kept : [...kept, note('No details for this version.')];
}

// Which of our texts it was written with. writer: { cv, words, letter }, 0 is the standard, null: from before.
function writtenWith(writer) {
  if (!writer || !Object.keys(writer).length) return null;
  const names = { cv: 'the CV', words: 'human wording', letter: 'the letter' }, own = Object.entries(writer).filter(([, number]) => number);
  return 'Written with ' + (own.length ? 'our rules for ' + own.map(([name, number]) => names[name] + ' (version ' + number + ')').join(' and ') : 'the standard rules') + '.';
}

// ---------- Two CVs beside each other ----------
const key = (word) => word.toLowerCase().trim();
// The words of the advert that stand in a text, whole words only: "R" is not in "Reporting".
const inText = (text, word) => new RegExp('(?<![\\p{L}\\p{N}])' + key(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + '(?![\\p{L}\\p{N}])', 'u').test(text);

async function comparison(cv, other, names) {
  const [mine, theirs] = names;
  if (other === OWN) {
    if (!cv.score.matched && !cv.score.missing) return [note('The words of ' + mine + ' were not kept, so there is nothing to compare.')];
    let text;
    try { text = key(await cvText(cvHref(cv.customer.id, cv.own))); } catch { return [note('The text of the customer\'s own CV could not be read.')]; }
    const all = [...(cv.score.matched || []), ...(cv.score.missing || [])];
    return [note('Their own CV has no score for this role. ' + all.filter((word) => inText(text, word)).length + ' of these ' + all.length + ' words of the advert are in it.'),
      wordList('Won: only in ' + mine, (cv.score.matched || []).filter((word) => !inText(text, word)), 'No word.'), wordList('Lost: only in their own CV', (cv.score.missing || []).filter((word) => inText(text, word)), 'No word.')];
  }
  const [now, then] = [cv.score, other.score];
  const both = Number.isFinite(now.value) && Number.isFinite(then.value);
  const change = now.value - then.value;
  return [el('p', { class: 'cvp-change' }, el('strong', { text: !both ? 'No score for both' : now.kind !== then.kind ? 'Two different scorers' : change ? (change > 0 ? '+' : '−') + points(Math.abs(change), now.kind) : 'Same score' }),
    both ? ' ' + mine + ' has ' + points(now.value, now.kind) + ', ' + theirs + ' has ' + points(then.value, then.kind) + '.' : ''),
  ...(!now.missing || !then.missing ? [note('The words of ' + (now.missing ? theirs : mine) + ' were not kept, so only the scores can be compared.')]
    : now.kind !== then.kind ? [note('The two scorers look for different words, so the words are not compared.')]
      : [wordList('Won: only in ' + mine, wordsGained(now, then), 'No word.'), wordList('Lost: only in ' + theirs, wordsGained(then, now), 'No word.'),
        Math.max(now.missing.length, then.missing.length) >= KEPT_MISSING ? note('Only the first ' + KEPT_MISSING + ' missing words of a version are kept. What is not sure is left out.') : null])];
}

// ---------- The panel ----------
// A new version or a reason comes while the page is open (dist/live.js): a panel that waits for one asks again.
const waits = new WeakMap();
window.addEventListener('gh:customer-changed', ({ detail }) => { if (detail.live) document.querySelectorAll('.cvp').forEach((root) => waits.get(root)?.(detail)); });

export function cvPanel(first, { asked = () => {}, story = true } = {}) {
  const root = el('section', { class: 'cvp', 'aria-label': 'The CV and its score' });
  let turn = 0; // an answer that comes after somebody chose another version is dropped
  let shown = null, waiting = false;
  waits.set(root, (detail) => { if (waiting && shown && (detail.all || detail.id === shown.customer.id)) look(shown.cv.id); });
  // It is drawn again only when the new version or the reason is there: until then somebody may read the letter or compare in it.
  async function look(id) {
    const mine = turn;
    let cv;
    try { cv = await api('/api/staff/cvs/' + encodeURIComponent(id)); } catch { return; } // the next news asks again
    if (mine !== turn) return;
    const newest = cv.versions[0]?.id;
    if (newest !== shown.versions[0]?.id) load(newest);
    else if (!cv.improve?.order) load(id);
  }
  const load = async (id, focus = '') => {
    const mine = ++turn;
    if (!root.childElementCount) root.replaceChildren(note('Loading the CV and its score…'));
    root.setAttribute('aria-busy', 'true');
    try {
      const cv = await api('/api/staff/cvs/' + encodeURIComponent(id));
      if (mine !== turn) return;
      [shown, waiting] = [cv, Boolean(cv.improve?.order)];
      root.replaceChildren(...paint(cv));
      if (focus) root.querySelector(focus)?.focus({ preventScroll: true });
    } catch (error) {
      if (mine === turn) root.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The CV did not load: ' + error.message }), act('Try again', () => { root.replaceChildren(); load(id); }));
    }
    if (mine === turn) root.removeAttribute('aria-busy');
  };

  function paint(cv) {
    const nameOf = (id) => 'Version ' + (cv.versions.length - cv.versions.findIndex((item) => item.id === id));
    const label = (item) => nameOf(item.id) + ' · ' + when(item.createdAt);
    const href = cvHref(cv.customer.id, cv.cv.id);
    const versions = cv.versions.length > 1 ? el('label', { class: 'cvp-pick' }, 'Version', el('select', { class: 'cvp-version', onchange: (event) => load(event.target.value, '.cvp-version') },
      cv.versions.map((item) => el('option', { value: item.id, selected: item.id === cv.cv.id, text: label(item) + (Number.isFinite(item.value) ? ' · ' + points(item.value, item.kind) : '') })))) : el('span', { class: 'cd-ws-sub', text: when(cv.cv.createdAt) });

    // The pages. While two are compared a phone shows one at a time, and two buttons say which.
    const sheet = (address, name) => { const box = el('div', { class: 'cv-view-pages', tabindex: '0', role: 'group', 'aria-label': 'Pages of ' + name }); requestAnimationFrame(() => cvPages(address, box, name)); return box; };
    const pages = el('div', { class: 'cvp-pages' }, sheet(href, cv.cv.filename));
    const side = el('div', { class: 'cvp-side' });
    const plain = () => [scoreHead(cv.score), ...details(cv.score)];
    side.replaceChildren(...plain());
    const others = [...cv.versions.filter((item) => item.id !== cv.cv.id).map((item) => [item.id, label(item)]), ...(cv.own ? [[OWN, 'Their own CV']] : [])];
    let compared = 0;
    const compare = others.length ? el('label', { class: 'cvp-pick' }, 'Compare with', el('select', { onchange: async (event) => {
      const chosen = event.target.value, mine = ++compared;
      root.toggleAttribute('data-compare', Boolean(chosen));
      if (!chosen) { pages.replaceChildren(sheet(href, cv.cv.filename)); side.replaceChildren(...plain()); return; }
      const names = [nameOf(cv.cv.id), chosen === OWN ? 'Their own CV' : nameOf(chosen)];
      side.replaceChildren(note('Comparing…'));
      const seg = el('div', { class: 'cd-seg cvp-seg', role: 'group', 'aria-label': 'Which CV to see' });
      const see = (index) => { pages.dataset.seen = String(index); [...seg.children].forEach((button, at) => button.setAttribute('aria-pressed', String(at === index))); };
      seg.append(...names.map((name, index) => el('button', { type: 'button', text: name, onclick: () => see(index) })));
      pages.replaceChildren(seg, ...[href, cvHref(cv.customer.id, chosen === OWN ? cv.own : chosen)].map((address, index) => el('div', { class: 'cvp-one' }, el('h4', { text: names[index] }), sheet(address, names[index]))));
      see(0);
      let told;
      try { told = await comparison(cv, chosen === OWN ? OWN : await api('/api/staff/cvs/' + encodeURIComponent(chosen)), names); }
      catch (error) { told = [el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The other CV did not load: ' + error.message })]; }
      if (mine === compared) side.replaceChildren(...told.filter(Boolean));
    } }, el('option', { value: '', text: 'Nothing' }), others.map(([id, text]) => el('option', { value: id, text })))) : null;

    // The files, the letter and the order for a new CV. One thing at a time opens under the buttons.
    const place = el('div', { class: 'cvp-place' });
    const opens = (text, make, more) => { const button = act(text, () => {
      const same = button.getAttribute('aria-expanded') === 'true';
      row.querySelectorAll('[aria-expanded]').forEach((item) => item.setAttribute('aria-expanded', 'false'));
      place.replaceChildren(...(same ? [] : [make(button)]));
      button.setAttribute('aria-expanded', String(!same));
      place.querySelector('textarea')?.focus();
    }, { 'aria-expanded': 'false', ...more }); return button; };
    const letter = cv.cv.letter && opens('Letter', () => el('div', { class: 'cvp-letter' }, el('p', { text: cv.cv.letter }),
      el('div', { class: 'cd-ws-actions' }, copyButton('Copy the letter', cv.cv.letter), letterLinks(cv.cv.id, cv.cv.letterFiles))));
    const row = el('div', { class: 'cd-ws-actions cvp-row' },
      el('a', { class: 'button secondary compact', href, download: cv.cv.filename, text: 'PDF', 'aria-label': 'Download the CV as a PDF' }),
      cv.cv.word ? el('a', { class: 'button secondary compact', href: '/api/staff/cvs/' + encodeURIComponent(cv.cv.id) + '/word', download: cv.cv.word.filename, text: 'Word', 'aria-label': 'Download the CV as a Word file' }) : null,
      act('Open large', () => openLarge(href, cv.cv.filename)), letter, cv.improve && change(cv, opens, place), cv.improve && improve(cv, opens, place)); // null: this person may not ask for a new one
    const links = [cv.cv.runId && el('a', { class: 'd-link', href: '#control?run=' + encodeURIComponent(cv.cv.runId), text: 'The run that wrote it' }), cv.role.jobUrl && outLink(cv.role.jobUrl, 'Job advert'),
      cv.contacts && el('a', { class: 'd-link', href: '#hiring-contacts?role=' + encodeURIComponent(cv.role.id), text: plural(cv.contacts, 'HR contact') })].filter(Boolean);
    return [el('div', { class: 'cvp-top' }, versions, compare), el('div', { class: 'cvp-body' }, pages, side), row, cv.improve?.no ? note('No new CV can be asked for now. ' + cv.improve.no) : null, notKept(cv.edit.failed, checkName), place,
      el('div', { class: 'cd-ws-inline' }, el('span', { class: 'cd-ws-sub', text: cv.cv.filename }), links), story && fold('What happened with this role', '', () => roleStory(cv.role.id))].filter(Boolean);
  }

  const done = (text) => el('span', { class: 'cd-ws-sub cvp-asked', role: 'status', tabindex: '-1', text });
  // A new version was asked for: what it said stands where "Edit" and "Improve CV" were, and the panel waits for the answer.
  function wrote(text, place, takenBack) {
    const said = done(text);
    waiting = true;
    place.replaceChildren();
    root.querySelectorAll('[data-write]').forEach((button) => button.remove());
    root.querySelector('.cvp-row').append(said);
    said.focus();
    asked(takenBack);
  }
  // "Edit": the words of the newest version, line by line. While a new version is asked for there is nothing to change.
  function change(cv, opens, place) {
    if (cv.improve.order || cv.improve.no || !cv.edit.newest) return null;
    if (cv.edit.older) return done('The words of this CV can be changed from its next version on.');
    return opens('Edit', (button) => editForm(cv, { button, place, sent: (text) => { root.querySelector('.cvp-failed')?.remove(); wrote(text, place, cv.improve.takeBack); } }), { 'data-write': '', 'aria-label': 'Edit the words of this CV' });
  }

  // "Improve CV" asks for a new version with a note for the writer. The team decides about the new one as about every CV.
  function improve(cv, opens, place) {
    const { order, no, takeBack } = cv.improve;
    if (order) return done((order.kind === 'edit' ? 'Changed words are being checked. ' : '') + order.said + (order.askedBy ? ' by ' + order.askedBy : ''));
    if (no) return null;
    return opens('Improve CV', (button) => {
      const cancel = () => { place.replaceChildren(); button.setAttribute('aria-expanded', 'false'); button.focus(); };
      const form = miniForm('Improve this CV', [takeBack ? note('This role is approved. A new CV takes the approval back, and the team decides again.') : null,
        labelled('What should be better', 'note', { kind: 'textarea', rows: '3', maxlength: '500', hint: 'A note for the writer. It can stay empty.' })].filter(Boolean), takeBack ? 'Take the approval back and ask' : 'Ask for a new CV', async (form) => {
        const { asked: [made], refused: [refused] } = await api('/api/staff/engine/orders', { method: 'POST', data: { kind: 'cv', customers: [cv.customer.id], matchId: cv.role.id, note: form.elements.note.value.trim(), ...(takeBack ? { takeBack: true } : {}) } });
        if (!made && refused?.code !== 'open') throw new Error(refused?.why || 'Not asked.');
        wrote(made ? 'Asked just now. The new version comes here when it is written.' : refused.why, place, takeBack);
      }, { onCancel: cancel });
      // Escape closes the form alone, not the window or the role around it.
      form.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); } });
      return form;
    }, { 'data-write': '' });
  }

  load(first);
  return root;
}
