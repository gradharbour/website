// Operations > Jobs found > Jobs: the search, as on a job portal (docs/SCRAPE-STUDIO.md, "The job search"). The page holds every open job, so each filter
// answers at once and costs the server nothing: staff-jobs-search.js looks through them. What is looked for stands in the address of the page, so a link
// shows a colleague the same. For one customer the search begins with their roles and languages, and each job says how it fits them.
import { api, plainText } from '/portal-shared.js';
import { pick } from '/staff-pick.js';
import { chip, copy, dublinDay, el, say, when } from '/staff-crm-kit.js';
import { drop } from '/staff-customer-kit.js';
import { filterRow, shortly, switched } from '/staff-filter-row.js';
import { askName } from '/staff-jobs-ask.js';
import { DAYS, EXTRAS, PAYS, SORTS, allOf, blank, inTowns, landName, look, placesOf, readAddress, readWhere, tidy, tongueName, townsOf, writeAddress } from '/staff-jobs-search.js';
import { LEVELS, PAGE, TERMS, WAYS, action, addedWords, jobRow, listOf, listed, number, tickBar, words } from '/staff-jobs-rows.js';

const SAID = { none: 'Not said' };
const LEVEL = { ...LEVELS, ...SAID }, WAY = { ...WAYS, remote: 'Remote jobs', ...SAID }, TERM = { ...TERMS, ...SAID };
// Where the name of the filter does not stand beside it.
const inFull = (names, unsaid) => (one) => (one === 'none' ? unsaid : names[one]);
const wayWords = inFull(WAY, 'Way of working not said'), levelWords = inFull(LEVEL, 'Level not said'), termWords = inFull(TERM, 'Job type not said');
const DAY = { 1: 'Since yesterday', 3: 'Last 3 days', 7: 'Last 7 days', 14: 'Last 14 days', 30: 'Last 30 days' };
const AGAIN = { new: 'Posted for the first time', again: 'Posted again' };
const PAY = Object.fromEntries(PAYS.map((pay) => [pay, pay === 'given' ? 'Pay is given' : 'From €' + number(pay) + ' a year']));
const EXTRA = { new: 'New since your last visit', emails: 'With HR emails', direct: 'No agencies', visa: 'Sponsorship offered', visaok: 'Without those that refuse sponsorship' };
const SORT = { best: 'Best match', new: 'Newest', employer: 'Employer, A to Z', pay: 'Highest pay' };
// Each filter when it is taken off: the words, and what it becomes.
const OFF = { q: ['Any job', { q: '' }], where: ['Any place', { where: '' }], land: ['Any country', { land: [] }], speak: ['Any language', { speak: ['any'] }], way: ['Any way of working', { way: [] }], days: ['Any date', { days: '' }], again: ['Posted once or again', { again: '' }],
  level: ['Any level', { level: [] }], terms: ['Any job type', { terms: [] }], pay: ['Any pay', { pay: '' }], employer: ['Any employer', { employer: [] }] };
const MARKS = 50, SOON = 300; // the jobs of one question about marks, and the milliseconds after the last change before it is asked
const link = (text, onclick) => el('button', { type: 'button', class: 'crm-link', text, onclick });
const asText = (state) => writeAddress(state).toString();
// A button of the mouse is down: a row that is drawn anew now would lose the press.
let held = false;
addEventListener('mousedown', () => { held = true; }, true);
for (const type of ['mouseup', 'dragend', 'keydown']) addEventListener(type, () => { held = false; }, true);
const roleWords = (role) => role.replace(/\s*\(.*?\)/g, '').trim();

// A search in one line: "sales in Dublin · Remote jobs · Ireland · Last 7 days".
export function inWords(state) {
  const parts = [[state.q, state.where ? 'in ' + state.where : ''].filter(Boolean).join(' '), ...state.way.map(wayWords), state.land.map(landName).join(', '), state.speak.includes('any') ? 'Any language' : state.speak.length ? 'Speaks ' + listed(state.speak.map(tongueName)) : '', DAY[state.days], AGAIN[state.again],
    ...state.level.map(levelWords), ...state.terms.map(termWords), PAY[state.pay], state.employer.join(', '), ...state.more.map((one) => EXTRA[one])].filter(Boolean);
  return parts.join(' · ').replace(/^./, (letter) => letter.toUpperCase());
}

// store: { start, jobs, byId, since, open }. open(id, more): shows one job. address(): the address of the page follows. change(customer, data): what is on a
// customer's list. ask({ titles, places, ways, levels }): the form of a request. send(data): a request at once. countries(): where it is chosen which countries
// are read, and keep(codes) adds some.
export function jobBoard({ store, open, address, change, ask, send, countries, keep }) {
  let state = blank(), base = state;  // base: as it was before the letters that are being typed
  let sort = '', shown = PAGE, customer = null, only = null, before = null, result = null, news = null;
  let drawn = null; // the search that the list on screen answers
  const marks = new Map(); // "customer job" -> what the server said
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-board-feedback', role: 'status', tabindex: '-1', hidden: true });
  const pool = () => (only ? store.jobs.filter((job) => only.ids.has(job.id)) : store.jobs);
  let places = placesOf([]), towns = [];
  const options = () => ({ today: dublinDay(), emails: store.start?.emails, since: store.since, same: store.start?.words.same, places });
  const n = (key, value) => (result ? result.counts[key].get(value) || 0 : null), every = (key) => (result ? result.found.length + result.without[key] : 0);

  // ---------- What and where ----------
  const what = el('input', { type: 'search', name: 'q', maxlength: '300', autocomplete: 'off', enterkeyhint: 'search' });
  const jobsOf = (count) => words(count, 'job', 'jobs');
  // What "Where" offers: remote jobs, whole countries and towns. While it is open, how many jobs each has for everything else that is looked for.
  let where = null, counted = { key: null, lines: [] };
  const spots = () => [{ value: 'remote', label: 'Remote jobs' }, ...[...new Set(store.jobs.flatMap((job) => job.lands))].map((code) => ({ value: allOf(code), label: allOf(code).replace('a', 'A'), code })), ...towns.map((town) => ({ value: town, label: town, town }))];
  function placeLines() {
    if (!result || where?.opener.getAttribute('aria-expanded') !== 'true') return spots();
    const key = [store.version, only?.ask.id, asText({ ...state, where: '' })].join(' ');
    if (counted.key !== key) {
      const { found } = look(pool(), { ...state, where: '' }, options()), inTown = inTowns(found, towns), inLand = new Map();
      for (const job of found) for (const code of job.lands) inLand.set(code, (inLand.get(code) || 0) + 1);
      const lines = spots().map((one) => ({ ...one, n: one.code ? inLand.get(one.code) || 0 : one.town ? inTown.get(one.town) : found.filter((job) => job.way === 'remote').length }));
      counted = { key, lines: [lines[0], ...lines.slice(1).filter((one) => one.n).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))].map((one) => ({ ...one, more: jobsOf(one.n) })) };
    }
    return counted.lines;
  }
  where = pick('Town, country or remote', 'where', { many: true, own: true, maxlength: '100', choices: placeLines });
  const form = el('form', { class: 'jf-search', id: 'jf-search', role: 'search', 'aria-label': 'Find a job' }, el('label', { class: 'jf-what' }, 'Job title, skill or employer', what), where, el('button', { type: 'submit', class: 'button primary', text: 'Find jobs' }));
  // While somebody types the list follows. When they are done, a country, "remote" or "part time" among the words becomes the filter it is.
  let typing = 0;
  what.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { state = tidy({ ...base, q: what.value }, places.known); begin(); }, 200); });
  const settled = () => asText(state) === drawn;
  function settle() {
    clearTimeout(typing);
    state = base = tidy({ ...base, q: what.value, where: where.field.value }, places.known);
    fillBoxes();
    if (settled()) return;
    // The press that ended the typing may be on a row of the list: it gets there first.
    if (held) addEventListener('mouseup', () => setTimeout(() => { if (!settled()) begin(); }), { once: true, capture: true }); else begin();
  }
  function fillBoxes() {
    what.value = state.q;
    if (where.field.value !== state.where) { where.fill(state.where); where.again(); }
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (matchMedia('(pointer: coarse)').matches) what.blur(); // the keyboard of a phone covers the jobs
    settle();
  });
  what.addEventListener('change', settle);
  where.field.addEventListener('change', () => { if (where.field.value !== state.where) settle(); });

  // ---------- The filters ----------
  function set(part) {
    state = base = { ...state, ...part };
    fillBoxes();
    begin();
  }
  const several = (key, lines, label = '') => ({ label, lines, has: (value) => state[key].includes(value), set: (value, on) => set({ [key]: switched(state[key], value, on) }) });
  const oneOf = (key, lines, label = '') => ({ label, lines, one: true, has: (value) => state[key] === value, set: (value) => set({ [key]: value }) });
  const named = (key, names) => () => Object.entries(names).map(([value, text]) => [value, text, n(key, value)]);
  const byCount = (lines) => lines.sort((a, b) => b[2] - a[2] || a[1].localeCompare(b[1]));
  // Every country a job names, what is chosen, and what is read.
  const landLines = () => byCount([...new Set([...store.jobs.flatMap((job) => job.lands), ...state.land, ...(store.start?.keep.countries || [])])].map((code) => [code, landName(code), n('land', code)]));
  const tongueLines = () => byCount([...new Set([...(result?.counts.speak.keys() || []), ...state.speak])].filter((code) => !['', 'any', 'en', 'xx'].includes(code)).map((code) => [code, tongueName(code), n('speak', code)]));
  const employerLines = () => byCount([...new Set([...(result?.counts.employer.keys() || []), ...state.employer])].map((name) => [name, name, n('employer', name)]));
  const elsewhere = () => state.way.filter((one) => one !== 'remote'); // Remote jobs has a button of its own
  const filters = filterRow([
    { name: 'Remote jobs', press: () => set({ way: switched(state.way, 'remote', !state.way.includes('remote')) }), on: () => state.way.includes('remote'), count: () => n('way', 'remote') },
    { name: 'Date posted', says: () => [DAY[state.days], AGAIN[state.again]].filter(Boolean).join(', ').replace(/, P/, ', p'), clear: () => set({ days: '', again: '' }), parts: [
      oneOf('days', () => [['', 'Any date', every('days')], ...DAYS.map((days) => [days, DAY[days], n('days', days)])], 'When'),
      oneOf('again', () => [['', 'First time or again', every('again')], ...named('again', AGAIN)()], 'Reposted')] },
    { name: 'Country', find: 'Find a country', says: () => shortly(state.land.map(landName)), clear: () => set({ land: [] }), parts: [several('land', landLines)], more: ['Read jobs in other countries', countries] },
    { name: 'Languages', find: 'Find a language', rest: () => 'Languages: English', says: () => (state.speak.includes('any') ? 'any' : state.speak.length ? 'English and ' + shortly(state.speak.map(tongueName)) : ''), clear: () => set({ speak: [] }), parts: [
      { label: 'What a job may ask for', one: true, lines: () => [['', 'English is enough', n('speak', '')], ['any', 'Any language', n('speak', 'any')]], has: (value) => (value === 'any') === state.speak.includes('any') && (value === 'any' || !state.speak.length), set: (value) => set({ speak: value ? [value] : [] }) },
      { ...several('speak', tongueLines, 'They speak this too'), set: (value, on) => set({ speak: switched(state.speak.filter((code) => code !== 'any'), value, on) }) }] },
    { name: 'Level', says: () => shortly(state.level.map((one) => LEVEL[one])), clear: () => set({ level: [] }), parts: [several('level', named('level', LEVEL))] },
    { name: 'Job type', says: () => shortly(state.terms.map((one) => TERM[one])), clear: () => set({ terms: [] }), parts: [several('terms', named('terms', TERM))] },
    { name: 'Pay', says: () => PAY[state.pay] || '', clear: () => set({ pay: '' }), parts: [oneOf('pay', () => [['', 'Any pay', every('pay')], ...PAYS.map((pay) => [pay, PAY[pay], n('pay', pay)])])] },
    { name: 'Employer', find: 'Find an employer', says: () => shortly(state.employer), clear: () => set({ employer: [] }), parts: [several('employer', employerLines)] },
    { name: 'More', says: () => shortly([...elsewhere().map(wayWords), ...state.more.map((one) => EXTRA[one])]), clear: () => set({ way: state.way.filter((one) => one === 'remote'), more: [] }), parts: [
      several('more', () => EXTRAS.filter((one) => one !== 'new' || store.since).map((one) => [one, EXTRA[one], n('more.' + one, one)]), 'Only'),
      several('way', () => named('way', WAY)().filter(([one]) => one !== 'remote'), 'Way of working')] },
  ], { label: 'Filters', show: () => 'Show ' + jobsOf(result?.found.length || 0), any: () => [...writeAddress({ ...state, q: '', where: '' })].length > 0, reset: () => set({ ...blank(), q: state.q, where: state.where }) });
  filters.paint(); // its names, while the jobs are on their way

  // ---------- Searches the team keeps ----------
  const kept = () => store.start?.searches || [];
  async function keepSearch(line) {
    try {
      const { search } = await api('/api/staff/jobs-found/searches', { method: 'POST', data: { query: asText(state) } });
      store.start.searches = [search, ...kept().filter((one) => one.id !== search.id)];
      say(line, 'Saved. The whole team sees it under Saved searches.');
    } catch (error) { say(line, error.message, true); }
    line.focus();
  }
  async function forget(one, line) {
    try {
      await api('/api/staff/jobs-found/searches/' + one.id, { method: 'DELETE' });
      store.start.searches = kept().filter((other) => other.id !== one.id);
      say(line, 'Taken off: ' + inWords(readAddress(new URLSearchParams(one.query))) + '.');
    } catch (error) { say(line, error.message, true); }
    line.focus();
  }
  const searches = drop('Saved searches', () => {
    const lines = kept().map((one) => {
      const its = readAddress(new URLSearchParams(one.query)), found = look(store.jobs, its, options()).found, fresh = store.since ? found.filter((job) => job.came > store.since).length : 0, name = inWords(its);
      return el('li', { class: 'jf-kept' }, el('button', { type: 'button', class: 'cd-pop-item', onclick: () => { [only, sort] = [null, '']; set({ ...blank(), ...its }); } }, el('span', {}, name, el('small', { text: jobsOf(found.length) + (fresh ? ', ' + number(fresh) + ' new' : '') }))),
        el('button', { type: 'button', class: 'jf-off', 'aria-label': 'Take off: ' + name, text: '×', onclick: () => forget(one, feedback) }));
    });
    const now = asText(state);
    return [lines.length ? el('ul', { class: 'jf-kepts' }, lines) : el('p', { class: 'jf-pop-note', text: 'None yet. Search for something, then save it here for the whole team.' }),
      now && !kept().some((one) => one.query === now) ? el('button', { type: 'button', class: 'button primary compact', text: 'Save this search', onclick: () => keepSearch(feedback) }) : null];
  });

  // ---------- The results ----------
  const list = el('ul', { class: 'portal-list jf-list', id: 'jf-list' }), count = el('p', { class: 'jf-count-line', id: 'jf-found', role: 'status' }), hints = el('div', { class: 'jf-hints' });
  const order = el('select', { 'aria-label': 'Order of the jobs', onchange: () => { sort = order.value; begin(); } }, SORTS.map((value) => el('option', { value, text: SORT[value] })));
  const sites = () => [...new Set((result?.found || []).filter((job) => job.site && !store.start.emails[job.site]).map((job) => job.site))];
  const others = drop('…', () => {
    const wanted = sites().slice(0, 60);
    return [el('button', { type: 'button', class: 'cd-pop-item', text: 'Copy the link to this search', onclick: async () => { say(feedback, await copy(location.href) ? 'Copied. A colleague who opens it sees the same.' : 'The link stands in the address of the page.'); } }),
      wanted.length ? el('button', { type: 'button', class: 'cd-pop-item', text: 'Find HR emails of ' + words(wanted.length, 'employer', 'employers') + ' here', onclick: () => emailsOf(wanted) }) : null,
      el('button', { type: 'button', class: 'cd-pop-item', text: 'Ask Scrape Studio for more like this', onclick: askMore })];
  }, { quiet: true, name: 'More for this search' });
  const more = action('Show more', () => { const from = shown; shown += PAGE; list.append(...result.found.slice(from, shown).map(rowOf)); after(); });
  const bar = tickBar(list, { add: addMany });
  const side = el('div', { class: 'jf-head-side', hidden: true }, searches, order, others); // there is nothing to order or to open before the jobs are here
  const box = el('div', { class: 'jf-results' }, el('div', { class: 'jf-head' }, count, side), hints, feedback, list, more, bar.node);
  more.hidden = true;

  async function emailsOf(wanted) {
    try {
      await send({ kind: 'people', ask: { companies: wanted } });
      say(feedback, 'Asked for ' + words(wanted.length, 'employer', 'employers') + '. Requests shows how far it is, and the addresses come under HR emails.');
    } catch (error) { say(feedback, error.message, true); }
    feedback.focus();
  }
  // The form of a request, with what is looked for here. A country has its plain name there.
  function askMore() {
    const spots = readWhere(state.where, places.belongs), titles = state.q.split(',').map((one) => one.replace(/["“”]/g, '').trim()).filter((one) => one && !one.startsWith('-'));
    ask({ titles, places: [...new Set([...state.where.split(',').map((one) => one.trim().replace(/^all of (?:the )?/i, '')).filter((one) => one && !/^remote$/i.test(one)), ...state.land.filter((code) => !['EU', 'WW'].includes(code)).map(landName)])],
      ways: [...new Set([...state.way.filter((one) => one !== 'none'), ...(spots.length === 1 && spots[0].remote ? ['remote'] : [])])], levels: state.level.filter((one) => one !== 'none') });
  }

  function rowOf(job) {
    const mark = marks.get(key(job.id)), row = jobRow(job, { open: (one, title, keyboard) => open(one.id, { customer, opener: title, keyboard }), isNew: Boolean(store.since) && job.came > store.since, isOpen: store.open === job.id, emails: store.start.emails[job.site] || 0, speaks: customer?.speaks,
      tick: customer ? (mark?.role ? el('span', { class: 'jf-tick-box' }) : bar.tick(job)) : null });
    if (mark) row.mark(mark, theirs(mark));
    return row;
  }
  const theirs = (mark) => (mark.role ? [chip('On ' + listOf(customer.name), 'good')] : mark.skipped ? [chip('Skipped', 'muted', 'The team took it off for them')] : []);

  function focus() { count.tabIndex = -1; count.focus(); }
  // A press that changes the search and is gone afterwards: the keyboard goes on at the number of jobs.
  const turnTo = (text, part) => link(text, () => { set(part()); focus(); });
  // What stands over the list: why some are missing, and what one press changes.
  function hintsNow() {
    const lines = [], { found, without, also } = result, line = (...parts) => lines.push(el('p', { class: 'jf-hint' }, parts.flat()));
    if (news) line('The list has changed since you opened it. ', link('Show the new one', () => { news?.(); focus(); }));
    if (only) line('These are from “' + askName(only.ask) + '”, ' + when(only.ask.doneAt || only.ask.askedAt) + '. ', turnTo('Show all jobs', () => { only = null; return blank(); }));
    if (customer) line(customer.roles.length ? customer.name + ' looks for ' + customer.roles.join(', ') + '.' : customer.name + ' has no target role yet, so no job can be compared.', customer.roles.length && state.q !== rolesOf(customer) ? [' ', turnTo('Look for their roles', () => startOf(customer))] : null,
      customer.town && !plainText(state.where).includes(plainText(customer.town)) ? [' ', turnTo('Only ' + customer.town + ' and remote', () => ({ where: customer.town + ', remote' }))] : null);
    if (also.length) line('Also found by: ' + also.join(', ') + '.');
    const extra = [without.speak && !state.speak.includes('any') ? [words(without.speak, 'more needs', 'more need') + ' another language. ', turnTo('Show them', () => ({ speak: ['any'] }))] : null,
      state.where && !/\bremote\b/i.test(state.where) && !state.way.includes('remote') ? [turnTo('Also remote jobs', () => ({ where: state.where + ', remote' }))] : null].filter(Boolean);
    if (extra.length && found.length) line(...extra.flatMap((one, index) => (index ? [' ', ...one] : one)));
    const missing = [...new Set([...state.land, ...readWhere(state.where, places.belongs).map((one) => one.land)])].filter((code) => code && !['EU', 'WW'].includes(code) && !store.start.keep.countries.includes(code));
    if (missing.length) line(listed(missing.map(landName)) + (missing.length === 1 ? ' is' : ' are') + ' not read. Only jobs that are also in ' + listed(store.start.keep.countries.map(landName), ' or ') + ' are here. ', link('Read ' + listed(missing.map(landName)) + ' too', () => keep(missing)));
    hints.replaceChildren(...lines);
  }
  // Nothing fits: which one filter is in the way, and how many jobs are there without it.
  function nothing() {
    const ways = Object.entries(result.without).filter(([, count]) => count).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => {
      const [text, part] = OFF[name] || ['Not only “' + EXTRA[name.slice(5)] + '”', { more: state.more.filter((one) => one !== name.slice(5)) }];
      return action(text + ': ' + jobsOf(count), () => { set(part); focus(); });
    });
    return el('li', { class: 'empty jf-nothing' }, el('p', { text: !store.jobs.length ? 'No jobs are here yet.' : only && !pool().length ? 'None of these jobs is open any more.' : ways.length ? 'No job fits all of this. Without one of these there are some:' : 'No job here is like this.' }), el('div', { class: 'portal-actions' }, ways, action('Ask Scrape Studio', askMore)));
  }

  const key = (id) => (customer?.id || '') + ' ' + id;
  let waits = 0;
  // Whose list a job is on, and how it fits: asked for the rows on screen, a moment after the last change.
  function askMarks() {
    clearTimeout(waits);
    waits = setTimeout(async () => {
      const whom = customer?.id || '', ids = result.found.slice(0, shown).map((job) => job.id).filter((id) => !marks.has(key(id)));
      try {
        for (let at = 0; at < ids.length; at += MARKS) {
          const { marks: said } = await api('/api/staff/jobs-found/marks?ids=' + ids.slice(at, at + MARKS) + (whom ? '&customer=' + encodeURIComponent(whom) : ''));
          for (const id of ids.slice(at, at + MARKS)) marks.set(whom + ' ' + id, said[id] || {});
          if ((customer?.id || '') === whom) for (const row of list.children) paintMark(row);
        }
      } catch { /* the rows stay as they are, and the server says it again when somebody adds */ }
    }, SOON);
  }
  function paintMark(row) {
    const id = Number(row.dataset.id), mark = marks.get(key(id)), box = row.querySelector?.('.jf-tick-box');
    if (!mark || !row.mark) return;
    row.mark(mark, theirs(mark));
    if (!box) return;
    // What is on their list has no box to tick. It has one again when somebody took it off.
    if (!mark.role) { if (!box.firstChild) { box.replaceWith(bar.tick(store.byId.get(id))); bar.paint(); } return; }
    box.replaceChildren();
    bar.ticked.delete(id);
    bar.paint();
  }

  // Another search begins with its first page and nothing ticked. same: it is the same search over a newer list, and what somebody works with stays.
  function begin(same = false) {
    if (!same) { shown = PAGE; bar.ticked.clear(); }
    if (!store.start) return;
    result = look(pool(), state, { ...options(), sort });
    drawn = asText(state);
    if (same) { const here = new Set(result.found.slice(0, shown).map((job) => job.id)); for (const id of [...bar.ticked]) if (!here.has(id)) bar.ticked.delete(id); }
    paint();
    address();
  }
  function paint() {
    const { found } = result;
    count.textContent = jobsOf(found.length) + (customer ? ' for ' + customer.name : '');
    order.value = result.sort;
    hintsNow();
    list.replaceChildren(...(found.length ? found.slice(0, shown).map(rowOf) : [nothing()]));
    after();
    filters.paint();
  }
  function after() {
    const left = result.found.length - shown;
    more.hidden = left <= 0;
    more.textContent = 'Show ' + Math.min(PAGE, Math.max(left, 0)) + ' more';
    if (customer) bar.paint(); else bar.hide();
    askMarks();
  }

  async function addMany(ids) {
    const whom = customer;
    bar.busy();
    try {
      const answer = await change(whom, { action: 'add', jobs: ids });
      say(feedback, addedWords(answer, whom.name), !answer.added.length);
    } catch (error) { say(feedback, error.message, true); }
    bar.paint();
    feedback.focus();
  }

  const rolesOf = (one) => one.roles.map(roleWords).join(', ').slice(0, 300);
  const startOf = (one) => ({ ...blank(), q: rolesOf(one), speak: one.speaks.filter((code) => code !== 'en') });
  return {
    form, filters: filters.node, box, list, focus, count,
    // What the address says besides the customer and the opened job: the search, the order when somebody chose one, and the request whose jobs these are.
    get query() {
      const said = writeAddress(state);
      if (sort) said.set('sort', sort);
      if (only) said.set('ask', only.ask.id);
      return said;
    },
    // The jobs came, or came anew. What is looked for stays, and as many are shown as before.
    fill() {
      [places, towns, news] = [placesOf(store.jobs), townsOf(store.jobs).map(([town]) => town), null];
      side.hidden = false;
      where.again();
      marks.clear();
      begin(true);
    },
    // The same jobs once more: what is on whose list may be different now.
    again() { marks.clear(); if (result) begin(true); },
    news(run) { news = run; if (result) hintsNow(); },
    // From an address, or from another part of the page.
    set: (part, order = '') => { [only, sort] = [null, SORTS.includes(order) ? order : '']; set({ ...blank(), ...part }); },
    // The jobs a request found, whatever they ask for.
    from(ask, ids, part = {}, order = '') { [only, sort] = [{ ask, ids: new Set(ids) }, SORTS.includes(order) ? order : '']; set({ ...blank(), speak: ['any'], ...part }); },
    // For whom it is. Their roles and languages fill the search, and it is as before when they are gone.
    forCustomer(next) {
      if (next?.id === customer?.id) { customer = next; return; }
      if (next && !customer) before = state;
      [customer, only, sort] = [next, null, ''];
      say(feedback, '');
      set(next ? startOf(next) : before || blank());
      if (!next) before = null;
    },
    // Something changed for a customer: what was known about these jobs is asked for again.
    changed(id, jobs) {
      for (const name of [...marks.keys()]) if ((!jobs && name.startsWith(id + ' ')) || jobs?.some((job) => name.endsWith(' ' + job))) marks.delete(name);
      if (result) askMarks();
    },
    // A colleague changed something: the same for all of them.
    forget() { marks.clear(); if (result) askMarks(); },
  };
}
