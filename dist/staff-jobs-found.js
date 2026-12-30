// Operations > Jobs found: the job portal of the team (docs/SCRAPE-STUDIO.md, "The job search"). Team only. This file is its frame: it loads what the page
// needs, holds the parts together and writes what is on screen into the address, so a link shows a colleague the same.
//   staff-jobs-board.js   the search: words, place, filters, results (staff-jobs-search.js looks through the jobs)
//   staff-jobs-fits.js    the jobs that suit one customer          staff-jobs-one.js        one job, opened
//   staff-jobs-people.js  who hires: HR emails                     staff-jobs-keep.js       which countries are read, and how long a job is kept
//   staff-jobs-ask.js     what Scrape Studio is asked for          staff-jobs-employers.js  whose job lists are read
//   staff-jobs-score.js   the score of a pasted link
// Nothing is asked for before the page opens.
import { api, byId } from '/portal-shared.js';
import { jobRequests } from '/staff-jobs-ask.js';
import { jobBoard } from '/staff-jobs-board.js';
import { employerList } from '/staff-jobs-employers.js';
import { customerJobs } from '/staff-jobs-fits.js';
import { keepSettings } from '/staff-jobs-keep.js';
import { openedJob } from '/staff-jobs-one.js';
import { peopleWhoHire } from '/staff-jobs-people.js';
import { action, number, words } from '/staff-jobs-rows.js';
import { linkScores } from '/staff-jobs-score.js';
import { readAddress, readJobs, writeAddress } from '/staff-jobs-search.js';
import { onNews, onScreen, pause } from '/staff-desk.js';
import { helpButton } from '/staff-help.js';
import { chip, customerChanged, el, recall, remember, say, when, whenStaffReady, whenViewOpens } from '/staff-crm-kit.js';

const PLACE = '#jobs-found', SEEN = 'gh-jobs-seen';
const VISIT = 30 * 60000; // nobody was here for so long: the next look is another visit
const LOOKS = 60000;      // the least time between two questions whether there is a newer list

function start(session) {
  const root = byId('jf-root');
  if (!root || !session.can.has('ops')) return;
  const store = { start: null, jobs: [], byId: new Map(), version: '', since: '', open: 0 };
  const status = el('p', { class: 'crm-counts', id: 'jf-status', role: 'status' }), feedback = el('p', { class: 'portal-feedback', id: 'jf-feedback', role: 'status', tabindex: '-1', hidden: true });
  let ready = false, shown = 'jobs';

  // ---------- The parts, and what they want from each other ----------
  // What is on the list of a customer. Their window and the other lists hear of it.
  async function change(customer, data) {
    const answer = await api('/api/staff/job-fits', { method: 'POST', data: { customer: customer.id, ...data } });
    customerChanged(customer.id);
    board.changed(customer.id, data.jobs);
    return answer;
  }
  const askFor = (what) => { show('requests'); asks.begin(what); };
  // The open jobs of one employer, for whomever.
  async function jobsAt(company) {
    await fits.choose('');
    show('jobs');
    board.set({ employer: [company], speak: ['any'] });
    board.focus();
  }
  // What a request found, as far as it is still open.
  async function jobsOf(ask) {
    try {
      const { jobs } = await api('/api/staff/scrapes/' + ask.id);
      await fits.choose('');
      show('jobs');
      board.from(ask, jobs);
      board.focus();
    } catch (error) { say(feedback, error.message, true); feedback.focus(); }
  }
  async function open(id, { opener = null, keyboard = false } = {}) {
    const top = opener?.getBoundingClientRect().top, done = one.show(id, { customer: fits.who(), opener, keyboard });
    if (opener) window.scrollBy?.(0, opener.getBoundingClientRect().top - top); // beside an opened job the rows are taller: the one that was pressed stays under the pointer
    try { await done; } catch (error) { say(feedback, error.message, true); feedback.focus(); }
  }
  // beside: it stands beside the list and is no sheet over it.
  function opened(id, beside = true) {
    const had = store.open;
    store.open = id;
    for (const row of split.querySelectorAll('.jf-job')) row.open(Number(row.dataset.id) === id);
    address(Boolean(id) && !had && !beside);
  }
  function turned(customer, all) {
    for (const node of [board.form, board.filters, board.box]) node.hidden = !all;
    one.close();
    if (all) board.forCustomer(customer);
    address();
  }
  const asks = jobRequests({ onDone: () => reload().catch(() => {}), onShow: jobsOf, onPaint: () => settings.paint() });
  const settings = keepSettings({ store, asks });
  const board = jobBoard({ store, open, address, change, ask: askFor, send: asks.send, countries: () => { show('requests'); settings.choose(); }, keep: (codes) => { show('requests'); settings.add(codes); } });
  const fits = customerJobs({ store, open, change, ask: askFor, turned });
  const one = openedJob({ store, ask: asks.send, opened, showPeople: (company) => { people.find(company); show('people'); },
    change: async (customer, data) => { const answer = await change(customer, data); if (fits.part !== 'all') fits.load(); return answer; } });
  const people = peopleWhoHire({ store, showJobs: jobsAt, ask: () => askFor({ of: 'contacts' }), send: asks.send });
  const readers = employerList({ store, onAdd: () => askFor({ of: 'employer' }), onJobs: jobsAt });
  const links = linkScores({ customers: () => (store.start?.customers || []).map(({ id, name }) => ({ value: id, label: name })) });
  asks.box.prepend(settings.box);

  // ---------- The frame ----------
  const split = el('div', { class: 'jf-split' }, el('div', { class: 'jf-left' }, board.box, fits.box), one.pane);
  // [the word on the tab, the part, what is read when it is opened for the first time]
  const parts = { jobs: ['Jobs', el('div', { id: 'jf-jobs' }, fits.closed, board.form, board.filters, split)], people: ['HR emails', people.box, () => people.open()], requests: [['Requests', asks.count], asks.box], employers: ['Employers', readers.box, () => readers.read()],
    links: [['Score', el('span', { class: 'jf-long', text: ' a link' })], links.box, () => { if (fits.who()) links.choose(fits.who().id); return links.read(); }] };
  const tabs = el('div', { class: 'cd-seg', role: 'group', 'aria-label': 'What to look at' }, Object.entries(parts).map(([name, [label]]) => el('button', { type: 'button', id: 'jf-tab-' + name, 'aria-pressed': String(name === 'jobs'), onclick: () => show(name) }, label)));
  for (const [, box] of Object.values(parts)) box.classList.add('jf-part');
  const refresh = action('Refresh', async () => {
    const free = pause(refresh);
    say(feedback, '');
    try { await ({ people: people.read, employers: readers.read, links: links.read }[shown] || again)(); } catch (error) { say(feedback, error.message, true); }
    free();
  });
  refresh.classList.add('lk-refresh');
  root.replaceChildren(el('h2', { text: 'Jobs found' }, helpButton('jobs-found')), status, refresh, el('div', { class: 'jf-top' }, tabs, fits.head), feedback, ...Object.values(parts).map(([, box]) => box));
  const seen = new Set(['jobs', 'requests']);
  function show(name) {
    shown = name;
    for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.id === 'jf-tab-' + name));
    for (const [other, [, box]] of Object.entries(parts)) box.hidden = other !== name;
    fits.head.hidden = name !== 'jobs' || !store.start?.customers.length;
    if (!seen.has(name)) { seen.add(name); parts[name][2](); }
    address();
  }

  // ---------- Loading ----------
  // New are the jobs that came after the last visit.
  function visit() {
    const at = Date.now(), had = recall(SEEN) || {};
    store.since = !had.last ? '' : at - had.last > VISIT ? new Date(had.last).toISOString().slice(0, 16) : had.since || '';
    remember(SEEN, { last: at, since: store.since });
  }
  function paintStatus() {
    const { studio } = store.start, day = new Date(Date.now() - 86400000).toISOString().slice(0, 16), fresh = store.jobs.filter((job) => job.came > (store.since || day)).length;
    status.replaceChildren([studio.at ? 'Last read ' + when(studio.at) : store.jobs.length ? '' : 'No employer was read yet', words(store.jobs.length, 'open job', 'open jobs'), fresh ? number(fresh) + (store.since ? ' new since your last visit' : ' new since yesterday') : '', studio.employers ? words(studio.employers, 'employer', 'employers') + ' read' : ''].filter(Boolean).join(' · '));
    // What Scrape Studio learned that this site does not show yet, for the owners.
    if (studio.news?.length) status.append(el('span', { class: 'jf-news', text: 'New from Scrape Studio: ' + studio.news.slice(0, 6).join(', ') + (studio.news.length > 6 ? ' and ' + number(studio.news.length - 6) + ' more' : '') + '. The jobs are kept, nothing is lost.' }));
    if (studio.contract > studio.ours) status.append(' ', chip('Scrape Studio is newer', 'info', 'It speaks version ' + studio.contract + ' of the contract, we know version ' + studio.ours + '. What we know still works.'));
  }
  // jobs: the list, when it is another one than the page has.
  function take(news, jobs) {
    store.start = news;
    if (jobs) {
      store.byId = new Map(jobs.map((job) => [job.id, job]));
      [store.jobs, store.version] = [[...store.byId.values()], news.version];
    }
    visit();
    paintStatus();
    asks.paint(news.asks);
    settings.fill();
    fits.fill(news);
    fits.head.hidden = shown !== 'jobs' || !news.customers.length;
    if (jobs) { board.fill(); people.fill(); }
  }
  // The list comes in parts. Its address names its version, so a browser that has it already asks for nothing.
  async function load() {
    const news = await api('/api/staff/jobs-found'), lists = [];
    looked = Date.now();
    if (news.version !== store.version) {
      for (let after = ''; after !== null; after = lists.at(-1).next) lists.push(await api('/api/staff/jobs-found/list?v=' + encodeURIComponent(news.version) + (after ? '&after=' + encodeURIComponent(after) : ''), { cache: 'default', timeout: 30000 }));
    }
    take(news, lists.length ? readJobs(lists, news.words.towns) : null);
  }
  let loading = null, looked = 0;
  function reload() {
    board.list.setAttribute('aria-busy', 'true');
    loading ??= load().finally(() => { loading = null; board.list.removeAttribute('aria-busy'); });
    return loading;
  }
  async function again() {
    await reload();
    if (fits.part === 'all') board.paint(); else await fits.load();
  }

  // ---------- The address ----------
  // Every filter, the customer, the opened job or the part stands in it. step: a job was opened over the list, so Back closes it (one step at most, whatever is opened after it).
  function address(step = false) {
    if (!ready || location.hash.split('?')[0] !== PLACE) return;
    const said = shown === 'jobs' && fits.part === 'all' ? board.query : new URLSearchParams();
    if (shown !== 'jobs') said.set('part', shown);
    else {
      if (fits.who()) said.set('customer', fits.who().id);
      if (store.open) said.set('job', store.open);
    }
    const next = PLACE + (said.size ? '?' + said : '');
    if (next === location.hash) return;
    if (step && !history.state?.job) history.pushState({ ...history.state, job: true }, '', next); else history.replaceState(history.state ?? null, '', next);
  }
  // The address says something: a part, a customer, a search or a job. The menu says nothing, and then everything stays as it was.
  function follow(event = null) {
    if (!ready || location.hash.split('?')[0] !== PLACE) return;
    const at = new URLSearchParams(location.hash.split('?')[1] || ''), search = readAddress(at), said = writeAddress(search).toString(), whom = at.get('customer') || '', job = Number(at.get('job')) || 0;
    if (!at.size) {
      if (/#jobs-found\?/.test(event?.oldURL || '')) one.close();
      address();
      return;
    }
    say(feedback, '');
    if (Object.hasOwn(parts, at.get('part'))) { show(at.get('part')); return; }
    ready = false; // nothing writes the address until all of it was followed
    show('jobs');
    if (whom !== (fits.who()?.id || '') || (whom && (fits.part === 'all') !== Boolean(said))) fits.choose(whom, said ? 'all' : 'suggested');
    if (whom && !fits.who()) say(feedback, 'No jobs are looked for for this customer today: their service is off, paused or over.', true);
    if (said && said !== board.query.toString()) board.set(search);
    if (!job) one.close();
    ready = true;
    if (job && job !== store.open) open(job);
    address();
  }
  window.addEventListener('hashchange', follow);

  // ---------- News ----------
  // What a colleague, the check or Scrape Studio changed. The jobs on screen stay where they are: a line over them offers the newer list.
  let waits = 0;
  async function news(free) {
    waits = 0;
    if (!onScreen(root)) return;
    try {
      const fresh = await api('/api/staff/jobs-found');
      looked = Date.now();
      if (!free()) return;
      if (fresh.version !== store.version) board.news(() => reload().catch((error) => say(feedback, error.message, true)));
      take(fresh, null);
      if (shown === 'jobs' && fits.part !== 'all') await fits.load(false, free);
    } catch { /* the next change asks again */ }
  }
  onNews(root, { key: 'jobs-found', about: ({ area, own }) => !own && ['jobs', 'queue'].includes(area), drawn: split, read: (free) => { if (ready && !waits) waits = setTimeout(news, Math.max(0, looked + LOOKS - Date.now()), free); } });
  window.addEventListener('gh:live', () => { if (ready && onScreen(root)) visit(); });

  async function begin() {
    say(feedback, '');
    status.textContent = 'Loading the jobs…';
    try { await reload(); } catch (error) {
      status.textContent = '';
      say(feedback, error.message + ' ', true);
      feedback.append(action('Try again', begin));
      return;
    }
    ready = true;
    follow();
  }
  whenViewOpens(root, begin);
}

whenStaffReady(start);
