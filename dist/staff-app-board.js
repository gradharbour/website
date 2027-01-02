// The first page of the ApplyJet app: today from found to sent, every customer with the five services, the last two weeks and the computers. Everything on it can be pressed.
import { ago, button, chip, dayWords, el, empty, face, icon, many, meter, place, plainText, sheet, STANDS, stands, timeWords, toggle } from '/staff-app-kit.js';

// The five services, as the app calls them: [sign, over the column, in a tile on a phone, in full].
export const SERVICES = { jobs: ['jobs', 'Jobs', 'Jobs', 'Applying for jobs'], cv: ['cv', 'CVs', 'CVs', 'Tailored CVs'], linkedin: ['linkedin', 'LinkedIn', 'LinkedIn', 'LinkedIn profile'], hr: ['hr', 'HR emails', 'Emails', 'Emails to HR'], people: ['people', 'Outreach', 'Outreach', 'LinkedIn outreach'] };
const STEP = { find: 'Looks for jobs', shortlist: 'Chooses adverts', 'open-check': 'Checks which jobs are open', read: 'Reads adverts', evaluate: 'Judges adverts', judge: 'Judges adverts', write: 'Writes a CV', build: 'Builds the CV', check: 'Checks the CV', letter: 'Writes the letter', push: 'Hands the CV in', send: 'Hands the CV in' };
export const doing = (now) => (STEP[now.step] || 'Works') + (now.total ? ', ' + now.done + ' of ' + now.total : '');
export const needs = (one) => Object.values(cells(one)).some((cell) => cell.tone === 'warn');

// One service of one customer: { value, unit, words, tone, part }. Orange: a person is needed. Blue: the computer is at it. off: the service was not booked.
export function cells({ jobs, cv, linkedin, hr, people, floor = 85 }) {
  const none = { off: true, value: '–', words: 'Not booked' }, warn = (words) => ({ words, tone: 'warn' });
  return {
    jobs: !jobs.has ? none : { value: jobs.sent, unit: ' of ' + jobs.goal, part: jobs.goal ? jobs.sent / jobs.goal : 0, ...(jobs.person ? warn(jobs.person + (jobs.person === 1 ? ' needs you' : ' need you')) : jobs.decide ? warn(jobs.decide + ' to approve')
      : jobs.fill ? { words: jobs.fill + ' to fill in', tone: 'work' } : jobs.paused ? { words: 'Until ' + dayWords(jobs.paused) } : !jobs.on ? { words: 'Switched off' } : { words: jobs.week + ' sent this week' }) },
    cv: !jobs.has ? none : cv.facts === 'check' ? { value: 'Facts', ...warn('Read, confirm') } : cv.facts === 'none' ? { value: 'No facts', words: 'The next run drafts them' }
      : { value: cv.score ?? 0, unit: cv.score === null ? ' written' : ' of 100', words: cv.good ? cv.good + ' at ' + floor + '+ today' : cv.week ? cv.week + ' this week' : 'None this week', tone: cv.good ? 'good' : '' },
    linkedin: !linkedin.has ? none : linkedin.next ? { value: score(linkedin), ...warn(linkedin.next) } : linkedin.status === 'delivered' ? { value: score(linkedin), words: 'Delivered', tone: 'good' }
      : { value: score(linkedin), words: linkedin.words || (linkedin.status === 'in_progress' ? 'In progress' : 'Not begun') },
    hr: !hr.has ? none : { value: hr.week, unit: ' this week', ...(hr.answers ? warn(many(hr.answers, 'answer')) : hr.why ? { words: hr.why } : { words: hr.planned ? hr.planned + ' planned' : 'Nothing planned' }) },
    people: !people?.has ? none : { value: people.today, unit: ' of ' + people.limit, part: people.limit ? people.today / people.limit : 0, ...(people.ready ? warn(people.ready + ' to send') : { words: people.accepted ? people.accepted + ' accepted' : people.words || 'Nobody yet' }) },
  };
}
const score = ({ before, after }) => (after !== null && before !== null ? before + ' → ' + after : after ?? before ?? 'To do');
// Whom a computer can work for now: switched on, and no first draft of the facts waits for a person (known: there are confirmed ones, also while newer ones wait). Where there are none yet, the computer reads the CV and drafts them.
export const factsWait = (cv) => cv.facts === 'check' && !cv.known;
export const canWork = ({ jobs, cv }) => jobs.has && jobs.on && !jobs.paused && !factsWait(cv);
function statusOf({ jobs, cv, any }) {
  if (!any) return ['', 'No running service'];
  if (jobs.now) return ['work', doing(jobs.now)];
  if (jobs.has && jobs.on && !jobs.paused && factsWait(cv)) return ['warn', 'Waits for the facts'];
  if (jobs.on && jobs.asked) return ['work', 'Next in line'];
  if (!jobs.has) return ['', 'No job applications'];
  return jobs.paused ? ['', 'Paused until ' + dayWords(jobs.paused)] : jobs.on ? ['good', jobs.last ? 'Last run ' + ago(jobs.last) : 'On'] : ['', 'Switched off'];
}

export function board(app) {
  const flow = el('section', { class: 'card flow', 'aria-label': 'Today' }), top = el('div', { class: 'board-top' }), list = el('ul'), more = el('div', { class: 'board-more', hidden: true });
  const cols = el('div', { class: 'cols', 'aria-hidden': 'true' }, el('span', { text: 'Customer' }), Object.values(SERVICES).map(([sign, text]) => el('span', {}, icon(sign), text)));
  const table = el('section', { class: 'card board', 'aria-label': 'Customers' }, top, cols, list, more), days = el('section', { class: 'card' }), tools = el('section', { class: 'card' });
  const node = el('div', { class: 'part', id: 'customers', 'data-part': 'customers' }, flow, table, el('div', { class: 'pair' }, days, tools)), rows = new Map(), MOST = 12;
  let show = 'all', find = '', whole = false;
  const search = el('input', { type: 'search', id: 'find', 'aria-label': 'Find a customer', autocomplete: 'off', oninput: () => { find = plainText(search.value.trim()); draw(); } });

  // ---------- Today ----------
  const add = (list, read) => list.reduce((sum, one) => sum + read(one), 0);
  function drawFlow({ customers }) {
    const sent = add(customers, (one) => one.jobs.sent), goal = add(customers, (one) => (one.jobs.has && one.jobs.on && !one.jobs.paused ? one.jobs.goal : 0)), decide = add(customers, (one) => one.jobs.decide), fill = add(customers, (one) => one.jobs.fill + one.jobs.person);
    const steps = [['found', add(customers, (one) => one.jobs.found), 'Jobs found'], ['judged', add(customers, (one) => one.jobs.judged), 'Adverts read'], ['good', add(customers, (one) => one.cv.good), 'CVs at 85+'], ['decide', decide, 'To approve', decide ? 'warn' : ''],
      ['fill', fill, 'Forms to send'], ['sent', sent, 'Sent today', '', goal]];
    place(flow, steps, () => steps.map(([what, count, text, tone, goal]) => el('button', { type: 'button', class: tone, on: () => behind(what, text), 'aria-label': text + ': ' + count + (goal ? ' of ' + goal : '') },
      el('b', {}, String(count), goal ? el('small', { text: ' of ' + goal }) : null), el('span', { text }), goal ? meter(count / goal, count + ' of ' + goal, count >= goal ? 'good' : '') : null)));
  }
  // The list behind a number: by customer, and the roles where there are some.
  async function behind(what, title) {
    const { customers } = app.data, count = { found: (one) => one.jobs.found, judged: (one) => one.jobs.judged, good: (one) => one.cv.good, decide: (one) => one.jobs.decide, fill: (one) => one.jobs.fill + one.jobs.person, sent: (one) => one.jobs.sent }[what];
    const some = customers.filter((one) => count(one)), box = el('div'), go = (id, tab) => { window.close(); app.go(id, tab); };
    const window = sheet(title, box);
    if (['found', 'judged'].includes(what)) return void box.append(...some.length ? some.map((one) => el('div', { class: 'line' }, face(one.name, 'little'), el('b', { class: 'grow', text: one.name }), el('span', { class: 'num', text: String(count(one)) }), button('Open', 'soft', () => go(one.id, 'jobs'), { 'aria-label': 'Open ' + one.name })))
      : [empty('None yet today', 'They appear as soon as a computer looks for jobs.')]);
    box.append(el('p', { class: 'small', text: 'Loading…' }));
    const lists = await Promise.all((what === 'fill' ? ['person', 'fill'] : [what]).map((one) => app.api('GET', 'app/list?what=' + one))), roles = lists.flatMap((one) => one.roles);
    box.replaceChildren(...roles.length ? roles.map((role) => el('div', { class: 'line' }, role.score ? el('span', { class: 'score little', vars: { part: role.score }, text: String(role.score) }) : icon('jobs'),
      el('div', { class: 'grow' }, el('b', { text: role.company + ', ' + role.role }), el('span', { class: 'small', text: role.name })), button('Open', 'soft', () => go(role.customer, 'jobs'), { 'aria-label': 'Open ' + role.company + ' of ' + role.name })))
      : [empty(what === 'sent' ? 'Nothing sent yet today' : 'Nothing here now', what === 'decide' ? 'New CVs at 85 or more appear here.' : '')]);
  }

  // ---------- The customers ----------
  const SHOWS = { all: ['All', () => true], need: ['Need you', needs], work: ['Working', (one) => Boolean(one.jobs.now || one.jobs.asked)], off: ['Off', (one) => !one.jobs.on || Boolean(one.jobs.paused)] };
  function row(one) {
    const [tone, words] = statusOf(one), first = one.jobs.has;
    return [el('div', { class: 'name' }, el('button', { type: 'button', class: 'open', on: () => app.go(one.id), 'aria-label': 'Open ' + one.name }, face(one.name), el('span', { class: 'grow' }, el('b', { text: one.name }), el('span', { class: 'small' }, el('i', { class: 'pulse ' + tone }), el('span', { text: words })))),
      first ? toggle('Apply for jobs for ' + one.name, one.jobs.on, (on) => app.turnOn(one, on)) : null),
    Object.entries(cells(one)).map(([key, cell]) => el('button', { type: 'button', class: 'cell ' + (cell.off ? 'off' : cell.tone || ''), on: () => (cell.off ? app.give(one, key) : app.go(one.id, key)), 'aria-label': one.name + ', ' + SERVICES[key][3] + ': ' + (cell.off ? 'not booked' : cell.value + (cell.unit || '') + ', ' + cell.words), title: cell.off ? SERVICES[key][3] + ': not booked. Press to give it' : null },
      el('em', { text: SERVICES[key][2] }), cell.off ? icon('plus') : [el('b', {}, String(cell.value), cell.unit ? el('small', { class: cell.unit.startsWith(' of') ? null : 'wide', text: cell.unit }) : null), cell.part !== undefined ? meter(cell.part, '', cell.part >= 1 ? 'good' : '') : null, el('span', { class: 'small', text: cell.words })]))];
  }
  function drawRows({ customers }) {
    const counts = Object.fromEntries(Object.entries(SHOWS).map(([key, [, test]]) => [key, customers.filter(test).length]));
    if (!counts[show]) show = 'all';
    place(top, [show, counts, customers.length > 8], () => [el('h2', { text: 'Customers' }), customers.length > 8 ? el('label', { class: 'find' }, icon('search'), 'Find', search) : null,
      el('div', { class: 'filter', role: 'group', 'aria-label': 'Show' }, Object.entries(SHOWS).filter(([key]) => counts[key]).map(([key, [text]]) => el('button', { type: 'button', class: 'btn', 'aria-pressed': String(key === show), on: () => { show = key; draw(); } }, text, ' ', el('span', { class: 'num', text: String(counts[key]) }))))]);
    const order = [...customers].sort((a, b) => (b.jobs.on && b.jobs.has) - (a.jobs.on && a.jobs.has) || a.name.localeCompare(b.name)), fits = order.filter((one) => SHOWS[show][1](one) && (!find || plainText(one.name + ' ' + one.email).includes(find)));
    const shown = whole ? fits : fits.slice(0, MOST);
    for (const one of shown) { if (!rows.has(one.id)) rows.set(one.id, el('li', { class: 'who' })); place(rows.get(one.id), [one, one.jobs.last && ago(one.jobs.last)], () => row(one)); }
    const nodes = shown.length ? shown.map((one) => rows.get(one.id)) : [el('li', {}, find ? empty('Nobody with this name', '') : empty('No customers yet', 'A customer appears here as soon as a service runs for them.', button('Open Operations', 'soft', () => app.operations('customers'))))];
    if (nodes.length !== list.children.length || nodes.some((one, index) => one !== list.children[index])) list.replaceChildren(...nodes);
    more.hidden = fits.length <= MOST;
    if (!more.hidden) place(more, [whole, fits.length], () => button(whole ? 'Show fewer' : 'Show ' + (fits.length - MOST) + ' more', 'link', () => { whole = !whole; draw(); }));
    cols.hidden = !shown.length;
  }

  // ---------- Two weeks, and the computers ----------
  function drawDays({ days: list, customers }) {
    const most = Math.max(1, ...list.map((one) => one.sent)), names = new Map(customers.map((one) => [one.id, one.name])), all = add(list, (one) => one.sent);
    place(days, list, () => [el('div', { class: 'card-head' }, el('h2', { text: 'Applications sent' }), el('span', { class: 'small', text: many(all, 'in two weeks', 'in two weeks') })),
      el('div', { class: 'bars' }, list.map((one, index) => el('button', { type: 'button', 'aria-label': dayWords(one.day) + ': ' + many(one.sent, 'application'), on: () => {
        const some = Object.entries(one.by).sort((a, b) => b[1] - a[1]);
        const box = sheet(dayWords(one.day) + ': ' + many(one.sent, 'application'), some.length ? some.map(([id, count]) => el('div', { class: 'line' }, face(names.get(id), 'little'), el('b', { class: 'grow', text: names.get(id) }), el('span', { class: 'num', text: String(count) }), button('Open', 'soft', () => { box.close(); app.go(id, 'jobs'); }, { 'aria-label': 'Open ' + names.get(id) }))) : empty('Nothing was sent on this day', ''));
      } }, el('i', { vars: { part: one.sent / most }, 'data-count': String(one.sent) }), index === list.length - 1 ? 'Today' : String(Number(one.day.slice(8))))))]);
  }
  const WORKS = { auto: 'Works by itself', asked: 'Only when asked', paused: 'Paused' };
  function drawTools({ computers }) {
    place(tools, computers.map((one) => [one.name, one.on, one.works, one.stops, one.next, ago(one.seen || 0)]), () => [el('div', { class: 'card-head' }, el('h2', { class: 'grow', text: 'Computers' }), button('Add', 'link', () => app.operations('computers'), { 'aria-label': 'Add a computer' })),
      computers.length ? computers.slice(0, 4).map((one) => el('div', { class: 'line' }, el('i', { class: 'pulse ' + STANDS[stands(one)][1] }), el('div', { class: 'grow' }, el('b', { text: one.label }), el('span', { class: 'small', text: one.on && one.stops ? one.stops.text : one.on ? WORKS[one.works] + (one.works === 'auto' && one.next ? ', next look ' + timeWords(one.next) : '') : one.seen ? 'Last heard of ' + ago(one.seen) : 'Never heard of' })), chip(...STANDS[stands(one)])))
        : empty('No computer yet', 'One computer of the team has to be on: it writes the CVs and fills in the forms.')]);
  }
  const draw = () => { const { data } = app; if (!data) return; drawFlow(data); drawRows(data); drawDays(data); drawTools(data); };
  return { node, draw };
}
