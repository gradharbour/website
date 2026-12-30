// Operations > Jobs found > Jobs: the search, as on a job portal (docs/SCRAPE-STUDIO.md, "The job search"). The page holds every open job, so each filter
// answers at once and costs the server nothing: staff-jobs-search.js looks through them. What is looked for stands in the address of the page, so a link
// shows a colleague the same. For one customer the search begins with their roles and languages, and each job says how it fits them.
import { api } from '/portal-shared.js';
import { pick } from '/staff-pick.js';
import { chip, copy, dublinDay, el, say, when } from '/staff-crm-kit.js';
import { drop } from '/staff-customer-kit.js';
import { filterRow, shortly, switched } from '/staff-filter-row.js';
import { askName } from '/staff-jobs-ask.js';
import { DAYS, EXTRAS, PAYS, SORTS, blank, landName, look, readAddress, tidy, tongueName, townsOf, wordsOf, writeAddress } from '/staff-jobs-search.js';
import { LEVELS, PAGE, TERMS, WAYS, action, jobRow, listOf, listed, number, tickBar, words } from '/staff-jobs-rows.js';

const SAID = { none: 'Not said' };
const LEVEL = { ...LEVELS, ...SAID }, WAY = { ...WAYS, remote: 'Remote jobs', ...SAID }, TERM = { ...TERMS, ...SAID };
// Where the name of the filter does not stand beside it.
const inFull = (names, unsaid) => (one) => (one === 'none' ? unsaid : names[one]);
const wayWords = inFull(WAY, 'Way of working not said'), levelWords = inFull(LEVEL, 'Level not said'), termWords = inFull(TERM, 'Job type not said');
const DAY = { 1: 'Since yesterday', 3: 'Last 3 days', 7: 'Last 7 days', 14: 'Last 14 days', 30: 'Last 30 days' };
const AGAIN = { new: 'Posted for the first time', again: 'Posted again' };
const PAY = Object.fromEntries(PAYS.map((pay) => [pay, pay === 'given' ? 'Pay is given' : 'From ' + number(pay) + ' a year']));
const EXTRA = { new: 'New since your last visit', emails: 'With HR emails', direct: 'No agencies', visa: 'Sponsorship offered', visaok: 'Without those that refuse sponsorship' };
const SORT = { best: 'Best match', new: 'Newest', employer: 'Employer, A to Z', pay: 'Highest pay' };
// Each filter when it is taken off: the words, and what it becomes.
const OFF = { q: ['Any job', { q: '' }], where: ['Any place', { where: '' }], land: ['Any country', { land: [] }], speak: ['Any language', { speak: ['any'] }], way: ['Any way of working', { way: [] }], days: ['Any date', { days: '' }], again: ['Posted once or again', { again: '' }],
  level: ['Any level', { level: [] }], terms: ['Any job type', { terms: [] }], pay: ['Any pay', { pay: '' }], employer: ['Any employer', { employer: [] }] };
const MARKS = 50, SOON = 300; // the jobs of one question about marks, and the milliseconds after the last change before it is asked
const link = (text, onclick) => el('button', { type: 'button', class: 'crm-link', text, onclick });
const roleWords = (role) => role.replace(/\s*\(.*?\)/g, '').trim();

// A search in one line: "sales in Dublin · Remote jobs · Ireland · Last 7 days".
export function inWords(state) {
  const parts = [[state.q, state.where ? 'in ' + state.where : ''].filter(Boolean).join(' '), ...state.way.map(wayWords), state.land.map(landName).join(', '), state.speak.includes('any') ? 'Any language' : state.speak.length ? 'Speaks ' + listed(state.speak.map(tongueName)) : '', DAY[state.days], AGAIN[state.again],
    ...state.level.map(levelWords), ...state.terms.map(termWords), PAY[state.pay], state.employer.join(', '), ...state.more.map((one) => EXTRA[one])].filter(Boolean);
  return parts.join(' · ').replace(/^./, (letter) => letter.toUpperCase());
}

// store: { start, jobs, byId, since, open }. open(id, more): shows one job. address(): the address of the page follows. change(customer, data): what is on a
// customer's list. ask({ titles, places }): the form of a request. send(data): a request at once. countries(): where it is chosen which countries are read.
export function jobBoard({ store, open, address, change, ask, send, countries, keep }) {
  let state = blank(), base = state;  // base: as it was before the letters that are being typed
  let sort = '', shown = PAGE, customer = null, only = null, before = null, result = null, news = null;
  const marks = new Map(); // "customer job" -> what the server said
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-board-feedback', role: 'status', tabindex: '-1', hidden: true });
  const pool = () => (only ? store.jobs.filter((job) => only.ids.has(job.id)) : store.jobs);
  const options = () => ({ today: dublinDay(), emails: store.start?.emails, since: store.since, same: store.start?.words.same });
  const n = (key, value) => result?.counts[key]?.get(value) || 0, every = (key) => (result ? result.found.length + result.without[key] : 0);

  // ---------- What and where ----------
  const what = el('input', { type: 'search', name: 'q', maxlength: '300', autocomplete: 'off', enterkeyhint: 'search' });
  let towns = [], known = () => false;
  const jobsOf = (count) => words(count, 'job', 'jobs');
  const where = pick('Town, country or remote', 'where', { many: true, own: true, maxlength: '100', choices: () => [{ value: 'remote', label: 'Remote', more: jobsOf(store.jobs.filter((job) => job.way === 'remote').length) }, ...towns.map(([town, count]) => ({ value: town, label: town, more: jobsOf(count) }))] });
  const form = el('form', { class: 'jf-search', id: 'jf-search', role: 'search', 'aria-label': 'Find a job' }, el('label', { class: 'jf-what' }, 'Job title, skill or employer', what), where, el('button', { type: 'submit', class: 'button primary', text: 'Find jobs' }));
  // While somebody types the list follows. When they are done, a country, "remote" or "part time" among the words becomes the filter it is.
  let typing = 0;
  what.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { state = tidy({ ...base, q: what.value }, known); begin(); }, 200); });
  function settle() {
    clearTimeout(typing);
    state = base = tidy({ ...base, q: what.value, where: where.field.value }, known);
    fillBoxes();
    begin();
  }
  function fillBoxes() {
    what.value = state.q;
    if (where.field.value !== state.where) { where.fill(state.where); where.again(); }
  }
  form.addEventListener('submit', (event) => { event.preventDefault(); settle(); });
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

  // ---------- Searches the team keeps ----------
  const kept = () => store.start?.searches || [];
  async function keepSearch(line) {
    try {
      const { search } = await api('/api/staff/jobs-found/searches', { method: 'POST', data: { query: writeAddress(state).toString() } });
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
      return el('li', { class: 'jf-kept' }, el('button', { type: 'button', class: 'cd-pop-item', onclick: () => { only = null; sort = ''; set({ ...blank(), ...its }); } }, el('span', {}, name, el('small', { text: jobsOf(found.length) + (fresh ? ', ' + number(fresh) + ' new' : '') }))),
        el('button', { type: 'button', class: 'jf-off', 'aria-label': 'Take off: ' + name, text: '×', onclick: () => forget(one, feedback) }));
    });
    const now = writeAddress(state).toString();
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
  function askMore() { ask({ titles: state.q.split(',').map((one) => one.replace(/["“”]/g, '').trim()).filter((one) => one && !one.startsWith('-')), places: state.where.split(',').map((one) => one.trim()).filter((one) => one && one !== 'remote') }); }

  function rowOf(job) {
    const mark = marks.get(key(job.id)), row = jobRow(job, { open: (one, title, keyboard) => open(one.id, { customer, opener: title, keyboard }), isNew: Boolean(store.since) && job.came > store.since, isOpen: store.open === job.id, emails: store.start.emails[job.site] || 0, speaks: customer?.speaks,
      tick: customer ? (mark?.role ? el('span', { class: 'jf-tick-box' }) : bar.tick(job)) : null });
    if (mark) row.mark(mark, theirs(mark));
    return row;
  }
  const theirs = (mark) => (mark.role ? [chip('On ' + listOf(customer.name), 'good')] : mark.skipped ? [chip('Skipped', 'muted', 'The team took it off for them')] : []);

  // What stands over the list: why some are missing, and what one press changes.
  function hintsNow() {
    const lines = [], { found, without, also } = result, line = (...parts) => lines.push(el('p', { class: 'jf-hint' }, parts.flat()));
    if (news) line('The list has changed since you opened it. ', link('Show the new one', () => { const run = news; news = null; run(); }));
    if (only) line('These are from “' + askName(only.ask) + '”, ' + when(only.ask.doneAt || only.ask.askedAt) + '. ', link('Show all jobs', () => { only = null; set(blank()); }));
    if (customer) line(customer.roles.length ? customer.name + ' looks for ' + customer.roles.join(', ') + '.' : customer.name + ' has no target role yet, so no job can be compared.', customer.roles.length && state.q !== rolesOf(customer) ? [' ', link('Look for their roles', () => set(startOf(customer)))] : null,
      customer.town && !state.where.toLowerCase().includes(customer.town.toLowerCase()) ? [' ', link('Only ' + customer.town + ' and remote', () => set({ where: customer.town + ', remote' }))] : null);
    if (also.length) line('Also found by: ' + also.join(', ') + '.');
    const extra = [without.speak && !state.speak.includes('any') ? [words(without.speak, 'more needs', 'more need') + ' another language. ', link('Show them', () => set({ speak: ['any'] }))] : null,
      state.where && !/\bremote\b/i.test(state.where) && !state.way.includes('remote') ? [link('Also remote jobs', () => set({ where: state.where + ', remote' }))] : null].filter(Boolean);
    if (extra.length && found.length) line(...extra.flatMap((one, index) => (index ? [' ', ...one] : one)));
    const missing = state.land.filter((code) => !['EU', 'WW'].includes(code) && !store.start.keep.countries.includes(code));
    if (missing.length) line(listed(missing.map(landName)) + (missing.length === 1 ? ' is' : ' are') + ' not read. Only jobs that are also in ' + listed(store.start.keep.countries.map(landName), ' or ') + ' are here. ', link('Read ' + listed(missing.map(landName)) + ' too', () => keep(missing)));
    hints.replaceChildren(...lines);
  }
  // Nothing fits: which one filter is in the way, and how many jobs are there without it.
  function nothing() {
    const ways = Object.entries(result.without).filter(([, count]) => count).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => {
      const [text, part] = OFF[name] || ['Not only “' + EXTRA[name.slice(5)] + '”', { more: state.more.filter((one) => one !== name.slice(5)) }];
      return action(text + ': ' + jobsOf(count), () => set(part));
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
    const mark = marks.get(key(Number(row.dataset.id)));
    if (!mark || !row.mark) return;
    row.mark(mark, theirs(mark));
    if (!mark.role) return;
    row.querySelector('.jf-tick-box')?.replaceChildren();
    if (bar.ticked.delete(Number(row.dataset.id))) bar.paint();
  }

  function begin() {
    shown = PAGE;
    if (!store.start) return;
    result = look(pool(), state, { ...options(), sort });
    paint();
    address();
  }
  function paint() {
    const { found } = result;
    count.textContent = jobsOf(found.length) + (customer ? ' for ' + customer.name : '');
    order.value = result.sort;
    hintsNow();
    bar.ticked.clear();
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
      const { added, left } = await change(whom, { action: 'add', jobs: ids }), reasons = [...new Set(left.map(({ why }) => why))];
      say(feedback, (added.length ? words(added.length, 'role', 'roles') + ' added for ' + whom.name + '. They wait in the Apply queue for a decision.' : 'Nothing was added.') + (left.length ? ' ' + number(left.length) + ' not added: ' + reasons.join(' ') : ''), !added.length);
    } catch (error) { say(feedback, error.message, true); }
    bar.paint();
    feedback.focus();
  }

  const rolesOf = (one) => one.roles.map(roleWords).join(', ').slice(0, 300);
  const startOf = (one) => ({ ...blank(), q: rolesOf(one), speak: one.speaks.filter((code) => code !== 'en') });
  return {
    form, filters: filters.node, box, list,
    get query() { return writeAddress(state); },
    // The jobs came, or came anew. What is looked for stays.
    fill() {
      towns = townsOf(store.jobs);
      const places = new Set(store.jobs.flatMap((job) => job.at.trim().split(' ')));
      known = (place) => wordsOf(place).trim().split(' ').every((word) => places.has(word));
      side.hidden = false;
      where.again();
      news = null;
      begin();
    },
    focus() { count.tabIndex = -1; count.focus(); },
    paint: () => { if (result) { result = look(pool(), state, { ...options(), sort }); paint(); } },
    news(run) { news = run; if (result) hintsNow(); },
    // From an address, or from another part of the page.
    set: (part) => { only = null; set({ ...blank(), ...part }); },
    // The jobs a request found, whatever they ask for.
    from(ask, ids) { only = { ask, ids: new Set(ids) }; set({ ...blank(), speak: ['any'] }); },
    // For whom it is. Their roles and languages fill the search, and it is as before when they are gone.
    forCustomer(next) {
      if (next?.id === customer?.id) { customer = next; return; }
      if (next && !customer) before = state;
      customer = next;
      only = null;
      say(feedback, '');
      set(next ? startOf(next) : before || blank());
      if (!next) before = null;
    },
    // Something changed for a customer: what was known about these jobs is asked for again.
    changed(id, jobs) {
      for (const name of [...marks.keys()]) if ((!jobs && name.startsWith(id + ' ')) || jobs?.some((job) => name.endsWith(' ' + job))) marks.delete(name);
      if (result) askMarks();
    },
  };
}
