// Operations > Database: everything the site keeps, sorted into groups, to find, change, put away and delete (docs/DATABASE-PAGE.md). Owners and admins.
// This file is the page: its head, the search, the first page with the groups, the results of a search and the address.
//   staff-data-list.js   the rows, the list of one kind with its ticks, and archive, delete, put back
//   staff-data-one.js    one record, opened
// What is on screen stands in the address, so Back, Forward and a link do what one expects. A page that was open a moment ago is drawn at once from what is kept
// here, and is read again when it is old.
import { api, byId } from '/portal-shared.js';
import { action, number, words } from '/staff-jobs-rows.js';
import { helpButton } from '/staff-help.js';
import { icon } from '/staff-icons.js';
import { inUse, onNews, onScreen, onTabOpen, pause, time, whenFree } from '/staff-desk.js';
import { el, say, whenStaffReady, whenViewOpens } from '/staff-crm-kit.js';
import { PLACES, keyOf, kindList, lineOf, mover, placeOf, recordRow, records, shift } from '/staff-data-list.js';
import { openedRecord } from '/staff-data-one.js';

const PLACE = '#database', START = '/api/staff/data';
const FRESH = 15000, OLD = 60000; // an answer is used again for so long without asking; what is on screen is read again after a minute when there is news
const PATIENCE = 200; // the page before stays until the answer is here, at most for so long: then the new one stands with empty rows
const LETTERS = 2;    // a search begins with so many
const NONE = { kind: '', place: 'use', state: '', q: '', of: '', with: '', open: '' };
// The colour of a group and the picture of a kind (staff-icons.js).
const TONES = { people: null, messages: 'good', emails: 'violet', jobs: 'warn', files: 'teal', team: 'muted' };
const PICTURES = { customer: 'people', account: 'person', lead: 'growth', contact: 'person', company: 'building', hr: 'persons', call: 'phone', signup: 'star', website: 'globe', support: 'chat', mail: 'mail', chat: 'phonechat', reply: 'reply', draft: 'pen', report: 'mail', hrmail: 'plane', offer: 'mail', auto: 'clock',
  job: 'briefcase', role: 'star', application: 'sent', update: 'bell', cv: 'file', version: 'pen', task: 'task', log: 'list' };
// The columns of the first page, about as long as each other, so that no corner stays empty: four, two or one of them where the window has room for that, else three.
// 'space' says how much is stored, and when it was last copied.
const WINDOWS = [['(min-width: 1560px)', [['people'], ['messages', 'files'], ['emails', 'team'], ['jobs', 'space']]], ['(max-width: 720px)', [['people', 'messages', 'emails', 'jobs', 'files', 'team', 'space']]],
  ['(max-width: 1100px)', [['people', 'messages', 'files'], ['emails', 'jobs', 'team', 'space']]]].map(([size, columns]) => ({ at: matchMedia(size), columns }));
const columnsNow = () => WINDOWS.find(({ at }) => at.matches)?.columns || [['people', 'files'], ['messages', 'emails'], ['jobs', 'team', 'space']];
const here = () => location.hash.split('?')[0] === PLACE;
const viewOf = ({ kind, q, of }) => (kind ? 'list' : of || q.length >= LETTERS ? 'found' : 'start');

function start(session) {
  const root = byId('dp-root');
  if (!root || !session.can.has('ops')) return;
  const owner = session.can.has('delete'), store = { groups: [], kinds: new Map(), space: null };
  let at = { ...NONE }, ready = false;

  // ---------- The address ----------
  function read(hash = location.hash) {
    const said = new URLSearchParams(hash.split('?')[1] || ''), next = Object.fromEntries(Object.entries(NONE).map(([name, usual]) => [name, (said.get(name) || usual).slice(0, 240)]));
    if (!Object.hasOwn(PLACES, next.place) || (next.place === 'all' && !next.kind)) next.place = 'use';
    if (ready && next.kind && !store.kinds.has(next.kind)) next.kind = '';
    return next;
  }
  function write(next) {
    const said = new URLSearchParams(Object.entries(next).filter(([name, value]) => value !== NONE[name]));
    return PLACE + (said.size ? '?' + said : '');
  }
  // step: 'page' or 'one'. It is a step of its own in the browser, so Back undoes it; everything else stays on the entry that is there. Where the page stood is kept with the entry.
  function put(next, step = '') {
    at = next;
    const address = write(at);
    if (address === location.hash || !here()) return;
    if (step) {
      history.replaceState({ ...history.state, y: scrollY }, '');
      history.pushState({ dp: step }, '', address);
    } else history.replaceState(history.state, '', address);
  }
  function go(change, step = '') {
    put({ ...at, ...change }, step);
    draw({ top: step === 'page' });
  }

  // ---------- What was asked ----------
  const kept = new Map(); // address -> { at, asked, answer }
  let acted = 0; // how often something was archived, deleted or put back
  function ask(path, { fresh = false } = {}) {
    const had = kept.get(path);
    if (had && !fresh && Date.now() - had.at < FRESH) return had.asked;
    const one = { at: Date.now(), answer: had?.answer || null };
    // An answer that was on its way while something was archived or deleted may be older than that: it is asked for once more.
    const get = (since) => api(path).then((answer) => (since === acted ? (one.answer = answer) : get(acted)));
    one.asked = get(acted).catch((error) => { if (kept.get(path) === one) kept.delete(path); throw error; });
    kept.delete(path);
    kept.set(path, one);
    if (kept.size > 30) kept.delete(kept.keys().next().value);
    return one.asked;
  }
  const soon = (path) => { if (path) ask(path).catch(() => {}); }; // somebody is about to press it
  function pathOf(next) {
    const view = viewOf(next), said = new URLSearchParams();
    if (view === 'start') return START;
    for (const name of view === 'list' ? ['kind', 'place', 'state', 'q', 'of', 'with'] : ['q', 'of']) if (next[name] && !(name === 'q' && next.q.length < LETTERS)) said.set(name, next[name]);
    return START + (view === 'list' ? '/list?' : '/find?') + said;
  }
  const recordPath = (key) => { const cut = key.indexOf(':'); return START + '/one?' + new URLSearchParams({ kind: key.slice(0, cut), id: key.slice(cut + 1) }); };
  const near = (row) => soon(recordPath(keyOf(row)));

  // ---------- The frame ----------
  const back = el('button', { type: 'button', class: 'dp-back', 'aria-label': 'Back to Database', onclick: up, hidden: true }), name = el('span', { text: 'Database' }), help = helpButton('database');
  const title = el('h2', { class: 'lk-title dp-name', tabindex: '-1' }, back, name, help);
  const status = el('p', { class: 'crm-counts', id: 'dp-status', role: 'status' }), feedback = el('p', { class: 'portal-feedback', id: 'database-feedback', role: 'status', tabindex: '-1', hidden: true });
  const refresh = action('Refresh', async () => {
    const free = pause(refresh);
    say(feedback, '');
    for (const one of kept.values()) one.at = 0;
    try { if (ready) await draw({ fresh: true }); else await begin(); } catch (error) { say(feedback, error.message, true); }
    free();
  });
  refresh.classList.add('lk-refresh');
  const typed = el('input', { type: 'search', id: 'dp-q', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search', maxlength: '120', oninput: () => { clearTimeout(typing); typing = setTimeout(search, 350); } });
  const label = el('span', { text: 'Search all data' });
  const places = el('div', { class: 'cd-seg dp-places', role: 'group', 'aria-label': 'Which records' }, Object.entries(PLACES).map(([place, words]) => el('button', { type: 'button', 'data-place': place, 'aria-pressed': 'false', onclick: () => go({ place, state: '' }) }, words, el('span', { class: 'jf-count', hidden: true }))));
  const form = el('form', { class: 'dp-search', role: 'search', onsubmit: (event) => { event.preventDefault(); search(); } }, el('label', {}, label, el('span', { class: 'jf-what' }, typed)));
  const body = el('div', { class: 'dp-body' });
  root.replaceChildren(el('div', { class: 'dp-head' }, title, status, el('div', { class: 'dp-tools' }, form, places, refresh)), feedback, body);
  let typing = 0;
  function search() {
    clearTimeout(typing);
    const q = typed.value.trim();
    if (q !== at.q) go({ q, ...(viewOf(at) === 'found' && !at.of && q.length < LETTERS ? { place: 'use' } : {}) });
  }
  // The way up: what the browser has under this page when it was opened from here, else the first page.
  function up() { if (history.state?.dp === 'page') history.back(); else { put({ ...NONE }); draw({ top: true, to: 'title' }); } }

  // ---------- The first page ----------
  const cards = el('div', { class: 'dp-groups' });
  const shownIn = (kind) => (at.place === 'use' ? kind.n : kind[at.place]);
  const count = (kind) => number(shownIn(kind)) + (at.place === 'use' && kind.more ? '+' : '');
  function drawStart() {
    const none = el('p', { class: 'dp-nothing', text: at.place === 'archived' ? 'Nothing is archived. Open a list, tick what is done with and press Archive.' : 'Nothing is deleted. What somebody deletes waits here for about four weeks, so it can be put back.' });
    const groups = store.groups.map((group) => [group, group.kinds.filter((kind) => at.place === 'use' || kind[at.place])]).filter(([, kinds]) => kinds.length);
    const card = ([group, kinds]) => el('section', { class: 'dp-group', 'data-group': group.group }, el('h3', { text: group.name }), el('ul', {}, kinds.map((kind) => {
      const next = { ...NONE, kind: kind.kind, place: at.place }, ready_ = () => soon(pathOf(next));
      return el('li', {}, el('a', { class: 'dp-kind', href: write(next), 'data-kind': kind.kind, onpointerenter: ready_, onfocus: ready_, onpointerdown: ready_, onclick: (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        go(next, 'page');
      } }, icon(PICTURES[kind.kind], TONES[group.group]), el('span', { class: 'dp-kind-name', text: kind.name }), el('span', { class: 'dp-kind-n', text: count(kind) })));
    })));
    const parts = new Map(groups.map((one) => [one[0].group, card(one)]));
    if (at.place === 'use' && store.space) {
      const { used, most, files, held, saved } = store.space, bar = el('span', { class: 'dp-meter' });
      const fact = (picture, name, value, more) => el('li', {}, el('div', { class: 'dp-kind dp-fact' }, icon(picture, 'muted'), el('span', { class: 'dp-kind-name', text: name }), el('span', { class: 'dp-kind-n' }, value), more));
      bar.style.setProperty('--used', Math.min(100, Math.max(1, used / most * 100)) + '%');
      parts.set('space', el('section', { class: 'dp-group dp-space' }, el('h3', { text: 'Storage' }), el('ul', {}, fact('database', 'Records', size(used) + ' of ' + size(most), bar),
        fact('file', words(files, 'file', 'files'), size(held)), fact('clock', 'Last backup', time(saved) || 'none yet'))));
    }
    cards.replaceChildren(...columnsNow().map((names) => names.map((group) => parts.get(group)).filter(Boolean)).filter((some) => some.length).map((some) => el('div', { class: 'dp-column' }, some)));
    return groups.length ? cards : none;
  }
  for (const one of WINDOWS) one.at.addEventListener('change', () => { if (ready && viewOf(at) === 'start') again(); });

  // ---------- The results of a search, and everything about one person ----------
  function drawFound(answer) {
    if (!answer.kinds.length) return el('p', { class: 'dp-nothing', text: at.of ? 'Nothing of this person fits.' : 'Nothing fits. Try fewer letters, a part of the name or of the email address.' });
    return el('div', { class: 'dp-results' }, answer.kinds.map(({ kind: code, total, rows }) => {
      const kind = store.kinds.get(code), next = { ...NONE, kind: code, place: 'all', q: at.q, of: at.of };
      return el('section', { class: 'dp-found' }, el('div', { class: 'dp-found-head' }, el('h3', {}, icon(PICTURES[code], TONES[kind.group]), el('span', { text: kind.name }), el('small', { text: number(total) })),
        total > rows.length ? Object.assign(action('Show all ' + number(total), () => go(next, 'page')), { onpointerenter: () => soon(pathOf(next)) }) : null), el('ul', { class: 'portal-list dp-list' }, rows.map((row) => recordRow(row, kind, { near, open }))));
    }));
  }

  // ---------- One kind ----------
  const list = kindList({ kinds: store.kinds, owner, near, open, go, say: (text, error) => say(feedback, text, error), put: (...what) => act(...what),
    more: async (data) => {
      const next = await api(pathOf(at) + '&after=' + encodeURIComponent(data.next)), have = new Set(data.rows.map(keyOf));
      data.rows.push(...next.rows.filter((row) => !have.has(keyOf(row))));
      data.next = next.next;
    } });

  // ---------- One record ----------
  const one = openedRecord({ store, owner, put: (...what) => act(...what), read: (key, how) => ask(recordPath(key), how),
    opened: (key) => { if (at.open !== key) put({ ...at, open: key }, at.open ? '' : 'one'); },
    shut: (run) => { if (!at.open) { run?.(); return; } if (history.state?.dp === 'one') stepBack(run); else { put({ ...at, open: '' }); run?.(); } },
    edited, left: (record) => gone(record),
    all: (key) => go({ ...NONE, of: key }, 'page'), hanging: (kind, key) => go({ ...NONE, kind, place: 'all', with: key }, 'page') });
  function open(row, link) { one.show(keyOf(row), { row, opener: link }).catch((error) => say(feedback, error.message, true)); }
  // The record was closed on the page: its step goes too, as if somebody had pressed Back. run comes when the browser is there. passed: another address has come
  // since, by a link that was pressed at once. It stays, and is followed next.
  let leaving = null;
  function stepBack(run = null) {
    const y = scrollY, stay = () => { if (here()) window.scrollTo(0, y); }; // the browser goes to the top
    const there = (passed = false) => {
      if (leaving !== there) return;
      leaving = null;
      at = { ...at, open: '' };
      if (!passed && here() && location.hash !== write(at)) history.replaceState(history.state, '', write(at));
      stay();
      requestAnimationFrame(stay);
      run?.();
    };
    leaving = there;
    history.back();
    setTimeout(there, 600); // it should have come long before
  }

  // ---------- What is done with records ----------
  const act = mover({ owner, kinds: store.kinds, moved });
  // They stand somewhere else now. The numbers, the lists and what a search found follow at once; a record that was opened is read again.
  function moved(moves) {
    acted++;
    for (const { was, now } of moves) {
      const kind = store.kinds.get(was.kind), step = (where, n) => { if (where === 'gone') return; if (where) kind[where] += n; else if (!kind.more) kind.n += n; };
      step(was.place, -1);
      step(now.place, 1);
    }
    for (const [path, { answer }] of kept) {
      const [what, said] = path.slice(START.length).split('?'), of = (kind) => moves.filter(({ was }) => was.kind === kind);
      if (what === '/list' && answer) { const query = Object.fromEntries(new URLSearchParams(said)); shift({ place: 'use', ...query }, answer, of(query.kind)); }
      else if (what === '/find' && answer) for (const part of answer.kinds) shift({ place: 'all', q: '…' }, part, of(part.kind));
      else if (what === '/one') kept.delete(path);
    }
    again();
  }
  const gone = (record) => moved([{ was: record, now: { ...lineOf(record), place: 'gone' } }]);
  function edited(record) {
    const row = lineOf(record), key = keyOf(row);
    for (const [path, { answer }] of kept) {
      if (path === recordPath(key)) kept.delete(path);
      for (const { rows } of answer?.kinds?.[0]?.rows ? answer.kinds : answer?.rows ? [answer] : []) { const index = rows.findIndex((one) => keyOf(one) === key); if (index >= 0) rows[index] = row; }
    }
    again();
  }
  // Draws what is on screen once more from what is kept.
  function again() { const had = kept.get(pathOf(at)); if (had?.answer) paint(had.answer); }

  // ---------- Drawing ----------
  let view = '', turn = 0;
  function paintHead(answer) {
    const now = viewOf(at), kind = store.kinds.get(at.kind), more = store.groups.some((group) => group.kinds.some((one) => one.more));
    back.hidden = now === 'start';
    help.hidden = now !== 'start';
    name.textContent = kind ? kind.name : now === 'found' ? answer?.person?.name || (at.of ? 'One person' : 'Results') : 'Database';
    label.textContent = kind ? 'Search this list' : at.of ? 'Search their records' : 'Search all data';
    if (document.activeElement !== typed && typed.value.trim() !== at.q) typed.value = at.q;
    const filtered = Boolean(at.q || at.of || at.with || at.state), shelf = kind?.shelf, sum = (place) => store.groups.reduce((n, group) => n + group.kinds.reduce((m, one) => m + one[place], 0), 0);
    places.hidden = now === 'found' || (Boolean(kind) && (!shelf || shelf === 'leave'));
    for (const button of places.children) {
      const place = button.dataset.place, n = place === 'archived' || place === 'deleted' ? (kind ? kind[place] : sum(place)) : 0;
      button.hidden = (place === 'all' && !kind) || (shelf === 'archive' && place === 'deleted') || (shelf === 'delete' && place === 'archived');
      button.setAttribute('aria-pressed', String(place === at.place));
      button.firstChild.textContent = placeOf(kind, place);
      button.lastChild.textContent = number(n);
      button.lastChild.hidden = !n || filtered;
    }
    const about = [answer?.person && now === 'list' ? 'of ' + answer.person.name : '', answer?.with ? 'connected with ' + answer.with.title : '', at.q.length >= LETTERS ? 'with “' + at.q + '”' : ''].filter(Boolean).join(' ');
    const told = (n) => records(n) + (about ? ' ' + about : '');
    if (now === 'start') {
      const use = at.place === 'use', words = records(sum(use ? 'n' : at.place));
      status.textContent = use && more ? words.replace(' ', '+ ') : words;
    } else if (!answer) status.textContent = '';
    else if (now === 'found') status.textContent = [answer.person?.emails.join(', '), told(answer.kinds.reduce((n, part) => n + part.total, 0))].filter(Boolean).join(' · ');
    else if (at.state && answer.states) status.textContent = told(answer.states[at.state] || 0);
    else if (answer.total != null) status.textContent = told(answer.total);
    else { const n = at.place === 'all' ? kind.n + kind.archived + kind.deleted : shownIn(kind); status.textContent = records(n).replace(/^[\d,]+/, (words) => words + (kind.more && ['use', 'all'].includes(at.place) ? '+' : '')); }
  }
  const size = (n) => (n < 104857600 ? (n / 1048576).toFixed(1).replace(/\.0$/, '') : Math.round(n / 1048576)) + ' MB';
  // A list counts its records itself, and the numbers of the first page may be older: they follow.
  function learn(answer) {
    const kind = store.kinds.get(at.kind);
    if (!kind || !answer?.states || kind.more || at.place === 'all' || at.q || at.of || at.with) return;
    kind[at.place === 'use' ? 'n' : at.place] = Object.values(answer.states).reduce((sum, n) => sum + n, 0);
  }
  // answer: null while it is on its way.
  function paint(answer) {
    learn(answer);
    const now = viewOf(at);
    view = now + ' ' + at.kind + ' ' + at.of;
    paintHead(answer);
    let part = list.box;
    if (now === 'list') list.show(at, answer); else part = now === 'start' ? drawStart() : answer ? drawFound(answer) : el('div', { class: 'dp-results' });
    if (body.firstChild !== part || body.children.length !== 1) body.replaceChildren(part);
    body.removeAttribute('aria-busy');
  }

  // fresh: asked again also when the answer is new. top: another page, which begins at its top. y: where the page stood when it was left. to: what has the keyboard then.
  async function draw({ fresh = false, top = false, y = null, to = null } = {}) {
    const mine = ++turn, path = pathOf(at), had = kept.get(path), other = view !== viewOf(at) + ' ' + at.kind + ' ' + at.of;
    const settle = () => { if (top) window.scrollTo(0, 0); if (y !== null) stand(y); focusOn(to || (top ? 'title' : null)); };
    say(feedback, '');
    if (had?.answer && !fresh) {
      paint(had.answer);
      settle();
      if (Date.now() - had.at >= FRESH) renew(path);
      return;
    }
    if (fresh && had?.answer) { await renew(path, true); return; }
    let stands = false;
    const wait = setTimeout(() => { if (mine !== turn) return; if (other) { stands = true; paint(null); settle(); } else body.setAttribute('aria-busy', 'true'); }, PATIENCE);
    try {
      const answer = await ask(path, { fresh });
      if (mine !== turn) return;
      if (path === START) take(answer);
      paint(answer);
      if (!stands) settle(); else if (y !== null) stand(y);
    } catch (error) {
      if (mine !== turn) return;
      if (other && !stands) { paint(null); settle(); }
      body.removeAttribute('aria-busy');
      if (viewOf(at) === 'list') list.box.querySelector('.is-ghost')?.replaceChildren();
      say(feedback, error.message + ' ', true);
      feedback.append(action('Try again', () => draw({ fresh: true })));
    } finally { clearTimeout(wait); }
  }
  // Reads what is on screen again. Nothing moves under a hand: when somebody is at work by then, it waits.
  async function renew(path, now = false) {
    const old = kept.get(path)?.answer;
    try {
      const answer = await ask(path, { fresh: true });
      if (path === START) take(answer);
      else if (old?.rows && answer.rows && old.rows.length > answer.rows.length && answer.next) { // the parts somebody opened below stay
        const have = new Set(answer.rows.map(keyOf)), end = answer.rows.at(-1).at;
        answer.rows.push(...old.rows.filter((row) => row.at <= end && !have.has(keyOf(row))));
        answer.next = old.next;
      }
      const show = () => { if (pathOf(at) === path && (path === START || kept.get(path)?.answer === answer)) paint(answer); };
      if (now || !inUse(body)) show(); else whenFree('database', show, body);
    } catch (error) { if (now) throw error; }
  }
  // The numbers of all kinds. The lists hold on to the kinds, so each stays the same object.
  function take(answer) {
    const known = store.kinds;
    store.groups = answer.groups.map((group) => ({ ...group, kinds: group.kinds.map((kind) => { const same = known.get(kind.kind); if (same) return Object.assign(same, kind); known.set(kind.kind, kind); return kind; }) }));
    store.space = answer.space;
  }
  // The browser goes to the top of the page by itself, and takes the keyboard when the address is the name of the page: both are given back, now and in the next picture.
  function stand(y) { const go_ = () => { if (here()) window.scrollTo(0, y); }; go_(); requestAnimationFrame(go_); }
  function focusOn(what) {
    if (!what) return;
    const give = () => {
      const node = what === 'title' ? title : body.querySelector(what);
      if (here() && node && (document.activeElement === document.body || !document.activeElement?.isConnected || what === 'title')) node.focus({ preventScroll: true });
    };
    give();
    if (what !== 'title') requestAnimationFrame(give);
  }

  // The address says something else: Back, Forward, a link or the menu.
  function follow(event) {
    if (!ready) return;
    if (!here()) { one.leave(); at = { ...at, open: '' }; return; } // Back opens it again
    if (leaving) { leaving(location.href !== event.newURL); return; }
    const was = at, y = history.state?.y ?? null;
    at = read();
    const same = write({ ...at, open: '' }) === write({ ...was, open: '' });
    if (at.open !== was.open || !at.open) { if (!at.open) one.leave(); }
    typed.value = at.q;
    if (!same || !view) draw({ y: y ?? (was.open && same ? null : 0), to: !at.open && viewOf(at) === 'start' && was.kind ? `[data-kind="${was.kind}"]` : null });
    else if (y !== null) stand(y);
    if (at.open && at.open !== was.open) one.show(at.open).catch((error) => say(feedback, error.message, true));
  }
  window.addEventListener('hashchange', follow);

  // ---------- News ----------
  const stale = () => { for (const one_ of kept.values()) one_.at = 0; };
  window.addEventListener('gh:customer-changed', stale);
  onNews(root, { key: 'database-news', about: ({ own }) => !own, drawn: body, off: stale, read: (free) => {
    const path = pathOf(at), asked = kept.get(path)?.at || 0;
    stale();
    if (ready && Date.now() - asked > OLD && free()) renew(path);
  } });

  async function begin() {
    say(feedback, '');
    at = read();
    const slow = setTimeout(() => { status.textContent = 'Loading…'; }, 400);
    try {
      if (viewOf(at) !== 'start') soon(pathOf(at)); // both at once
      if (at.open) soon(recordPath(at.open));
      take(await ask(START));
    } catch (error) {
      say(feedback, error.message + ' ', true);
      feedback.append(action('Try again', begin));
      return;
    } finally { clearTimeout(slow); status.textContent = ''; }
    ready = true;
    at = read();
    typed.value = at.q;
    await draw();
    if (at.open) one.show(at.open).catch((error) => say(feedback, error.message, true));
  }
  whenViewOpens(root, begin);
  onTabOpen(root, () => { if (ready && onScreen(root)) { const path = pathOf(at); if (Date.now() - (kept.get(path)?.at || 0) > FRESH) renew(path); } });
}

whenStaffReady(start);
