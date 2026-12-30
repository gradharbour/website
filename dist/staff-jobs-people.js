// Operations > Jobs found > HR emails: everybody who hires at the employers we know (GET /api/staff/jobs-found/contacts), employer by employer, with words
// and filters as in the job search. From an employer it is one press to its open jobs. Nothing is sent from here: Start outreach under Hiring contacts does
// that, and by hand it is Copy. Addresses are personal data: they stand in the memory of this page only as long as it is open.
import { api, plainText } from '/portal-shared.js';
import { chip, el, say } from '/staff-crm-kit.js';
import { filterRow, shortly, switched } from '/staff-filter-row.js';
import { KINDS, SURE, copyEmail } from '/staff-jobs-one.js';
import { landName } from '/staff-jobs-search.js';
import { PAGE, action, number, onDay, words } from '/staff-jobs-rows.js';

const FIRMS = 60, FEW = 4; // the websites of one request, and the people of an employer that show at once
const ORDER = Object.keys(KINDS);
const SURENESS = Object.fromEntries(Object.entries(SURE).map(([name, [text]]) => [name, text]));
const letters = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
const blank = () => ({ q: '', kind: [], sure: [], country: [], jobs: false, fresh: false });

// Which people pass, and how many each choice of a filter has when all the others stay as they are. jobs of a person: the open jobs of their employer.
export function lookForPeople(people, state) {
  const typed = plainText(state.q).split(/\s+/).filter(Boolean), has = (key, value) => !state[key].length || state[key].includes(value);
  const tests = { q: (one) => typed.every((word) => one.line.includes(word)), kind: (one) => has('kind', one.kind), sure: (one) => has('sure', one.sure), country: (one) => has('country', one.country || 'none'), jobs: (one) => !state.jobs || one.jobs > 0, fresh: (one) => !state.fresh || (!one.wrote && !one.never) };
  const values = { kind: (one) => one.kind, sure: (one) => one.sure, country: (one) => one.country || 'none', jobs: (one) => one.jobs > 0, fresh: (one) => !one.wrote && !one.never };
  const counts = Object.fromEntries(Object.keys(values).map((key) => [key, new Map()])), found = [];
  for (const one of people) {
    const failed = Object.keys(tests).filter((key) => !tests[key](one));
    if (!failed.length) found.push(one);
    if (failed.length < 2) for (const key of failed.length ? failed.filter((name) => values[name]) : Object.keys(values)) counts[key].set(values[key](one), (counts[key].get(values[key](one)) || 0) + 1);
  }
  return { found, counts };
}

// store: { start, jobs, openAt }. showJobs(names): the open jobs of an employer. ask(): the form for one employer. send(data): a request at once.
export function peopleWhoHire({ store, showJobs, ask, send }) {
  let people = [], state = blank(), result = { found: [], counts: {} }, firms = [], shown = PAGE, asked = false, reads = 0;
  let namesAt = new Map(); // a website -> the names under which the jobs of that employer stand
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-people-feedback', role: 'status', tabindex: '-1', hidden: true });
  const search = el('input', { type: 'search', name: 'q', maxlength: '100', autocomplete: 'off', oninput: () => set({ q: search.value }) });
  const form = el('form', { class: 'jf-search is-short', id: 'jf-people-search', role: 'search', 'aria-label': 'Find a hiring contact', onsubmit: (event) => event.preventDefault() }, el('label', { class: 'jf-what' }, 'Name, job title, employer or email', search), action('Find HR emails', ask, true));
  const n = (key, value) => result.counts[key]?.get(value) || 0, several = (key, lines) => ({ lines, has: (value) => state[key].includes(value), set: (value, on) => set({ [key]: switched(state[key], value, on) }) });
  const lands = () => [...new Set([...people.map((one) => one.country || 'none'), ...state.country])].map((code) => [code, nameOf(code), n('country', code)]).sort((a, b) => b[2] - a[2] || letters.compare(a[1], b[1]));
  const nameOf = (code) => (code === 'none' ? 'Not known' : landName(code));
  const filters = filterRow([
    { name: 'With open jobs', press: () => set({ jobs: !state.jobs }), on: () => state.jobs, count: () => n('jobs', true) },
    { name: 'Not written to yet', press: () => set({ fresh: !state.fresh }), on: () => state.fresh, count: () => n('fresh', true) },
    { name: 'Who they are', says: () => shortly(state.kind.map((one) => KINDS[one])), clear: () => set({ kind: [] }), parts: [several('kind', () => Object.entries(KINDS).map(([value, text]) => [value, text, n('kind', value)]))] },
    { name: 'How sure', says: () => shortly(state.sure.map((one) => SURENESS[one])), clear: () => set({ sure: [] }), parts: [several('sure', () => Object.entries(SURENESS).map(([value, text]) => [value, text, n('sure', value)]))] },
    { name: 'Country', find: 'Find a country', says: () => shortly(state.country.map(nameOf)), clear: () => set({ country: [] }), parts: [several('country', lands)] },
  ], { label: 'Filters', show: () => 'Show ' + words(result.found.length, 'HR email', 'HR emails'), any: () => Boolean(state.kind.length || state.sure.length || state.country.length || state.jobs || state.fresh), reset: () => set({ ...blank(), q: state.q }) });

  const list = el('ul', { class: 'portal-list jf-list', id: 'jf-people-list' }), count = el('p', { class: 'jf-count-line', id: 'jf-people-found', role: 'status' }), hints = el('div', { class: 'jf-hints' });
  const more = action('Show more', () => { const from = shown; shown += PAGE; list.append(...firms.slice(from, shown).map(firm)); after(); });
  more.hidden = true;

  function set(part) { state = { ...state, ...part }; shown = PAGE; draw(); }
  function person(one) {
    const who = [one.name, one.title].filter(Boolean).join(', ') || KINDS[one.kind] || 'Hiring contact';
    const source = one.page ? el('a', { class: 'd-link', href: one.page, target: '_blank', rel: 'noopener noreferrer', text: 'where it stands' }) : null;
    return el('li', { class: 'jf-person', 'data-id': one.id }, el('div', { class: 'jf-main' }, el('p', { class: 'crm-msg-head' }, el('strong', { text: who }), el('span', { class: 'crm-chips' }, one.name || one.title ? chip(KINDS[one.kind] || 'Other') : null, chip(...SURE[one.sure] || SURE.unknown, 'How sure we are of this address'),
      one.never ? chip('Do not write', 'bad', 'They asked us not to, or it stands on the list of those nobody writes to') : one.wrote ? chip('Written to ' + onDay(one.wrote), 'info') : null)),
    el('p', { class: 'crm-meta' }, one.email, one.seen ? ' · seen ' + onDay(one.seen) : '', source ? [' · ', source] : null)), one.never ? null : copyEmail(one.email, who));
  }
  // An employer with its people, the ones who hire first.
  function firm({ company, site, names, jobs, list: its }) {
    const rows = its.map(person), rest = rows.slice(FEW);
    for (const row of rest) row.hidden = true;
    const all = rest.length ? action('Show ' + number(rest.length) + ' more at ' + company, () => { for (const row of rest) row.hidden = false; all.remove(); rest[0].tabIndex = -1; rest[0].focus(); }) : null;
    return el('li', { class: 'jf-firm' }, el('div', { class: 'jf-firm-head' }, el('h3', { text: company || site }), jobs ? action(words(jobs, 'open job', 'open jobs'), () => showJobs(names)) : null), el('ul', { class: 'jf-firm-list' }, rows), all);
  }
  function after() {
    const left = firms.length - shown;
    more.hidden = left <= 0;
    more.textContent = 'Show ' + words(Math.min(PAGE, Math.max(left, 0)), 'more employer', 'more employers');
  }
  // Employers with open jobs of whom nobody is known yet. Only those whose website is known can be asked for.
  const unknown = () => { const here = new Set(people.map((one) => one.site)), jobs = (site) => store.openAt([...namesAt.get(site)]); return [...namesAt.keys()].filter((site) => !here.has(site)).sort((a, b) => jobs(b) - jobs(a)); };
  function draw() {
    result = lookForPeople(people, state);
    const by = new Map();
    for (const one of result.found) { const key = one.site || one.company; if (!by.has(key)) by.set(key, { ...one, list: [] }); by.get(key).list.push(one); }
    firms = [...by.values()].sort((a, b) => letters.compare(a.company, b.company));
    for (const one of firms) one.list.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || letters.compare(a.name || a.email, b.name || b.email));
    count.textContent = words(result.found.length, 'HR email', 'HR emails') + ' at ' + words(firms.length, 'employer', 'employers');
    const none = unknown();
    hints.replaceChildren(...(none.length ? [el('p', { class: 'jf-hint' }, words(none.length, 'employer has', 'employers have') + ' open jobs and no HR email yet. ', el('button', { type: 'button', class: 'crm-link', text: none.length > FIRMS ? 'Look for the first ' + FIRMS : 'Look for them', onclick: () => lookFor(none.slice(0, FIRMS)) }))] : []),
      el('p', { class: 'jf-hint' }, 'Nothing is sent from here. ', el('a', { class: 'd-link', href: '#hiring-contacts', text: 'Start outreach' }), ' writes to them after you looked at every email.'));
    list.replaceChildren(...(firms.length ? firms.slice(0, shown).map(firm) : [el('li', { class: 'empty', text: people.length ? 'Nobody fits all of this. Take a filter off.' : 'No HR emails yet. Press Find HR emails and name an employer’s website.' })]));
    after();
    filters.paint();
  }
  async function lookFor(sites) {
    try {
      await send({ kind: 'people', ask: { companies: sites } });
      say(feedback, 'Asked for ' + words(sites.length, 'employer', 'employers') + '. Requests shows how far it is, and the addresses come here when it is done.');
    } catch (error) { say(feedback, error.message, true); }
    feedback.focus();
  }

  // The newest question wins, and an error keeps what is on screen.
  async function read() {
    const mine = ++reads, all = [];
    list.setAttribute('aria-busy', 'true');
    try {
      for (let next = '0'; next;) {
        const part = await api('/api/staff/jobs-found/contacts' + (next === '0' ? '' : '?after=' + next));
        if (mine !== reads) return;
        for (const row of part.contacts) all.push(Object.fromEntries(part.columns.map((name, index) => [name, row[index]])));
        next = part.next;
      }
      people = all.map((one) => ({ ...one, line: plainText([one.name, one.title, one.company, one.email, one.site].join(' ')) }));
      asked = true;
      say(feedback, '');
      fill();
    } catch (error) { if (mine === reads) say(feedback, error.message, true); }
    if (mine === reads) list.removeAttribute('aria-busy');
  }
  // Which open jobs the employer of each person has. An employer is known by its website. Its jobs can stand under another name than its people, and
  // jobs whose website nobody knows yet go by the name.
  function fill() {
    const loose = new Set();
    namesAt = new Map();
    for (const { site, company } of store.jobs) if (site) namesAt.set(site, (namesAt.get(site) || new Set()).add(company)); else loose.add(company);
    for (const one of people) {
      one.names = [...new Set([...(namesAt.get(one.site) || []), ...(loose.has(one.company) ? [one.company] : [])])];
      one.jobs = store.openAt(one.names);
    }
    draw();
  }
  return {
    box: el('div', { id: 'jf-people', hidden: true }, form, filters.node, el('div', { class: 'jf-head' }, count), hints, feedback, list, more), read,
    fill() { if (asked) fill(); },
    // The people of one employer, from its opened job.
    find(text) { search.value = text; state = { ...blank(), q: text }; shown = PAGE; if (asked) draw(); },
  };
}
