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
import { onNews, onScreen, pause, whenFree } from '/staff-desk.js';
import { helpButton } from '/staff-help.js';
import { chip, customerChanged, dublinDay, el, recall, remember, say, when, whenStaffReady, whenViewOpens } from '/staff-crm-kit.js';

const PLACE = '#jobs-found', SEEN = 'gh-jobs-seen';
const VISIT = 30 * 60000; // nobody was here for so long: the next look is another visit
const LOOKS = 60000;      // the least time between two questions whether there is a newer list
const here = () => location.hash.split('?')[0] === PLACE;

function start(session) {
  const root = byId('jf-root');
  if (!root || !session.can.has('ops')) return;
  // openAt(names): how many open jobs the employers with these names have, which is what a press on the number shows.
  const store = { start: null, jobs: [], byId: new Map(), version: '', since: '', open: 0, openAt: (names) => names.reduce((sum, name) => sum + (byName.get(name) || 0), 0) };
  let byName = new Map();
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
  // The open jobs of one employer, for whomever. It can have several names: its list says "Example (Ireland)", its jobs say "Example".
  async function jobsAt(names) {
    await fits.choose('');
    show('jobs');
    board.set({ employer: names, speak: ['any'] });
    board.focus();
  }
  // What a request found, as far as it is still open. at: { search, sort } of an address that names the request.
  async function jobsOf({ id }, at = null) {
    try {
      await reload();
      const { ask, jobs } = await api('/api/staff/scrapes/' + id);
      await fits.choose('');
      show('jobs');
      board.from(ask, jobs, at?.search, at?.sort);
      if (!at) board.focus();
    } catch (error) { say(feedback, error.message, true); feedback.focus(); }
  }
  async function open(id, { opener = null, keyboard = false } = {}) {
    const top = opener?.getBoundingClientRect().top, done = one.show(id, { customer: fits.who(), opener, keyboard });
    if (opener) window.scrollBy?.(0, opener.getBoundingClientRect().top - top); // beside an opened job the rows are taller: the one that was pressed stays under the pointer
    try { await done; } catch (error) { say(feedback, error.message, true); feedback.focus(); }
  }
  // beside: it stands beside the list and is no sheet over it.
  function opened(id) {
    const had = store.open;
    store.open = id;
    for (const row of split.querySelectorAll('.jf-job')) row.open(Number(row.dataset.id) === id);
    if (!id && ready && here() && history.state?.jobs === 'job') stepBack(); else address(Boolean(id) && !had);
  }
  // Where the keyboard goes when the row that was pressed is not there any more.
  const homeOf = (id) => split.querySelector(`.jf-left .jf-job[data-id="${id}"] .jf-title`) || (fits.part === 'all' ? board.count : fits.count);
  function turned(customer, all) {
    for (const node of [board.form, board.filters, board.box]) node.hidden = !all;
    one.close();
    if (all) board.forCustomer(customer);
    address();
  }
  const asks = jobRequests({ onDone: () => { found(); look().catch(() => {}); }, onShow: jobsOf, onPaint: () => settings.paint() });
  const settings = keepSettings({ store, asks });
  const board = jobBoard({ store, open, address, change, ask: askFor, send: asks.send, countries: () => { show('requests'); settings.choose(); }, keep: (codes) => { show('requests'); settings.add(codes); } });
  const fits = customerJobs({ store, open, change, ask: askFor, turned });
  const one = openedJob({ store, ask: asks.send, opened, homeOf, showPeople: (text) => { people.find(text); show('people'); },
    change: async (customer, data) => { const answer = await change(customer, data); if (fits.part !== 'all') fits.load(); return answer; } });
  const people = peopleWhoHire({ store, showJobs: jobsAt, ask: () => askFor({ of: 'contacts' }), send: asks.send });
  const readers = employerList({ store, onAdd: () => askFor({ of: 'employer' }), onJobs: jobsAt });
  const links = linkScores({ customers: () => (store.start?.customers || []).map(({ id, name }) => ({ value: id, label: name })) });
  asks.box.prepend(settings.box);

  // ---------- The frame ----------
  const split = el('div', { class: 'jf-split' }, el('div', { class: 'jf-left' }, board.box, fits.box), one.pane);
  // Escape closes the opened job wherever the keyboard is, only not while a box of the filters stands open: then it closes that box.
  split.addEventListener('keydown', (event) => { if (event.key === 'Escape' && store.open && !event.defaultPrevented && !document.querySelector(':popover-open')) { event.preventDefault(); one.close(); } });
  // [the word on the tab, the part, what is read when it is opened: read on its first time and when it is old]
  const parts = { jobs: ['Jobs', el('div', { id: 'jf-jobs' }, fits.closed, board.form, board.filters, split)], people: ['HR emails', people.box, people.read], requests: [['Requests', asks.count], asks.box], employers: ['Employers', readers.box, readers.read],
    links: [['Score', el('span', { class: 'jf-long', text: ' a link' })], links.box, () => { if (fits.who()) links.choose(fits.who().id); return links.read(); }] };
  const tabs = el('div', { class: 'cd-seg', role: 'group', 'aria-label': 'What to look at' }, Object.entries(parts).map(([name, [label]]) => el('button', { type: 'button', id: 'jf-tab-' + name, 'aria-pressed': String(name === 'jobs'), disabled: true, onclick: () => show(name) }, label)));
  for (const [, box] of Object.values(parts)) box.classList.add('jf-part');
  const refresh = action('Refresh', async () => {
    const free = pause(refresh);
    say(feedback, '');
    try { await (!ready ? begin : { people: people.read, employers: readers.read, links: links.read }[shown] || again)(); } catch (error) { say(feedback, error.message, true); }
    free();
  });
  refresh.classList.add('lk-refresh');
  root.replaceChildren(el('h2', { text: 'Jobs found' }, helpButton('jobs-found')), status, refresh, el('div', { class: 'jf-top' }, tabs, fits.head), feedback, ...Object.values(parts).map(([, box]) => box));
  const seen = new Set(['jobs', 'requests']); // what is up to date. The others are read when somebody opens them
  function show(name) {
    shown = name;
    for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.id === 'jf-tab-' + name));
    for (const [other, [, box]] of Object.entries(parts)) box.hidden = other !== name;
    fits.head.hidden = name !== 'jobs' || !store.start?.customers.length;
    fresh(name);
    address();
  }
  function fresh(name) { if (!seen.has(name)) { seen.add(name); parts[name][2](); } }
  // A colleague changed something: HR emails and employers are read again the next time they are opened.
  function stale() { seen.delete('people'); seen.delete('employers'); }
  // A request is over. HR emails that it found come at once when they are on screen.
  function found() {
    stale();
    if (shown === 'people' && onScreen(root)) whenFree('jobs-people', () => { if (shown === 'people') fresh('people'); }, people.box);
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
  // Whose jobs: it has its place before the long list is here, so nothing under it moves then.
  function head({ customers }) { fits.head.hidden = shown !== 'jobs' || !customers.length; }
  // jobs: the list, when it is another one than the page has.
  function take(news, jobs) {
    if ((store.start?.keep.at || '') > (news.keep.at || '')) news.keep = store.start.keep; // a setting was saved while this answer was on its way
    store.start = news;
    if (jobs) {
      const today = dublinDay();
      store.byId = new Map(jobs.map((job) => [job.id, job]));
      [store.jobs, store.version] = [[...store.byId.values()], news.version];
      byName = new Map();
      for (const { company, until } of store.jobs) if (!until || until >= today) byName.set(company, (byName.get(company) || 0) + 1);
      seen.delete('employers'); // their numbers are others now
    }
    visit();
    paintStatus();
    if (asks.paint(news.asks)) found();
    settings.fill();
    fits.fill(news);
    head(news);
    if (jobs) { board.fill(); people.fill(); }
  }
  // The list comes in parts. Its address names its version, so a browser that has it already asks for nothing.
  async function load() {
    const news = await api('/api/staff/jobs-found'), lists = [];
    [looked, old] = [Date.now(), false];
    head(news);
    if (news.version !== store.version) {
      for (let after = ''; after !== null; after = lists.at(-1).next) lists.push(await api('/api/staff/jobs-found/list?v=' + encodeURIComponent(news.version) + (after ? '&after=' + encodeURIComponent(after) : ''), { cache: 'default', timeout: 30000 }));
    }
    take(news, lists.length ? readJobs(lists, news.words.towns) : null);
  }
  let loading = null, looked = 0, old = false; // old: something changed while another page of Operations was on screen
  function reload() {
    board.list.setAttribute('aria-busy', 'true');
    loading ??= load().finally(() => { loading = null; board.list.removeAttribute('aria-busy'); });
    return loading;
  }
  async function again() {
    const had = store.version;
    await reload();
    if (fits.part !== 'all') await fits.load(); else if (store.version === had) board.again();
  }

  // ---------- The address ----------
  // Every filter, the order, the customer with the part of their jobs, the opened job or the tab stands in it.
  // step: a job was opened. It is a step of its own in the browser, so Back closes it. The entry under it is marked 'list' and its own 'job'; another job
  // that is opened then, or another search, stays on the entry of the job.
  function address(step = false) {
    if (!ready || leaving || !here()) return;
    const said = shown === 'jobs' && fits.part === 'all' ? board.query : new URLSearchParams();
    if (shown !== 'jobs') said.set('part', shown);
    else {
      if (fits.who()) said.set('customer', fits.who().id);
      if (fits.who() && fits.part !== 'suggested') said.set('show', fits.part);
      if (store.open) said.set('job', store.open);
    }
    const next = PLACE + (said.size ? '?' + said : '');
    if (next === location.hash) return;
    if (step && history.state?.jobs !== 'job') {
      history.replaceState({ ...history.state, jobs: 'list' }, '');
      history.pushState({ jobs: 'job' }, '', next);
    } else history.replaceState(history.state ?? null, '', next);
  }
  // The job was closed on the page: its step goes too, as if somebody had pressed Back. Until the browser is there nothing is written into the address.
  let leaving = null;
  function stepBack() {
    let row = null;
    const y = scrollY, stay = () => { if (here()) window.scrollTo(0, y); }; // the browser goes to where the list stood when the job was opened
    const there = () => {
      if (leaving !== there) return;
      leaving = null;
      address();
      stay();
      requestAnimationFrame(stay);
      keepsKeyboard(row);
    };
    leaving = there;
    history.back();
    queueMicrotask(() => { row = document.activeElement; }); // it gets the keyboard right after this
    setTimeout(there, 600); // it should have come long before
  }
  // An address that is the name of a part of the page, "#jobs-found": a browser that goes back to it takes the keyboard away from the row.
  function keepsKeyboard(row) {
    const give = () => { if (here() && row?.isConnected && document.activeElement === document.body) row.focus({ preventScroll: true }); };
    give();
    requestAnimationFrame(give);
  }
  // The address says something: a part, a customer, a search or a job. The menu says nothing, and then everything stays as it was.
  function follow(event = null) {
    if (!ready) return;
    if (!here()) { one.leave(); return; }
    if (leaving) { leaving(); return; }
    if (old) reload().catch((error) => say(feedback, error.message, true));
    const at = new URLSearchParams(location.hash.split('?')[1] || ''), search = readAddress(at), said = writeAddress(search).toString(), whom = at.get('customer') || '', job = Number(at.get('job')) || 0, ask = Number(at.get('ask')) || 0, sort = at.get('sort') || '';
    // Back from an opened job only closes it. A search that was changed beside it stays.
    if (history.state?.jobs === 'list' && !job && /#jobs-found\?(?:.*&)?job=/.test(event?.oldURL || '')) { one.close(); keepsKeyboard(document.activeElement); address(); return; }
    if (!at.size) {
      if (/#jobs-found\?/.test(event?.oldURL || '')) one.close();
      address();
      return;
    }
    say(feedback, '');
    if (Object.hasOwn(parts, at.get('part'))) { show(at.get('part')); return; }
    ready = false; // nothing writes the address until all of it was followed
    show('jobs');
    const part = ['suggested', 'added', 'skipped', 'all'].includes(at.get('show')) ? at.get('show') : said || !whom ? 'all' : 'suggested';
    if (whom !== (fits.who()?.id || '') || (whom && fits.part !== part)) fits.choose(whom, part);
    if (whom && !fits.who()) say(feedback, 'No jobs are looked for for this customer today: their service is off, paused or over.', true);
    const wanted = new URLSearchParams([...writeAddress(search), ...(sort ? [['sort', sort]] : []), ...(ask ? [['ask', ask]] : [])]).toString();
    if (wanted && wanted !== board.query.toString()) { if (ask) jobsOf({ id: ask }, { search, sort }); else board.set(search, sort); }
    if (!job) one.close();
    ready = true;
    if (job && job !== store.open) open(job);
    address();
  }
  window.addEventListener('hashchange', follow);

  // ---------- News ----------
  // What a colleague, the check or Scrape Studio changed. Whoever works in the search keeps the jobs on screen, and a line over them offers the newer list.
  // Anywhere else on the page the newer list simply comes.
  let waits = 0;
  async function look(free = () => true) {
    const fresh = await api('/api/staff/jobs-found');
    looked = Date.now();
    if (!free()) return;
    const newer = fresh.version !== store.version, searching = shown === 'jobs' && fits.part === 'all';
    take(fresh, null);
    if (newer && searching) board.news(() => reload().catch((error) => say(feedback, error.message, true)));
    else if (newer) await reload();
    board.forget();
    if (shown === 'jobs' && !searching) await fits.load(false, free);
  }
  async function news(free) {
    waits = 0;
    if (!onScreen(root)) { old = true; return; }
    try { await look(free); } catch { /* the next change asks again */ }
  }
  const about = ({ area, own }) => !own && ['jobs', 'queue'].includes(area);
  window.addEventListener('gh:changed', ({ detail }) => { if (detail.all || detail.changes.some(about)) stale(); }); // at once: the news itself waits until nobody is at work
  onNews(root, { key: 'jobs-found', about, drawn: split, off: () => { old = true; }, read: (free) => { if (ready && !waits) waits = setTimeout(news, Math.max(0, looked + LOOKS - Date.now()), free); } });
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
    for (const button of tabs.children) button.disabled = false;
    follow();
  }
  whenViewOpens(root, begin);
}

whenStaffReady(start);
